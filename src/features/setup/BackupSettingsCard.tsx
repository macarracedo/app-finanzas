import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../../firebase';
import { useDriveConfig } from '../../data';
import { useCollection, useDocument } from '../../lib/hooks';
import { useErrorMessage, useSession } from '../../session';
import type {
  BackupFrequency,
  BackupLimitAction,
  BackupRecord,
  BackupSettings,
  BackupSummary,
  BackupType,
} from '../../types';
import {
  Alert,
  Button,
  Check,
  EmptyState,
  ErrorText,
  Field,
  FilterChips,
  Icon,
  IconButton,
  Loading,
  M3Card,
  M3Modal,
  StatusChip,
} from '../../ui';
import {
  checkFolderWritePermission,
  connectDriveWithWrite,
  downloadFile,
  ensureDriveFolder,
  hasDriveWriteScope,
  isDriveConnected,
  uploadJsonToDrive,
} from '../drive/driveApi';
import { CURRENT_VERSION, BRANCH_NAME } from '../../information';

const BACKUP_SETTINGS_REF = () => doc(db, 'organization_settings', 'backup');
const BACKUPS_COL = () => collection(db, 'backups');
const PAYLOAD_PREFIX = 'appfin_backup_payload_';

const DEFAULT_SETTINGS: BackupSettings = {
  frequency: 'daily',
  scheduledTime: '05:00',
  maxCopies: 10,
  limitAction: 'delete_oldest',
  driveEnabled: false,
  driveAutoSync: false,
  driveAccount: '',
  driveFolderLocation: 'Backups/AppFinanzas',
};

const DB_COLLECTIONS = [
  'communities',
  'campaigns',
  'ledger_movements',
  'bank_transactions',
  'documents',
  'contacts',
  'users',
  'roles',
  'directory',
  'external_payers',
] as const;

const SETTINGS_DOCS = ['main', 'billing', 'drive'] as const;

interface BackupPayload {
  version: string;
  timestamp: string;
  type: BackupType;
  metadata: {
    appVersion: string;
    branch: string;
    createdBy: string;
  };
  database?: Record<string, { id: string; data: Record<string, unknown> }[]>;
  settings?: Record<string, Record<string, unknown>>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function BackupSettingsCard({ readOnly = false }: { readOnly?: boolean }) {
  const { t } = useTranslation();
  const { user, perms } = useSession();
  const errorMessage = useErrorMessage();
  const driveConfig = useDriveConfig();
  const settingsDoc = useDocument<BackupSettings>(() => BACKUP_SETTINGS_REF(), []);
  const backupsCol = useCollection<BackupRecord>(() => query(BACKUPS_COL(), orderBy('createdAt', 'desc')), []);

  const [subTab, setSubTab] = useState<'list' | 'settings' | 'import'>('list');
  const [filter, setFilter] = useState<'all' | 'full' | 'database' | 'settings' | 'drive'>('all');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<BackupSettings>(DEFAULT_SETTINGS);
  const [hydrated, setHydrated] = useState(false);

  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState<{ tone: 'success' | 'error' | 'info' | 'warning'; text: string } | null>(null);
  const [driveRev, setDriveRev] = useState(0);

  // Create modal
  const [creating, setCreating] = useState(false);
  const [newType, setNewType] = useState<BackupType>('full');
  const [syncDriveOnCreate, setSyncDriveOnCreate] = useState(false);

  // Restore modal
  const [restoreTarget, setRestoreTarget] = useState<BackupRecord | null>(null);

  // Import preview
  const [importFileName, setImportFileName] = useState('');
  const [importPayload, setImportPayload] = useState<BackupPayload | null>(null);

  useEffect(() => {
    if (settingsDoc.loading || hydrated) return;
    if (settingsDoc.data) {
      setForm({
        ...DEFAULT_SETTINGS,
        ...settingsDoc.data,
        driveAccount: settingsDoc.data.driveAccount || user?.email || '',
      });
    } else {
      setForm({
        ...DEFAULT_SETTINGS,
        driveAccount: user?.email || '',
      });
    }
    setHydrated(true);
  }, [settingsDoc.loading, settingsDoc.data, hydrated, user?.email]);

  const effectiveSettings = settingsDoc.data ? { ...DEFAULT_SETTINGS, ...settingsDoc.data } : form;
  const driveConnected = isDriveConnected(perms.uid);
  const driveCanWrite = hasDriveWriteScope(perms.uid);
  void driveRev;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return backupsCol.data.filter((b) => {
      if (filter === 'full' && b.type !== 'full') return false;
      if (filter === 'database' && b.type !== 'database') return false;
      if (filter === 'settings' && b.type !== 'settings') return false;
      if (filter === 'drive' && !b.driveSynced) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.id.toLowerCase().includes(q) ||
        (b.driveLocation ?? '').toLowerCase().includes(q)
      );
    });
  }, [backupsCol.data, filter, search]);

  const counts = useMemo(() => {
    const list = backupsCol.data;
    return {
      total: list.length,
      full: list.filter((b) => b.type === 'full').length,
      database: list.filter((b) => b.type === 'database' || b.type === 'full').length,
      settings: list.filter((b) => b.type === 'settings' || b.type === 'full').length,
      drive: list.filter((b) => b.driveSynced).length,
    };
  }, [backupsCol.data]);

  async function saveSettings() {
    if (readOnly) return;
    setBusy(true);
    setAlert(null);
    try {
      const clean: BackupSettings = {
        ...form,
        maxCopies: Math.max(1, Math.min(100, Math.round(Number(form.maxCopies) || 10))),
        scheduledTime: /^\d{2}:\d{2}$/.test(form.scheduledTime) ? form.scheduledTime : '05:00',
        driveAccount: form.driveAccount.trim(),
        driveFolderLocation: form.driveFolderLocation.trim() || 'Backups/AppFinanzas',
      };
      await setDoc(BACKUP_SETTINGS_REF(), { ...clean, updatedAt: serverTimestamp() });
      setAlert({ tone: 'success', text: t('backup.settingsSaved') });
    } catch (e) {
      setAlert({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function connectDrive() {
    if (readOnly || !auth.currentUser) return;
    setBusy(true);
    setAlert(null);
    try {
      await connectDriveWithWrite(auth.currentUser);
      setDriveRev((n) => n + 1);
      setForm((prev) => ({
        ...prev,
        driveAccount: auth.currentUser?.email || prev.driveAccount,
        driveEnabled: true,
      }));
      setAlert({ tone: 'success', text: t('backup.driveConnected') });
    } catch (e) {
      setAlert({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function resolveBackupFolderId(folderPath: string): Promise<string> {
    const rootId = driveConfig.data?.rootFolderId;
    if (!rootId) throw new Error(t('backup.driveRootMissing'));
    let targetId = rootId;
    const segments = folderPath
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const seg of segments) {
      const perm = await checkFolderWritePermission(targetId);
      if (!perm.canAddChildren) {
        throw new Error(t('issuedInvoices.driveFolderNoWriteAccess', { folder: perm.name }));
      }
      targetId = await ensureDriveFolder(seg, targetId);
    }
    const finalPerm = await checkFolderWritePermission(targetId);
    if (!finalPerm.canAddChildren) {
      throw new Error(t('issuedInvoices.driveFolderNoWriteAccess', { folder: finalPerm.name }));
    }
    return targetId;
  }

  async function createBackup() {
    if (readOnly) return;
    setBusy(true);
    setAlert(null);
    try {
      const cfg = effectiveSettings;
      if (backupsCol.data.length >= cfg.maxCopies) {
        if (cfg.limitAction === 'stop_backups') {
          setAlert({ tone: 'warning', text: t('backup.limitReachedStop', { max: cfg.maxCopies }) });
          setBusy(false);
          return;
        }
        const oldest = [...backupsCol.data].sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        );
        const excess = backupsCol.data.length - cfg.maxCopies + 1;
        for (const item of oldest.slice(0, excess)) {
          await deleteDoc(doc(BACKUPS_COL(), item.id));
          try {
            localStorage.removeItem(`${PAYLOAD_PREFIX}${item.id}`);
          } catch {
            /* ignore */
          }
        }
      }

      const now = new Date();
      const iso = now.toISOString();
      const backupId = `bk_${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
        now.getDate(),
      ).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(
        2,
        '0',
      )}${String(now.getSeconds()).padStart(2, '0')}_${newType}`;

      const payload: BackupPayload = {
        version: '1.0',
        timestamp: iso,
        type: newType,
        metadata: {
          appVersion: CURRENT_VERSION,
          branch: BRANCH_NAME,
          createdBy: user?.email || perms.uid,
        },
      };

      const summary: BackupSummary = {
        communitiesCount: 0,
        campaignsCount: 0,
        movementsCount: 0,
        bankTransactionsCount: 0,
        documentsCount: 0,
        contactsCount: 0,
        usersCount: 0,
      };

      if (newType === 'full' || newType === 'database') {
        const database: Record<string, { id: string; data: Record<string, unknown> }[]> = {};
        for (const name of DB_COLLECTIONS) {
          const snap = await getDocs(collection(db, name));
          database[name] = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
        }
        payload.database = database;
        summary.communitiesCount = database.communities?.length ?? 0;
        summary.campaignsCount = database.campaigns?.length ?? 0;
        summary.movementsCount = database.ledger_movements?.length ?? 0;
        summary.bankTransactionsCount = database.bank_transactions?.length ?? 0;
        summary.documentsCount = database.documents?.length ?? 0;
        summary.contactsCount = database.contacts?.length ?? 0;
        summary.usersCount = database.users?.length ?? 0;
      }

      if (newType === 'full' || newType === 'settings') {
        const settingsData: Record<string, Record<string, unknown>> = {};
        for (const id of SETTINGS_DOCS) {
          const snap = await getDocs(query(collection(db, 'organization_settings')));
          snap.docs.forEach((d) => {
            if (d.id === id) settingsData[id] = d.data() as Record<string, unknown>;
          });
        }
        payload.settings = settingsData;
      }

      const jsonStr = JSON.stringify(payload);
      const sizeBytes = new Blob([jsonStr]).size;
      const sizeFormatted = formatBytes(sizeBytes);

      try {
        localStorage.setItem(`${PAYLOAD_PREFIX}${backupId}`, jsonStr);
      } catch {
        /* localStorage quota may be exceeded for large backups */
      }

      let driveSynced = false;
      let driveFileId: string | undefined;
      let driveFileUrl: string | undefined;

      if (syncDriveOnCreate) {
        if (!isDriveConnected(perms.uid) || !hasDriveWriteScope(perms.uid)) {
          setAlert({ tone: 'warning', text: t('issuedInvoices.driveWritePermissionRequired') });
        } else {
          try {
            const folderId = await resolveBackupFolderId(cfg.driveFolderLocation);
            const uploaded = await uploadJsonToDrive(`${backupId}.json`, payload, folderId);
            driveSynced = true;
            driveFileId = uploaded.id;
            driveFileUrl = uploaded.webViewLink;
          } catch (driveErr) {
            setAlert({ tone: 'warning', text: `${t('backup.driveUploadError')} (${errorMessage(driveErr)})` });
          }
        }
      }

      const typeLabel =
        newType === 'full'
          ? t('backup.typeFull')
          : newType === 'database'
            ? t('backup.typeDatabase')
            : t('backup.typeSettings');

      const record: BackupRecord = {
        id: backupId,
        name: `${typeLabel} - ${now.toLocaleString()}`,
        type: newType,
        createdAt: iso,
        sizeBytes,
        sizeFormatted,
        status: 'completed',
        isAuto: false,
        driveSynced,
        ...(driveFileId ? { driveFileId } : {}),
        ...(driveFileUrl ? { driveFileUrl } : {}),
        ...(driveSynced ? { driveLocation: cfg.driveFolderLocation } : {}),
        createdBy: user?.email || perms.uid,
        summary,
      };

      await setDoc(doc(BACKUPS_COL(), backupId), record);
      setCreating(false);
      if (!alert) {
        setAlert({ tone: 'success', text: t('backup.created') });
      }
    } catch (e) {
      setAlert({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function loadPayloadFor(record: BackupRecord): Promise<BackupPayload | null> {
    try {
      const local = localStorage.getItem(`${PAYLOAD_PREFIX}${record.id}`);
      if (local) return JSON.parse(local) as BackupPayload;
    } catch {
      /* ignore */
    }
    if (record.driveFileId && isDriveConnected(perms.uid)) {
      const f = await downloadFile(record.driveFileId);
      const txt = await f.blob.text();
      return JSON.parse(txt) as BackupPayload;
    }
    return null;
  }

  async function downloadBackup(record: BackupRecord) {
    setBusy(true);
    setAlert(null);
    try {
      const payload = await loadPayloadFor(record);
      if (!payload) {
        setAlert({ tone: 'warning', text: t('backup.payloadUnavailable') });
        return;
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${record.id}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setAlert({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function syncBackupToDrive(record: BackupRecord) {
    if (readOnly) return;
    setBusy(true);
    setAlert(null);
    try {
      if (!isDriveConnected(perms.uid) || !hasDriveWriteScope(perms.uid)) {
        setAlert({ tone: 'warning', text: t('issuedInvoices.driveWritePermissionRequired') });
        return;
      }
      const payload = await loadPayloadFor(record);
      if (!payload) {
        setAlert({ tone: 'warning', text: t('backup.payloadUnavailable') });
        return;
      }
      const folderId = await resolveBackupFolderId(effectiveSettings.driveFolderLocation);
      const uploaded = await uploadJsonToDrive(`${record.id}.json`, payload, folderId);
      await setDoc(
        doc(BACKUPS_COL(), record.id),
        {
          driveSynced: true,
          driveFileId: uploaded.id,
          driveFileUrl: uploaded.webViewLink,
          driveLocation: effectiveSettings.driveFolderLocation,
        },
        { merge: true },
      );
      setAlert({ tone: 'success', text: t('backup.syncedToDrive') });
    } catch (e) {
      setAlert({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function deleteBackup(record: BackupRecord) {
    if (readOnly) return;
    if (!window.confirm(t('backup.deleteConfirm', { name: record.name }))) return;
    setBusy(true);
    setAlert(null);
    try {
      await deleteDoc(doc(BACKUPS_COL(), record.id));
      try {
        localStorage.removeItem(`${PAYLOAD_PREFIX}${record.id}`);
      } catch {
        /* ignore */
      }
      setAlert({ tone: 'success', text: t('backup.deleted') });
    } catch (e) {
      setAlert({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  async function restoreFromPayload(payload: BackupPayload) {
    if (readOnly) return;
    setBusy(true);
    setAlert(null);
    try {
      if (payload.database) {
        for (const [colName, docs] of Object.entries(payload.database)) {
          if (!Array.isArray(docs) || docs.length === 0) continue;
          let batch = writeBatch(db);
          let count = 0;
          for (const entry of docs) {
            batch.set(doc(db, colName, entry.id), entry.data, { merge: true });
            count += 1;
            if (count >= 400) {
              await batch.commit();
              batch = writeBatch(db);
              count = 0;
            }
          }
          if (count > 0) await batch.commit();
        }
      }
      if (payload.settings) {
        for (const [docId, data] of Object.entries(payload.settings)) {
          if (docId === 'main' || docId === 'billing' || docId === 'drive') {
            await setDoc(doc(db, 'organization_settings', docId), data, { merge: true });
          }
        }
      }
      setRestoreTarget(null);
      setImportPayload(null);
      setImportFileName('');
      setSubTab('list');
      setAlert({ tone: 'success', text: t('backup.restored') });
    } catch (e) {
      setAlert({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  function handleImportFile(file: File | null) {
    if (!file) return;
    setImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as BackupPayload;
        if (!parsed || typeof parsed !== 'object' || (!parsed.database && !parsed.settings)) {
          setAlert({ tone: 'error', text: t('backup.invalidFile') });
          setImportPayload(null);
          return;
        }
        setImportPayload(parsed);
        setAlert(null);
      } catch {
        setAlert({ tone: 'error', text: t('backup.invalidFile') });
        setImportPayload(null);
      }
    };
    reader.readAsText(file);
  }

  if (settingsDoc.loading || backupsCol.loading) return <Loading />;

  return (
    <div className="stack" style={{ gap: 16 }}>
      {readOnly && <Alert tone="info" icon="lock">{t('backup.readOnlyNotice')}</Alert>}
      {alert && <Alert tone={alert.tone}>{alert.text}</Alert>}
      <ErrorText message={settingsDoc.error ?? backupsCol.error} />

      <div className="row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0 }}>{t('backup.title')}</h2>
          <div className="small muted">{t('backup.subtitle')}</div>
        </div>
        {!readOnly && (
          <div className="row" style={{ gap: 8 }}>
            <Button
              variant="filled"
              icon="add_circle"
              disabled={busy}
              onClick={() => {
                setNewType('full');
                setSyncDriveOnCreate(effectiveSettings.driveEnabled && driveConnected && driveCanWrite);
                setCreating(true);
              }}
            >
              {t('backup.createNow')}
            </Button>
          </div>
        )}
      </div>

      {/* KPI cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
        <M3Card compact>
          <div className="xsmall muted">{t('backup.kpiStored')}</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 600 }} className="tabular">
            {counts.total} / {effectiveSettings.maxCopies}
          </div>
          <div className="xsmall muted">
            {effectiveSettings.limitAction === 'delete_oldest' ? t('backup.limitRotate') : t('backup.limitStop')}
          </div>
        </M3Card>
        <M3Card compact>
          <div className="xsmall muted">{t('backup.typeDatabase')}</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 600 }} className="tabular">{counts.database}</div>
          <div className="xsmall muted">{t('backup.kpiDbHint')}</div>
        </M3Card>
        <M3Card compact>
          <div className="xsmall muted">{t('backup.typeSettings')}</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 600 }} className="tabular">{counts.settings}</div>
          <div className="xsmall muted">{t('backup.kpiSettingsHint')}</div>
        </M3Card>
        <M3Card compact>
          <div className="xsmall muted">{t('backup.kpiSchedule')}</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 600 }} className="tabular">
            {effectiveSettings.scheduledTime} h
          </div>
          <div className="xsmall muted">{t(`backup.freq.${effectiveSettings.frequency}`)}</div>
        </M3Card>
        <M3Card compact>
          <div className="xsmall muted">Google Drive</div>
          <div style={{ fontSize: '1.15rem', fontWeight: 600 }}>
            {effectiveSettings.driveEnabled ? t('backup.active') : t('backup.inactive')}
          </div>
          <div className="xsmall muted ellipsis">{effectiveSettings.driveAccount || t('backup.notConfigured')}</div>
        </M3Card>
      </div>

      {/* Sub-tabs */}
      <div className="tabs" role="tablist">
        <button type="button" role="tab" className={`tab${subTab === 'list' ? ' active' : ''}`} onClick={() => setSubTab('list')}>
          {t('backup.tabList')} ({counts.total})
        </button>
        <button type="button" role="tab" className={`tab${subTab === 'settings' ? ' active' : ''}`} onClick={() => setSubTab('settings')}>
          {t('backup.tabSettings')}
        </button>
        {!readOnly && (
          <button type="button" role="tab" className={`tab${subTab === 'import' ? ' active' : ''}`} onClick={() => setSubTab('import')}>
            {t('backup.tabImport')}
          </button>
        )}
      </div>

      {subTab === 'list' && (
        <div className="stack" style={{ gap: 12 }}>
          <div className="row between" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <FilterChips
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: t('common.all') },
                { value: 'full', label: t('backup.typeFull') },
                { value: 'database', label: t('backup.typeDatabase') },
                { value: 'settings', label: t('backup.typeSettings') },
                { value: 'drive', label: 'Google Drive' },
              ]}
            />
            <input
              type="search"
              value={search}
              placeholder={t('backup.searchPlaceholder')}
              onChange={(e) => setSearch(e.target.value)}
              style={{ maxWidth: 280, flex: '1 1 200px' }}
            />
          </div>

          {filtered.length === 0 ? (
            <M3Card>
              <EmptyState
                icon="cloud_off"
                title={t('backup.emptyTitle')}
                text={t('backup.emptyText')}
                action={
                  !readOnly && (
                    <Button variant="filled" icon="add_circle" onClick={() => setCreating(true)}>
                      {t('backup.createNow')}
                    </Button>
                  )
                }
              />
            </M3Card>
          ) : (
            <div className="grid-cards">
              {filtered.map((item) => (
                <M3Card key={item.id} compact>
                  <div className="stack" style={{ gap: 10 }}>
                    <div className="row between" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <StatusChip tone={item.type === 'full' ? 'primary' : item.type === 'database' ? 'success' : 'neutral'}>
                        {item.type === 'full'
                          ? t('backup.typeFull')
                          : item.type === 'database'
                            ? t('backup.typeDatabase')
                            : t('backup.typeSettings')}
                      </StatusChip>
                      <div className="row" style={{ gap: 4 }}>
                        <StatusChip tone="neutral">{item.isAuto ? 'Auto' : 'Manual'}</StatusChip>
                        {item.driveSynced && <StatusChip tone="success" icon="add_to_drive">Drive</StatusChip>}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.95rem' }}>{item.name}</div>
                      <div className="xsmall muted tabular">{item.sizeFormatted} · {item.createdBy}</div>
                    </div>
                    {(item.type === 'full' || item.type === 'database') && (
                      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <StatusChip tone="neutral">{item.summary.movementsCount} mov.</StatusChip>
                        <StatusChip tone="neutral">{item.summary.documentsCount} doc.</StatusChip>
                        <StatusChip tone="neutral">{item.summary.contactsCount} cont.</StatusChip>
                        <StatusChip tone="neutral">{item.summary.usersCount} usr.</StatusChip>
                      </div>
                    )}
                    <div className="row between" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <div className="row" style={{ gap: 4 }}>
                        <Button small variant="outlined" icon="download" disabled={busy} onClick={() => void downloadBackup(item)}>
                          JSON
                        </Button>
                        {!readOnly && (
                          <Button small variant="tonal" icon="history" disabled={busy} onClick={() => setRestoreTarget(item)}>
                            {t('backup.restore')}
                          </Button>
                        )}
                      </div>
                      <div className="row" style={{ gap: 2 }}>
                        {item.driveSynced && item.driveFileUrl ? (
                          <IconButton
                            icon="open_in_new"
                            label="Drive"
                            onClick={() => window.open(item.driveFileUrl, '_blank', 'noopener,noreferrer')}
                          />
                        ) : (
                          !readOnly && (
                            <IconButton
                              icon="add_to_drive"
                              label={t('backup.syncDrive')}
                              disabled={busy}
                              onClick={() => void syncBackupToDrive(item)}
                            />
                          )
                        )}
                        {!readOnly && (
                          <IconButton
                            icon="delete"
                            label={t('common.delete')}
                            disabled={busy}
                            onClick={() => void deleteBackup(item)}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                </M3Card>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'settings' && (
        <M3Card title={t('backup.tabSettings')}>
          <div className="form">
            <div className="form-grid">
              <Field label={t('backup.frequency')}>
                <select
                  value={form.frequency}
                  disabled={readOnly}
                  onChange={(e) => setForm((p) => ({ ...p, frequency: e.target.value as BackupFrequency }))}
                >
                  <option value="daily">{t('backup.freq.daily')}</option>
                  <option value="every_12h">{t('backup.freq.every_12h')}</option>
                  <option value="weekly">{t('backup.freq.weekly')}</option>
                </select>
              </Field>
              <Field label={t('backup.scheduledTime')}>
                <input
                  type="time"
                  value={form.scheduledTime}
                  disabled={readOnly}
                  onChange={(e) => setForm((p) => ({ ...p, scheduledTime: e.target.value }))}
                />
              </Field>
            </div>
            <div className="form-grid">
              <Field label={t('backup.maxCopies')}>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={form.maxCopies}
                  disabled={readOnly}
                  onChange={(e) => setForm((p) => ({ ...p, maxCopies: Number(e.target.value) || 10 }))}
                />
              </Field>
              <Field label={t('backup.limitAction')}>
                <select
                  value={form.limitAction}
                  disabled={readOnly}
                  onChange={(e) => setForm((p) => ({ ...p, limitAction: e.target.value as BackupLimitAction }))}
                >
                  <option value="delete_oldest">{t('backup.limitRotate')}</option>
                  <option value="stop_backups">{t('backup.limitStop')}</option>
                </select>
              </Field>
            </div>

            <div style={{ opacity: readOnly ? 0.6 : 1, pointerEvents: readOnly ? 'none' : 'auto' }}>
              <Check
                checked={form.driveEnabled}
                onChange={(v) => !readOnly && setForm((p) => ({ ...p, driveEnabled: v }))}
                label={t('backup.driveEnabled')}
                hint={t('backup.driveEnabledHint')}
              />
            </div>
            <div style={{ opacity: readOnly ? 0.6 : 1, pointerEvents: readOnly ? 'none' : 'auto' }}>
              <Check
                checked={form.driveAutoSync}
                onChange={(v) => !readOnly && setForm((p) => ({ ...p, driveAutoSync: v }))}
                label={t('backup.driveAutoSync')}
              />
            </div>
            <div className="form-grid">
              <Field label={t('backup.driveAccount')}>
                <input
                  value={form.driveAccount}
                  disabled={readOnly}
                  onChange={(e) => setForm((p) => ({ ...p, driveAccount: e.target.value }))}
                  placeholder="admin@gdg.gal"
                />
              </Field>
              <Field label={t('backup.driveFolderLocation')}>
                <input
                  value={form.driveFolderLocation}
                  disabled={readOnly}
                  onChange={(e) => setForm((p) => ({ ...p, driveFolderLocation: e.target.value }))}
                  placeholder="Backups/AppFinanzas"
                />
              </Field>
            </div>

            {!readOnly && (
              <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <Button variant="tonal" icon="add_to_drive" disabled={busy} onClick={() => void connectDrive()}>
                  {driveConnected && driveCanWrite ? t('backup.driveConnected') : t('backup.connectDrive')}
                </Button>
                <Button variant="filled" icon="save" disabled={busy} onClick={() => void saveSettings()}>
                  {busy ? t('common.saving') : t('common.save')}
                </Button>
              </div>
            )}
          </div>
        </M3Card>
      )}

      {subTab === 'import' && !readOnly && (
        <M3Card title={t('backup.tabImport')}>
          <div className="stack" style={{ gap: 12 }}>
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => handleImportFile(e.target.files?.[0] ?? null)}
            />
            {importPayload && (
              <M3Card compact>
                <div className="stack" style={{ gap: 8 }}>
                  <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                    <Icon name="description" />
                    <span className="small strong">{importFileName}</span>
                  </div>
                  <div className="xsmall muted">
                    {importPayload.timestamp} · {importPayload.type} · v{importPayload.metadata?.appVersion || '?'}
                  </div>
                  <div className="row end" style={{ gap: 8 }}>
                    <Button variant="text" onClick={() => { setImportPayload(null); setImportFileName(''); }}>
                      {t('common.cancel')}
                    </Button>
                    <Button variant="filled" icon="history" disabled={busy} onClick={() => void restoreFromPayload(importPayload)}>
                      {t('backup.restore')}
                    </Button>
                  </div>
                </div>
              </M3Card>
            )}
          </div>
        </M3Card>
      )}

      <M3Modal
        open={creating}
        title={t('backup.createNow')}
        icon="backup"
        onClose={() => setCreating(false)}
        footer={
          <>
            <Button variant="text" onClick={() => setCreating(false)}>{t('common.cancel')}</Button>
            <Button variant="filled" icon="save" disabled={busy} onClick={() => void createBackup()}>
              {busy ? t('common.saving') : t('backup.createNow')}
            </Button>
          </>
        }
      >
        <div className="form">
          <Field label={t('backup.typeLabel')}>
            <select value={newType} onChange={(e) => setNewType(e.target.value as BackupType)}>
              <option value="full">{t('backup.typeFull')}</option>
              <option value="database">{t('backup.typeDatabase')}</option>
              <option value="settings">{t('backup.typeSettings')}</option>
            </select>
          </Field>
          <Check
            checked={syncDriveOnCreate}
            onChange={setSyncDriveOnCreate}
            label={t('backup.syncDriveOnCreate')}
          />
        </div>
      </M3Modal>

      <M3Modal
        open={Boolean(restoreTarget)}
        title={t('backup.restoreTitle')}
        icon="history"
        onClose={() => setRestoreTarget(null)}
        footer={
          <>
            <Button variant="text" onClick={() => setRestoreTarget(null)}>{t('common.cancel')}</Button>
            <Button
              variant="filled"
              disabled={busy}
              onClick={() => {
                if (!restoreTarget) return;
                void loadPayloadFor(restoreTarget).then((p) => {
                  if (!p) {
                    setAlert({ tone: 'warning', text: t('backup.payloadUnavailable') });
                    setRestoreTarget(null);
                    return;
                  }
                  return restoreFromPayload(p);
                });
              }}
            >
              {t('backup.restoreConfirm')}
            </Button>
          </>
        }
      >
        <Alert tone="warning">{t('backup.restoreWarning', { name: restoreTarget?.name ?? '' })}</Alert>
      </M3Modal>
    </div>
  );
}
