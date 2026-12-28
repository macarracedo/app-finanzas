// In-app viewer for receipts and invoices stored in Google Drive: the file is
// downloaded with the user's own read-only Drive access and shown here (PDF and
// images), with a download button. Nothing is uploaded or stored.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorMessage, useSession } from '../../session';
import { Button, ErrorText, Icon, Loading, M3Modal } from '../../ui';
import type { FinancialDocument } from '../../types';
import { DriveConnect } from '../drive/DriveBrowser';
import { downloadFile, isDriveConnected, type DownloadedFile } from '../drive/driveApi';
import { driveIdFromUrl } from '../drive/catalog';

export interface ViewTarget {
  name: string;
  driveFileId: string | null;
  url: string;
}

export function viewTargetOf(d: Pick<FinancialDocument, 'fileName' | 'driveFileId' | 'fileUrl'>): ViewTarget {
  return { name: d.fileName, driveFileId: d.driveFileId || driveIdFromUrl(d.fileUrl), url: d.fileUrl };
}

/** Whether the document can be shown inside the app (it is a Drive file). */
export function canPreview(d: Pick<FinancialDocument, 'driveFileId' | 'fileUrl'>): boolean {
  return !!(d.driveFileId || driveIdFromUrl(d.fileUrl));
}

/**
 * Whether an issued invoice record has its own real backing file in Drive.
 * Phantom stage records (`source: 'external_url'` with empty `driveFileId`) return false
 * even if `fileUrl` copied another stage's Drive URL.
 */
export function hasOwnDriveFile(d: Pick<FinancialDocument, 'source' | 'driveFileId' | 'fileUrl'>): boolean {
  if (d.source === 'external_url' && !d.driveFileId) return false;
  return canPreview(d);
}

type Kind = 'pdf' | 'image' | 'text' | 'other';

function kindOf(mime: string): Kind {
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'text/plain' || mime === 'text/csv') return 'text';
  // HTML and anything else is never rendered here (it would run in the app's origin).
  return 'other';
}

export function DocumentViewer({
  target,
  height = '70vh',
  fillHeight = false,
}: {
  target: ViewTarget;
  height?: string;
  fillHeight?: boolean;
}) {
  const { t } = useTranslation();
  const { perms } = useSession();
  const errorMessage = useErrorMessage();
  const [connected, setConnected] = useState(() => isDriveConnected(perms.uid));
  const [file, setFile] = useState<(DownloadedFile & { url: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!connected || !target.driveFileId) return;
    let url = '';
    let cancelled = false;
    setLoading(true);
    setError(null);
    setFile(null);
    downloadFile(target.driveFileId)
      .then((f) => {
        if (cancelled) return;
        url = URL.createObjectURL(f.blob);
        setFile({ ...f, url });
      })
      .catch((e) => {
        if (cancelled) return;
        setError(errorMessage(e));
        if (!isDriveConnected(perms.uid)) setConnected(false);
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, target.driveFileId, perms.uid]);

  const openOriginal = (
    <Button variant="text" small icon="open_in_new" onClick={() => window.open(target.url, '_blank', 'noopener,noreferrer')}>
      {target.driveFileId ? t('drive.openInDrive') : t('common.open')}
    </Button>
  );

  if (!target.driveFileId) {
    return (
      <div className="doc-viewer">
        <p className="muted small">{t('documents.noPreview')}</p>
        {openOriginal}
      </div>
    );
  }
  if (!connected) {
    return (
      <div className="doc-viewer">
        <DriveConnect onConnected={() => setConnected(true)} />
      </div>
    );
  }
  const kind = file ? kindOf(file.mimeType) : 'other';
  return (
    <div className={fillHeight ? 'doc-viewer doc-viewer-fill' : 'doc-viewer'}>
      <div className="row doc-viewer-bar">
        <Icon name="description" />
        <span className="grow ellipsis small" style={{ flex: 1, minWidth: 0 }} title={file?.name ?? target.name}>
          {file?.name ?? target.name}
        </span>
        {file && (
          <a className="btn tonal sm" href={file.url} download={file.name}>
            <Icon name="download" />
            {t('documents.download')}
          </a>
        )}
        {openOriginal}
      </div>
      {loading && <Loading label={t('documents.loadingFile')} />}
      <ErrorText message={error} />
      {file && kind === 'pdf' && (
        <iframe
          className="doc-frame"
          src={`${file.url}#view=Fit&navpanes=0`}
          title={file.name}
          style={{ height }}
        />
      )}
      {file && kind === 'text' && (
        <iframe className="doc-frame" src={file.url} title={file.name} sandbox="" style={{ height }} />
      )}
      {file && kind === 'image' && (
        <div className="doc-image" style={{ maxHeight: height }}>
          <img src={file.url} alt={file.name} />
        </div>
      )}
      {file && kind === 'other' && <p className="muted small">{t('documents.cannotPreview')}</p>}
    </div>
  );
}

export function DocumentViewerModal({ target, onClose }: { target: ViewTarget; onClose: () => void }) {
  return (
    <M3Modal open fullscreen icon="visibility" title={target.name} onClose={onClose}>
      <DocumentViewer target={target} fillHeight />
    </M3Modal>
  );
}
