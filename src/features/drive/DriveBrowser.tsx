// In-app Drive explorer (read-only): browse folders, search and pick files, or
// choose a folder. Opening a file goes to Drive in a new tab.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useErrorMessage, useSession } from '../../session';
import { Alert, Button, EmptyState, ErrorText, Icon, IconButton, Loading, M3Modal, StatusChip } from '../../ui';
import {
  FOLDER_MIME,
  connectDrive,
  isDriveConnected,
  listFolder,
  listSharedDrives,
  listSharedWithMe,
  searchFiles,
  type DriveItem,
} from './driveApi';

export interface PickedItem {
  item: DriveItem;
  /** Folder names below the catalog root, or null when outside it (or from a search). */
  folderPath: string[] | null;
}

interface Crumb {
  id: string;
  name: string;
}

type Place = 'catalog' | 'mydrive' | 'drives' | 'shared';

export function mimeIcon(mime: string): string {
  if (mime === FOLDER_MIME) return 'folder';
  if (mime === 'application/pdf') return 'picture_as_pdf';
  if (mime.startsWith('image/')) return 'image';
  if (mime.includes('spreadsheet') || mime.includes('excel') || mime === 'text/csv') return 'table';
  if (mime.includes('presentation')) return 'slideshow';
  if (mime.includes('document') || mime.includes('word') || mime.startsWith('text/')) return 'description';
  return 'draft';
}

/** Connect button + explanation shown until the user grants read-only Drive access. */
export function DriveConnect({ onConnected }: { onConnected: () => void }) {
  const { t } = useTranslation();
  const { user } = useSession();
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function connect() {
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      await connectDrive(user);
      onConnected();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <Alert tone="info" icon="lock">
        {t('drive.readOnlyNotice')}
      </Alert>
      <div>
        <Button variant="filled" icon="add_to_drive" disabled={busy} onClick={() => void connect()}>
          {busy ? t('drive.connecting') : t('drive.connect')}
        </Button>
      </div>
      <ErrorText message={error} />
    </div>
  );
}

export default function DriveBrowser({
  mode,
  root,
  registered,
  onPickFiles,
  onPickFolder,
  onClose,
}: {
  mode: 'files' | 'folder';
  root: Crumb | null;
  /** Drive file ids already registered as documents (shown with a chip). */
  registered?: Set<string>;
  onPickFiles?: (files: PickedItem[]) => void;
  onPickFolder?: (folder: Crumb) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { perms } = useSession();
  const errorMessage = useErrorMessage();
  const [connected, setConnected] = useState(() => isDriveConnected(perms.uid));
  const [place, setPlace] = useState<Place>(root ? 'catalog' : 'mydrive');
  const [stack, setStack] = useState<Crumb[]>(root ? [root] : [{ id: 'root', name: t('drive.myDrive') }]);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState('');
  const [items, setItems] = useState<DriveItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Map<string, PickedItem>>(new Map());

  const current = stack.at(-1) ?? null;
  const folderPath = root && stack[0]?.id === root.id ? stack.slice(1).map((c) => c.name) : null;

  const load = useCallback(
    async (pageToken: string | null) => {
      setLoading(true);
      setError(null);
      try {
        let page: { items: DriveItem[]; nextPageToken: string | null };
        if (searching) page = await searchFiles(searching, pageToken);
        else if (current) page = await listFolder(current.id, pageToken);
        else if (place === 'drives') page = { items: await listSharedDrives(), nextPageToken: null };
        else page = await listSharedWithMe(pageToken);
        setItems((prev) => (pageToken ? [...prev, ...page.items] : page.items));
        setNext(page.nextPageToken);
      } catch (e) {
        setError(errorMessage(e));
        if (!isDriveConnected(perms.uid)) setConnected(false);
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searching, current?.id, place, perms.uid],
  );

  useEffect(() => {
    if (connected) void load(null);
  }, [connected, load]);

  function go(p: Place) {
    setPlace(p);
    setSearching('');
    setQuery('');
    if (p === 'catalog' && root) setStack([root]);
    else if (p === 'mydrive') setStack([{ id: 'root', name: t('drive.myDrive') }]);
    else setStack([]);
  }

  function open(item: DriveItem) {
    setSearching('');
    setStack((s) => [...s, { id: item.id, name: item.name }]);
  }

  function toggle(item: DriveItem) {
    setSelected((prev) => {
      const m = new Map(prev);
      if (m.has(item.id)) m.delete(item.id);
      else m.set(item.id, { item, folderPath: searching ? null : folderPath });
      return m;
    });
  }

  const places: { value: Place; label: string; icon: string }[] = [
    ...(root ? [{ value: 'catalog' as const, label: root.name || t('drive.catalogFolder'), icon: 'folder_special' }] : []),
    { value: 'mydrive', label: t('drive.myDrive'), icon: 'hard_drive' },
    { value: 'drives', label: t('drive.sharedDrives'), icon: 'folder_shared' },
    { value: 'shared', label: t('drive.sharedWithMe'), icon: 'group' },
  ];

  const canPickFolder = mode === 'folder' && !!current && current.id !== 'root' && !searching;

  return (
    <M3Modal
      open
      wide
      icon="add_to_drive"
      title={mode === 'folder' ? t('drive.pickFolder') : t('drive.pickFiles')}
      onClose={onClose}
      footer={
        connected ? (
          <>
            <Button variant="text" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            {mode === 'files' ? (
              <Button
                variant="filled"
                icon="check"
                disabled={selected.size === 0}
                onClick={() => onPickFiles?.(Array.from(selected.values()))}
              >
                {t('drive.useSelected', { count: selected.size })}
              </Button>
            ) : (
              <Button variant="filled" icon="check" disabled={!canPickFolder} onClick={() => current && onPickFolder?.(current)}>
                {t('drive.useThisFolder')}
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {!connected ? (
        <DriveConnect onConnected={() => setConnected(true)} />
      ) : (
        <div className="stack">
          <div className="filter-chips">
            {places.map((p) => (
              <button
                key={p.value}
                type="button"
                className={`filter-chip${place === p.value && !searching ? ' selected' : ''}`}
                onClick={() => go(p.value)}
              >
                <Icon name={place === p.value && !searching ? 'check' : p.icon} />
                <span className="ellipsis" style={{ maxWidth: 200 }}>
                  {p.label}
                </span>
              </button>
            ))}
          </div>
          {mode === 'files' && (
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                setSearching(query.trim());
              }}
            >
              <input
                type="search"
                value={query}
                placeholder={t('drive.searchPlaceholder')}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (!e.target.value) setSearching('');
                }}
                style={{ flex: 1 }}
              />
              <Button icon="search" type="submit" disabled={!query.trim()}>
                {t('common.search')}
              </Button>
            </form>
          )}
          {searching ? (
            <div className="muted small">{t('drive.searchResults', { query: searching })}</div>
          ) : (
            stack.length > 0 && (
              <nav className="row drive-crumbs" aria-label={t('drive.location')}>
                {stack.map((c, i) => (
                  <span key={c.id} className="row" style={{ gap: 2 }}>
                    {i > 0 && <Icon name="chevron_right" />}
                    <button
                      type="button"
                      className="btn text sm"
                      disabled={i === stack.length - 1}
                      onClick={() => setStack(stack.slice(0, i + 1))}
                    >
                      {c.name}
                    </button>
                  </span>
                ))}
              </nav>
            )
          )}
          {items.length === 0 && loading ? (
            <Loading />
          ) : items.length === 0 ? (
            <EmptyState title={t('drive.empty')} icon="folder_open" />
          ) : (
            <ul className="list drive-list">
              {items.map((item) => {
                const isFolder = item.mimeType === FOLDER_MIME;
                const isRegistered = registered?.has(item.id);
                return (
                  <li key={item.id}>
                    {mode === 'files' && !isFolder ? (
                      <input
                        id={`drive-${item.id}`}
                        type="checkbox"
                        checked={selected.has(item.id)}
                        onChange={() => toggle(item)}
                      />
                    ) : (
                      <span style={{ width: 16 }} />
                    )}
                    <Icon name={mimeIcon(item.mimeType)} />
                    <span className="grow">
                      {isFolder ? (
                        <button type="button" className="btn text sm drive-name" onClick={() => open(item)}>
                          <span className="ellipsis">{item.name}</span>
                        </button>
                      ) : (
                        <label
                          htmlFor={mode === 'files' ? `drive-${item.id}` : undefined}
                          className="drive-name ellipsis"
                          style={{ cursor: mode === 'files' ? 'pointer' : 'default' }}
                        >
                          {item.name}
                        </label>
                      )}
                      {item.modifiedTime && <div className="muted xsmall">{item.modifiedTime.slice(0, 10)}</div>}
                    </span>
                    {isRegistered && (
                      <StatusChip tone="success" icon="check">
                        {t('drive.registered')}
                      </StatusChip>
                    )}
                    {!isFolder && item.webViewLink && (
                      <IconButton
                        icon="open_in_new"
                        label={t('drive.openInDrive')}
                        onClick={() => window.open(item.webViewLink, '_blank', 'noopener,noreferrer')}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {next && (
            <div>
              <Button variant="text" icon="expand_more" disabled={loading} onClick={() => void load(next)}>
                {t('drive.loadMore')}
              </Button>
            </div>
          )}
          <ErrorText message={error} />
        </div>
      )}
    </M3Modal>
  );
}
