import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '../../firebase';
import { SETTINGS_REF, useErrorMessage, useSession } from '../../session';
import { Button, ErrorText, Field, Icon, M3Card, TagEditor } from '../../ui';
import { getPreset, type PresetId, type SettingsDraft } from './presets';
import { addMissingBuiltIns } from '../roles/service';
import { CategoryFields, IdentityFields, RulesFields, StructureFields, cleanDraft, isDraftValid } from './SettingsSections';

const STEPS = ['preset', 'organization', 'structure', 'rules', 'summary'] as const;

export default function SetupWizard() {
  const { t, i18n } = useTranslation();
  const { user, signOut } = useSession();
  const errorMessage = useErrorMessage();
  const [step, setStep] = useState(0);
  const [preset, setPreset] = useState<PresetId>('gdg');
  const [draft, setDraft] = useState<SettingsDraft>(() => getPreset('gdg', i18n.language));
  const [communities, setCommunities] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choosePreset = (p: PresetId) => {
    setPreset(p);
    const next = getPreset(p, i18n.language);
    setDraft({ ...next, name: draft.name, logoUrl: draft.logoUrl });
  };

  const canNext =
    step === 1 ? isDraftValid({ ...draft, hierarchyConfig: { ...draft.hierarchyConfig } }) : step === 4 ? isDraftValid(draft) : true;

  async function finish() {
    if (!user?.email) return;
    setBusy(true);
    setError(null);
    const clean = cleanDraft(draft);
    try {
      // 1) Organization + first superadmin, atomically. The rules only allow a
      //    superadmin profile in the same batch that creates the settings.
      const displayName = (user.displayName || user.email.split('@')[0]).slice(0, 100);
      const photoURL = (user.photoURL ?? '').slice(0, 500);
      const b1 = writeBatch(db);
      b1.set(SETTINGS_REF(), { ...clean, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      b1.set(doc(db, 'users', user.uid), {
        email: user.email,
        displayName,
        photoURL,
        globalRole: 'superadmin',
        communities: {},
        campaigns: {},
        createdAt: serverTimestamp(),
      });
      b1.set(doc(db, 'directory', user.uid), { displayName, photoURL, bankStatus: 'missing' });
      addMissingBuiltIns(b1, t, new Set());
      await b1.commit();

      // 2) Initial communities (needs the superadmin profile to exist already).
      const b2 = writeBatch(db);
      const base = { description: '', active: true, createdAt: serverTimestamp(), createdBy: user.uid };
      b2.set(doc(db, 'communities', 'default'), {
        ...base,
        name: t('setup.defaultCommunityName'),
        isDefault: true,
      });
      if (clean.hierarchyConfig.enableIntermediateLevel) {
        for (const name of communities) {
          b2.set(doc(collection(db, 'communities')), { ...base, name: name.slice(0, 80), isDefault: false });
        }
      }
      await b2.commit();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const presets: { id: PresetId; icon: string }[] = [
    { id: 'gdg', icon: 'groups' },
    { id: 'tech', icon: 'code' },
    { id: 'custom', icon: 'tune' },
  ];
  const h = draft.hierarchyConfig;

  return (
    <main className="center-page">
      <div className="wizard">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h1>{t('setup.title')}</h1>
          <Button variant="text" icon="logout" onClick={() => void signOut()}>
            {t('auth.signOut')}
          </Button>
        </div>
        <p className="muted">{t('setup.intro')}</p>
        <ol className="steps" aria-label={t('setup.title')}>
          {STEPS.map((s, i) => (
            <li key={s} className={`step${i < step ? ' done' : ''}${i === step ? ' current' : ''}`}>
              <span className="dot">{i < step ? <Icon name="check" /> : i + 1}</span>
              {t(`setup.steps.${s}`)}
            </li>
          ))}
        </ol>

        <M3Card>
          {step === 0 && (
            <div className="stack">
              <div>
                <h2>{t('setup.presetTitle')}</h2>
                <p className="muted small">{t('setup.presetText')}</p>
              </div>
              <div className="grid-2">
                {presets.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`preset${preset === p.id ? ' selected' : ''}`}
                    onClick={() => choosePreset(p.id)}
                    aria-pressed={preset === p.id}
                  >
                    <Icon name={p.icon} />
                    <strong className="ui">{t(`setup.presets.${p.id}.title`)}</strong>
                    <span className="muted small">{t(`setup.presets.${p.id}.text`)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {step === 1 && <IdentityFields draft={draft} onChange={setDraft} />}
          {step === 2 && (
            <div className="stack">
              <StructureFields draft={draft} onChange={setDraft} />
              {h.enableIntermediateLevel && (
                <Field
                  label={t('setup.firstCommunities', { communities: h.intermediateLabelPlural.toLocaleLowerCase() })}
                  hint={t('setup.firstCommunitiesHint')}
                >
                  <TagEditor
                    values={communities}
                    onChange={(v) => setCommunities(v.slice(0, 20))}
                    placeholder={t('setup.firstCommunitiesPlaceholder')}
                    removeLabel={t('common.remove')}
                  />
                </Field>
              )}
            </div>
          )}
          {step === 3 && (
            <div className="stack">
              <RulesFields draft={draft} onChange={setDraft} />
              <CategoryFields draft={draft} onChange={setDraft} />
            </div>
          )}
          {step === 4 && (
            <div className="stack">
              <h2>{t('setup.summaryTitle')}</h2>
              <p className="muted">{t('setup.summaryText')}</p>
              <dl className="kv">
                <dt>{t('setup.orgName')}</dt>
                <dd>{draft.name}</dd>
                <dt>{t('setup.currency')}</dt>
                <dd>
                  {draft.currency} · {draft.locale}
                </dd>
                <dt>{t('setup.steps.structure')}</dt>
                <dd>
                  {h.enableIntermediateLevel
                    ? `${draft.name || '—'} → ${h.intermediateLabelPlural} → ${h.campaignLabelPlural}`
                    : `${draft.name || '—'} → ${h.campaignLabelPlural}`}
                </dd>
                {h.enableIntermediateLevel && communities.length > 0 && (
                  <>
                    <dt>{h.intermediateLabelPlural}</dt>
                    <dd>{communities.join(', ')}</dd>
                  </>
                )}
                <dt>{t('setup.requireExpenseApproval')}</dt>
                <dd>{draft.complianceRules.requireExpenseApproval ? t('setup.yes') : t('setup.no')}</dd>
                <dt>{t('setup.requireBankCertificate')}</dt>
                <dd>{draft.complianceRules.requireBankCertificate ? t('setup.yes') : t('setup.no')}</dd>
                <dt>{t('setup.storageProvider')}</dt>
                <dd>{draft.storageConfig.provider === 'firebase' ? t('setup.storageFirebase') : t('setup.storageDrive')}</dd>
              </dl>
              <ErrorText message={error} />
            </div>
          )}
        </M3Card>

        <div className="row" style={{ justifyContent: 'space-between', marginTop: 16 }}>
          <Button variant="text" icon="arrow_back" disabled={step === 0 || busy} onClick={() => setStep(step - 1)}>
            {t('common.back')}
          </Button>
          {step < STEPS.length - 1 ? (
            <Button variant="filled" disabled={!canNext} onClick={() => setStep(step + 1)}>
              {t('common.next')}
            </Button>
          ) : (
            <Button variant="filled" icon="rocket_launch" disabled={busy || !canNext} onClick={() => void finish()}>
              {busy ? t('setup.creating') : t('setup.finish')}
            </Button>
          )}
        </div>
      </div>
    </main>
  );
}
