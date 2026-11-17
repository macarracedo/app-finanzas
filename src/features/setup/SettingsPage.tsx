import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { ref, useCommunities } from '../../data';
import { SETTINGS_REF, useErrorMessage, useSession } from '../../session';
import { Alert, Button, ErrorText, M3Card } from '../../ui';
import { UPLOADS_ENABLED } from '../../firebase';
import type { SettingsDraft } from './presets';
import DriveCatalogSettings from '../drive/DriveCatalogSettings';
import { CategoryFields, IdentityFields, RulesFields, StructureFields, cleanDraft, isDraftValid } from './SettingsSections';

export default function SettingsPage() {
  const { t } = useTranslation();
  const { settings, user, perms } = useSession();
  const communities = useCommunities();
  const errorMessage = useErrorMessage();
  const [draft, setDraft] = useState<SettingsDraft | null>(() => {
    if (!settings) return null;
    const { createdAt: _c, updatedAt: _u, ...rest } = settings;
    void _c;
    void _u;
    return structuredClone(rest);
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (!draft || !user) return null;

  async function save() {
    if (!draft || !user) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const clean = cleanDraft(draft);
      await updateDoc(SETTINGS_REF(), { ...clean, updatedAt: serverTimestamp() });
      // Disabling the intermediate level needs the internal default community.
      if (!clean.hierarchyConfig.enableIntermediateLevel && !communities.data.some((c) => c.isDefault)) {
        await setDoc(ref.community('default'), {
          name: t('setup.defaultCommunityName'),
          description: '',
          active: true,
          isDefault: true,
          createdAt: serverTimestamp(),
          createdBy: perms.uid,
        });
      }
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('settings.title')}</h1>
          <div className="subtitle">{t('settings.subtitle')}</div>
        </div>
        {perms.canManageSettings && (
          <Button variant="filled" icon="save" disabled={busy || !isDraftValid(draft)} onClick={() => void save()}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        )}
      </div>
      <div className="stack" style={{ gap: 16 }}>
        {saved && <Alert tone="success">{t('settings.saved')}</Alert>}
        <ErrorText message={error} />
        {perms.canManageSettings && (
        <>
        <M3Card title={t('settings.identity')}>
          <IdentityFields draft={draft} onChange={setDraft} />
        </M3Card>
        <M3Card title={t('settings.structure')}>
          <StructureFields draft={draft} onChange={setDraft} />
        </M3Card>
        <M3Card title={`${t('settings.compliance')} · ${t('settings.storage')}`}>
          {!UPLOADS_ENABLED && (
            <div style={{ marginBottom: 16 }}>
              <Alert tone="info">{t('settings.uploadsDisabled')}</Alert>
            </div>
          )}
          <RulesFields draft={draft} onChange={setDraft} />
        </M3Card>
        <M3Card title={t('settings.categories')}>
          <CategoryFields draft={draft} onChange={setDraft} />
        </M3Card>
        </>
        )}
        {perms.canSyncDrive && <DriveCatalogSettings />}
      </div>
    </div>
  );
}
