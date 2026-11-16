// Settings card: Drive folder catalog (root folder, folder rules) and the
// read-only sync that registers every invoice and receipt as a document.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCommunities, useDriveConfig } from '../../data';
import { useErrorMessage, useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { Alert, Button, ErrorText, Field, Icon, IconButton, M3Card, Segmented, Stat } from '../../ui';
import type { Community, DriveCatalogConfig } from '../../types';
import { DirectionChip } from '../documents/DocumentsSection';
import DriveBrowser, { DriveConnect } from './DriveBrowser';
import { isDriveConnected, scanTree } from './driveApi';
import { communityFolderList, emptyCatalogConfig, mayContainMatches, planSync, type CatalogConfigDraft, type SyncPlan } from './catalog';
import { applySyncPlan, loadAllDocuments, saveCatalogConfig } from './service';

function toDraft(c: DriveCatalogConfig | null, fallbackCommunity: string): CatalogConfigDraft {
  if (!c) return { ...emptyCatalogConfig(), defaultCommunityId: fallbackCommunity };
  return {
    rootFolderId: c.rootFolderId,
    rootFolderName: c.rootFolderName,
    rules: c.rules.map((r) => ({ ...r })),
    communityFolders: { ...c.communityFolders },
    defaultCommunityId: c.defaultCommunityId || fallbackCommunity,
  };
}

const same = (a: CatalogConfigDraft, b: CatalogConfigDraft) => JSON.stringify(a) === JSON.stringify(b);

export default function DriveCatalogSettings() {
  const { t } = useTranslation();
  const { intermediateEnabled, labels } = useSession();
  const errorMessage = useErrorMessage();
  const config = useDriveConfig();
  const all = useCommunities();
  const communities = useMemo(
    () => all.data.filter((c) => (intermediateEnabled ? !c.isDefault : c.isDefault)),
    [all.data, intermediateEnabled],
  );
  const fallbackCommunity = !intermediateEnabled || communities.length === 1 ? (communities[0]?.id ?? '') : '';
  const saved = useMemo(
    () => (config.loading ? null : toDraft(config.data, fallbackCommunity)),
    [config.loading, config.data, fallbackCommunity],
  );
  const [draft, setDraft] = useState<CatalogConfigDraft | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (saved && !draft) setDraft(saved);
  }, [saved, draft]);

  if (!draft || !saved) return null;
  const dirty = !config.data || !same(draft, saved);
  const usesCommunityFolder = draft.rules.some((r) => r.path.includes('{community}'));
  const set = (patch: Partial<CatalogConfigDraft>) => setDraft({ ...draft, ...patch });
  const setRule = (i: number, patch: Partial<CatalogConfigDraft['rules'][number]>) =>
    set({ rules: draft.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const valid = draft.rootFolderId !== '' && draft.rules.some((r) => r.path.trim() !== '');

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await saveCatalogConfig(draft, config.data);
      setNotice(t('drive.configSaved'));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <M3Card title={t('drive.catalogTitle')}>
      <div className="form">
        <p className="muted small" style={{ margin: 0 }}>
          {t('drive.catalogIntro')}
        </p>
        <Alert tone="info" icon="lock">
          {t('drive.readOnlyNotice')}
        </Alert>

        <Field label={t('drive.rootFolder')} hint={t('drive.rootFolderHint')}>
          <div className="row">
            <Icon name="folder_special" />
            <span className="grow ellipsis" style={{ flex: 1, minWidth: 0 }}>
              {draft.rootFolderId ? (
                <>
                  <strong>{draft.rootFolderName}</strong> <span className="muted xsmall">{draft.rootFolderId}</span>
                </>
              ) : (
                <span className="muted">{t('drive.noRootFolder')}</span>
              )}
            </span>
            <Button icon="folder_open" onClick={() => setPicking(true)}>
              {t('drive.chooseFolder')}
            </Button>
          </div>
        </Field>

        <Field label={t('drive.rules')} hint={t('drive.rulesHint')}>
          <div className="stack" style={{ gap: 8 }}>
            {draft.rules.map((r, i) => (
              <div key={i} className="row drive-rule">
                <input
                  value={r.path}
                  maxLength={200}
                  placeholder={t('drive.rulePathPlaceholder')}
                  aria-label={t('drive.rulePath')}
                  onChange={(e) => setRule(i, { path: e.target.value })}
                  style={{ flex: '2 1 220px' }}
                />
                <Segmented
                  value={r.direction}
                  onChange={(v) => setRule(i, { direction: v })}
                  options={[
                    { value: 'received', label: t('documents.direction.received'), icon: 'move_to_inbox' },
                    { value: 'issued', label: t('documents.direction.issued'), icon: 'outbox' },
                  ]}
                />
                {intermediateEnabled && (
                  <select
                    value={r.communityId}
                    aria-label={labels.community}
                    onChange={(e) => setRule(i, { communityId: e.target.value })}
                    style={{ flex: '1 1 160px' }}
                  >
                    <option value="">{t('drive.ruleCommunityAuto', { community: labels.communityLower })}</option>
                    {communities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
                <IconButton icon="delete" label={t('common.remove')} onClick={() => set({ rules: draft.rules.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <div>
              <Button
                variant="text"
                icon="add"
                disabled={draft.rules.length >= 30}
                onClick={() => set({ rules: [...draft.rules, { path: '', direction: 'received', communityId: '' }] })}
              >
                {t('drive.addRule')}
              </Button>
            </div>
          </div>
        </Field>

        {intermediateEnabled && (
          <Field label={t('drive.defaultCommunity', { community: labels.communityLower })} hint={t('drive.defaultCommunityHint')}>
            <select value={draft.defaultCommunityId} onChange={(e) => set({ defaultCommunityId: e.target.value })}>
              <option value="">{t('common.none')}</option>
              {communities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        )}

        {intermediateEnabled && usesCommunityFolder && (
          <Field label={t('drive.communityFolders', { communities: labels.communitiesLower })} hint={t('drive.communityFoldersHint')}>
            <div className="form-grid">
              {communities.map((c) => (
                <label key={c.id} className="stack" style={{ gap: 4 }}>
                  <span className="small">{c.name}</span>
                  <input
                    value={draft.communityFolders[c.id] ?? ''}
                    maxLength={100}
                    placeholder={c.name}
                    onChange={(e) => set({ communityFolders: { ...draft.communityFolders, [c.id]: e.target.value } })}
                  />
                </label>
              ))}
            </div>
          </Field>
        )}

        <div className="row">
          <Button variant="filled" icon="save" disabled={busy || !dirty || !valid} onClick={() => void save()}>
            {busy ? t('common.saving') : t('drive.saveConfig')}
          </Button>
          {dirty && config.data && <span className="muted small">{t('drive.unsaved')}</span>}
        </div>
        {notice && <Alert tone="success">{notice}</Alert>}
        <ErrorText message={error} />

        {config.data && config.data.rootFolderId && (
          <DriveSync config={config.data} communities={communities} disabled={dirty} />
        )}
      </div>

      {picking && (
        <DriveBrowser
          mode="folder"
          root={draft.rootFolderId ? { id: draft.rootFolderId, name: draft.rootFolderName } : null}
          onClose={() => setPicking(false)}
          onPickFolder={(f) => {
            set({ rootFolderId: f.id, rootFolderName: f.name });
            setPicking(false);
          }}
        />
      )}
    </M3Card>
  );
}

type Phase = 'idle' | 'connect' | 'scanning' | 'preview' | 'applying' | 'done';

function DriveSync({ config, communities, disabled }: { config: DriveCatalogConfig; communities: Community[]; disabled: boolean }) {
  const { t } = useTranslation();
  const { perms, locale } = useSession();
  const errorMessage = useErrorMessage();
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState('');
  const [plan, setPlan] = useState<SyncPlan | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const communityName = useMemo(() => new Map(communities.map((c) => [c.id, c.name])), [communities]);

  async function scan() {
    if (!isDriveConnected(perms.uid)) {
      setPhase('connect');
      return;
    }
    setPhase('scanning');
    setError(null);
    setPlan(null);
    try {
      const folders = communityFolderList(config, communities);
      const res = await scanTree(
        config.rootFolderId,
        (path) => mayContainMatches(config.rules, path, folders),
        (f, n) => setProgress(t('drive.scanProgress', { folders: f, files: n })),
      );
      const existing = await loadAllDocuments();
      setTruncated(res.truncated);
      setPlan(planSync(res.files, existing, config, communities, !res.truncated));
      setPhase('preview');
    } catch (e) {
      setError(errorMessage(e));
      setPhase(isDriveConnected(perms.uid) ? 'idle' : 'connect');
    }
  }

  async function apply() {
    if (!plan) return;
    setPhase('applying');
    setError(null);
    try {
      await applySyncPlan(plan, perms.uid, (d, n) => setProgress(t('drive.applyProgress', { done: d, total: n })));
      setPhase('done');
    } catch (e) {
      setError(errorMessage(e));
      setPhase('preview');
    }
  }

  const last = config.lastSyncAt?.toDate();

  return (
    <section className="stack drive-sync">
      <div className="section-head" style={{ marginBottom: 0 }}>
        <div>
          <h3 style={{ margin: 0 }}>{t('drive.syncTitle')}</h3>
          <div className="muted small">
            {last ? t('drive.lastSync', { date: formatDate(last.toISOString().slice(0, 10), locale) }) : t('drive.neverSynced')}
          </div>
        </div>
        <Button
          variant="tonal"
          icon="sync"
          disabled={disabled || phase === 'scanning' || phase === 'applying'}
          onClick={() => void scan()}
        >
          {phase === 'scanning' ? t('drive.scanning') : t('drive.syncNow')}
        </Button>
      </div>
      {disabled && <span className="muted small">{t('drive.saveBeforeSync')}</span>}
      {phase === 'connect' && (
        <DriveConnect
          onConnected={() => {
            setPhase('idle');
            void scan();
          }}
        />
      )}
      {(phase === 'scanning' || phase === 'applying') && progress && <div className="muted small">{progress}</div>}
      {phase === 'done' && plan && (
        <Alert tone="success">{t('drive.syncDone', { created: plan.create.length, updated: plan.update.length })}</Alert>
      )}
      {plan && (phase === 'preview' || phase === 'applying') && (
        <>
          {truncated && <Alert tone="warning">{t('drive.truncated')}</Alert>}
          <div className="stats">
            <Stat label={t('drive.planNew')} value={plan.create.length} icon="add_circle" />
            <Stat label={t('drive.planUpdated')} value={plan.update.length} icon="edit" />
            <Stat label={t('drive.planUnchanged')} value={plan.unchanged} icon="check_circle" />
            <Stat label={t('drive.planUnmatched')} value={plan.unmatched.length} icon="help" />
          </div>
          {plan.create.length > 0 && (
            <div className="table-card">
              <div className="table-scroll" style={{ maxHeight: 360 }}>
                <table>
                  <thead>
                    <tr>
                      <th>{t('common.date')}</th>
                      <th>{t('drive.file')}</th>
                      <th>{t('drive.folder')}</th>
                      <th>{t('common.type')}</th>
                      <th>{t('drive.communityCol')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.create.slice(0, 200).map((e) => (
                      <tr key={e.docId}>
                        <td className="nowrap">{e.documentDate ? formatDate(e.documentDate, locale) : '—'}</td>
                        <td>
                          <a href={e.file.webViewLink} target="_blank" rel="noopener noreferrer">
                            {e.file.name}
                          </a>
                        </td>
                        <td className="muted small">{e.drivePath}</td>
                        <td>
                          <DirectionChip direction={e.direction} />
                        </td>
                        <td className="small">{communityName.get(e.communityId) ?? e.communityId}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {plan.create.length > 200 && <div className="muted xsmall" style={{ padding: 8 }}>{t('drive.andMore', { count: plan.create.length - 200 })}</div>}
            </div>
          )}
          <SyncDetails plan={plan} />
          <div className="row">
            <Button
              variant="filled"
              icon="library_add"
              disabled={phase === 'applying' || plan.create.length + plan.update.length === 0}
              onClick={() => void apply()}
            >
              {phase === 'applying'
                ? t('common.saving')
                : t('drive.applyPlan', { created: plan.create.length, updated: plan.update.length })}
            </Button>
            <Button variant="text" disabled={phase === 'applying'} onClick={() => setPhase('idle')}>
              {t('common.cancel')}
            </Button>
          </div>
        </>
      )}
      <ErrorText message={error} />
    </section>
  );
}

function SyncDetails({ plan }: { plan: SyncPlan }) {
  const { t } = useTranslation();
  const blocks: { key: string; title: string; rows: { name: string; path: string; link: string; note?: string }[] }[] = [
    {
      key: 'unmatched',
      title: t('drive.detailUnmatched', { count: plan.unmatched.length }),
      rows: plan.unmatched.map((u) => ({
        name: u.file.name,
        path: u.file.folderPath.join('/') || '/',
        link: u.file.webViewLink,
        note: t(`drive.reason.${u.reason}`),
      })),
    },
    {
      key: 'updated',
      title: t('drive.detailUpdated', { count: plan.update.length }),
      rows: plan.update.map((u) => ({
        name: u.entry.file.name,
        path: u.entry.drivePath,
        link: u.entry.file.webViewLink,
        note: u.changes.map((c) => t(`drive.change.${c}`)).join(', '),
      })),
    },
    {
      key: 'communityChanged',
      title: t('drive.detailCommunityChanged', { count: plan.communityChanged.length }),
      rows: plan.communityChanged.map((u) => ({ name: u.entry.file.name, path: u.entry.drivePath, link: u.entry.file.webViewLink })),
    },
    {
      key: 'linkedByUrl',
      title: t('drive.detailLinkedByUrl', { count: plan.linkedByUrl.length }),
      rows: plan.linkedByUrl.map((u) => ({ name: u.file.name, path: u.file.folderPath.join('/'), link: u.file.webViewLink })),
    },
    {
      key: 'missing',
      title: t('drive.detailMissing', { count: plan.missing.length }),
      rows: plan.missing.map((d) => ({ name: d.fileName, path: d.drivePath ?? '', link: d.fileUrl })),
    },
  ];
  return (
    <div className="stack" style={{ gap: 4 }}>
      {blocks
        .filter((b) => b.rows.length > 0)
        .map((b) => (
          <details key={b.key}>
            <summary className="small">{b.title}</summary>
            <ul className="list">
              {b.rows.slice(0, 300).map((r, i) => (
                <li key={i}>
                  <span className="grow">
                    <a href={r.link} target="_blank" rel="noopener noreferrer" className="ellipsis" style={{ display: 'block' }}>
                      {r.name}
                    </a>
                    <span className="muted xsmall">{r.path}</span>
                  </span>
                  {r.note && <span className="muted xsmall">{r.note}</span>}
                </li>
              ))}
            </ul>
          </details>
        ))}
      {plan.unmatched.length > 0 && <div className="muted xsmall">{t('drive.fixInDrive')}</div>}
    </div>
  );
}
