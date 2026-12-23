import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { useDocument } from '../../lib/hooks';
import { MarkdownView } from '../../lib/markdown';
import { useSession } from '../../session';
import { Alert, Button, ErrorText, Field, IconButton, M3Card } from '../../ui';

export interface HelpCustomItem {
  id: string;
  title: string;
  body: string;
}

export interface HelpContentDoc {
  manual: Record<string, string>;
  faq: Record<string, string>;
  customManual?: HelpCustomItem[];
  customFaq?: HelpCustomItem[];
  manualOrder?: string[];
  faqOrder?: string[];
  deletedIds?: string[];
}

export function HelpContentSettings() {
  const { t } = useTranslation();
  const { perms } = useSession();
  const canEdit = perms.isAdmin;
  const canDelete = perms.isSuper;
  const isResponsible =
    !perms.isAdmin &&
    (perms.canAnywhere('movements.review') ||
      perms.canAnywhere('campaigns.edit') ||
      perms.canAnywhere('payers.manage'));
  const canAdd = perms.isAdmin || isResponsible;

  const helpDoc = useDocument<HelpContentDoc>(() => doc(db, 'app_info', 'help_content'), []);
  const [previews, setPreviews] = useState<Record<string, boolean>>({});
  const [manual, setManual] = useState<Record<string, string>>({});
  const [faq, setFaq] = useState<Record<string, string>>({});
  const [customManual, setCustomManual] = useState<HelpCustomItem[]>([]);
  const [customFaq, setCustomFaq] = useState<HelpCustomItem[]>([]);
  const [manualOrder, setManualOrder] = useState<string[]>([]);
  const [faqOrder, setFaqOrder] = useState<string[]>([]);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [newManualTitle, setNewManualTitle] = useState('');
  const [newManualBody, setNewManualBody] = useState('');
  const [newManualPreview, setNewManualPreview] = useState(true);
  const [newFaqTitle, setNewFaqTitle] = useState('');
  const [newFaqBody, setNewFaqBody] = useState('');
  const [newFaqPreview, setNewFaqPreview] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const manualKeys = [
    { id: 'topic-dashboard', title: t('help.manual.step1Title'), fallback: t('help.manual.step1Body') },
    { id: 'topic-communities', title: t('help.manual.step2Title'), fallback: t('help.manual.step2Body') },
    { id: 'topic-movements', title: t('help.manual.step3Title'), fallback: t('help.manual.step3Body') },
    { id: 'topic-bank', title: t('help.manual.step4Title'), fallback: t('help.manual.step4Body') },
    { id: 'topic-profile', title: t('help.manual.step5Title'), fallback: t('help.manual.step5Body') },
  ].filter((item) => !deletedIds.includes(item.id));

  const faqKeys = [
    { id: 'q1', title: t('help.faq.q1'), fallback: t('help.faq.a1') },
    { id: 'q2', title: t('help.faq.q2'), fallback: t('help.faq.a2') },
    { id: 'q3', title: t('help.faq.q3'), fallback: t('help.faq.a3') },
    { id: 'q4', title: t('help.faq.q4'), fallback: t('help.faq.a4') },
  ].filter((item) => !deletedIds.includes(item.id));

  useEffect(() => {
    if (helpDoc.data) {
      setManual(helpDoc.data.manual ?? {});
      setFaq(helpDoc.data.faq ?? {});
      setCustomManual(Array.isArray(helpDoc.data.customManual) ? helpDoc.data.customManual : []);
      setCustomFaq(Array.isArray(helpDoc.data.customFaq) ? helpDoc.data.customFaq : []);
      setManualOrder(Array.isArray(helpDoc.data.manualOrder) ? helpDoc.data.manualOrder : []);
      setFaqOrder(Array.isArray(helpDoc.data.faqOrder) ? helpDoc.data.faqOrder : []);
      setDeletedIds(Array.isArray(helpDoc.data.deletedIds) ? helpDoc.data.deletedIds : []);
    }
  }, [helpDoc.data]);

  function orderedIdsFor(kind: 'manual' | 'faq'): string[] {
    const builtIn = (kind === 'manual' ? manualKeys : faqKeys).map((x) => x.id);
    const custom = (kind === 'manual' ? customManual : customFaq).map((x) => x.id);
    const all = [...builtIn, ...custom];
    const currentOrder = kind === 'manual' ? manualOrder : faqOrder;
    const validOrder = currentOrder.filter((id) => all.includes(id));
    const missing = all.filter((id) => !validOrder.includes(id));
    return [...validOrder, ...missing];
  }

  function moveEntry(kind: 'manual' | 'faq', id: string, delta: -1 | 1) {
    if (!canEdit) return;
    const list = orderedIdsFor(kind);
    const idx = list.indexOf(id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const next = [...list];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    if (kind === 'manual') setManualOrder(next);
    else setFaqOrder(next);
    setSaved(false);
  }

  function attachImage(
    target: 'manual' | 'faq' | 'customManual' | 'customFaq' | 'newManual' | 'newFaq',
    id: string,
    currentVal: string,
  ) {
    const allowed = target === 'newManual' || target === 'newFaq' ? canAdd : canEdit;
    if (!allowed) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== 'string') return;
        const img = new Image();
        img.onload = () => {
          const maxDim = 600;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/png');
          const next = `${currentVal}\n![${file.name}](${dataUrl})`.trim();
          if (target === 'manual') setManual((prev) => ({ ...prev, [id]: next }));
          else if (target === 'faq') setFaq((prev) => ({ ...prev, [id]: next }));
          else if (target === 'newManual') setNewManualBody(next);
          else if (target === 'newFaq') setNewFaqBody(next);
          else if (target === 'customManual') {
            setCustomManual((prev) => prev.map((x) => (x.id === id ? { ...x, body: next } : x)));
          } else {
            setCustomFaq((prev) => prev.map((x) => (x.id === id ? { ...x, body: next } : x)));
          }
          setSaved(false);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    };
    input.click();
  }

  async function savePayload(next: HelpContentDoc) {
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      await setDoc(doc(db, 'app_info', 'help_content'), next);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!canEdit) return;
    await savePayload({
      manual,
      faq,
      customManual,
      customFaq,
      manualOrder: orderedIdsFor('manual'),
      faqOrder: orderedIdsFor('faq'),
      deletedIds,
    });
  }

  async function addCustomEntry(kind: 'manual' | 'faq') {
    if (!canAdd) return;
    const title = (kind === 'manual' ? newManualTitle : newFaqTitle).trim();
    const body = (kind === 'manual' ? newManualBody : newFaqBody).trim();
    if (!title || !body) return;
    const item: HelpCustomItem = { id: `${kind}-${Date.now()}`, title, body };
    const nextManual = kind === 'manual' ? [...customManual, item] : customManual;
    const nextFaq = kind === 'faq' ? [...customFaq, item] : customFaq;
    const nextManualOrder = kind === 'manual' ? [...orderedIdsFor('manual'), item.id] : orderedIdsFor('manual');
    const nextFaqOrder = kind === 'faq' ? [...orderedIdsFor('faq'), item.id] : orderedIdsFor('faq');
    if (kind === 'manual') {
      setCustomManual(nextManual);
      setManualOrder(nextManualOrder);
      setNewManualTitle('');
      setNewManualBody('');
    } else {
      setCustomFaq(nextFaq);
      setFaqOrder(nextFaqOrder);
      setNewFaqTitle('');
      setNewFaqBody('');
    }
    await savePayload({
      manual,
      faq,
      customManual: nextManual,
      customFaq: nextFaq,
      manualOrder: nextManualOrder,
      faqOrder: nextFaqOrder,
      deletedIds,
    });
  }

  async function deleteBuiltIn(kind: 'manual' | 'faq', id: string) {
    if (!canDelete) return;
    if (!window.confirm(t('help.deleteEntryConfirm'))) return;
    const nextDeleted = deletedIds.includes(id) ? deletedIds : [...deletedIds, id];
    const nextManualOrder = kind === 'manual' ? orderedIdsFor('manual').filter((x) => x !== id) : orderedIdsFor('manual');
    const nextFaqOrder = kind === 'faq' ? orderedIdsFor('faq').filter((x) => x !== id) : orderedIdsFor('faq');
    setDeletedIds(nextDeleted);
    setManualOrder(nextManualOrder);
    setFaqOrder(nextFaqOrder);
    await savePayload({
      manual,
      faq,
      customManual,
      customFaq,
      manualOrder: nextManualOrder,
      faqOrder: nextFaqOrder,
      deletedIds: nextDeleted,
    });
  }

  async function deleteCustom(kind: 'manual' | 'faq', id: string) {
    if (!canDelete) return;
    if (!window.confirm(t('help.deleteEntryConfirm'))) return;
    const nextManual = kind === 'manual' ? customManual.filter((x) => x.id !== id) : customManual;
    const nextFaq = kind === 'faq' ? customFaq.filter((x) => x.id !== id) : customFaq;
    const nextManualOrder = kind === 'manual' ? orderedIdsFor('manual').filter((x) => x !== id) : orderedIdsFor('manual');
    const nextFaqOrder = kind === 'faq' ? orderedIdsFor('faq').filter((x) => x !== id) : orderedIdsFor('faq');
    setCustomManual(nextManual);
    setCustomFaq(nextFaq);
    setManualOrder(nextManualOrder);
    setFaqOrder(nextFaqOrder);
    await savePayload({
      manual,
      faq,
      customManual: nextManual,
      customFaq: nextFaq,
      manualOrder: nextManualOrder,
      faqOrder: nextFaqOrder,
      deletedIds,
    });
  }

  function renderSection(kind: 'manual' | 'faq') {
    const builtInMap = new Map((kind === 'manual' ? manualKeys : faqKeys).map((x) => [x.id, x]));
    const customMap = new Map((kind === 'manual' ? customManual : customFaq).map((x) => [x.id, x]));
    const order = orderedIdsFor(kind);
    const bodyMap = kind === 'manual' ? manual : faq;
    const rows = kind === 'manual' ? 4 : 3;
    const minHeight = kind === 'manual' ? 96 : 80;

    return order.map((id, idx) => {
      const builtIn = builtInMap.get(id);
      const custom = customMap.get(id);
      if (!builtIn && !custom) return null;
      const isCustom = Boolean(custom);
      const title = builtIn ? builtIn.title : custom!.title;
      const val = builtIn ? (bodyMap[id] ?? builtIn.fallback) : custom!.body;
      const showPreview = Boolean(previews[id]);
      const imgTarget = isCustom ? (kind === 'manual' ? 'customManual' : 'customFaq') : kind;

      return (
        <div key={id} className="stack" style={{ gap: 6 }}>
          <div className="row between" style={{ alignItems: 'center', gap: 8 }}>
            {isCustom && canEdit ? (
              <input
                value={title}
                style={{ flex: 1, minWidth: 0 }}
                onChange={(e) => {
                  const v = e.target.value;
                  if (kind === 'manual') {
                    setCustomManual((prev) => prev.map((x) => (x.id === id ? { ...x, title: v } : x)));
                  } else {
                    setCustomFaq((prev) => prev.map((x) => (x.id === id ? { ...x, title: v } : x)));
                  }
                  setSaved(false);
                }}
              />
            ) : (
              <span className="small" style={{ fontWeight: 500 }}>{title}</span>
            )}
            <div className="row" style={{ gap: 4, alignItems: 'center', flexShrink: 0 }}>
              {canEdit && (
                <>
                  <IconButton
                    icon="arrow_upward"
                    label={t('billingSettings.moveUp')}
                    disabled={idx === 0}
                    onClick={() => moveEntry(kind, id, -1)}
                  />
                  <IconButton
                    icon="arrow_downward"
                    label={t('billingSettings.moveDown')}
                    disabled={idx === order.length - 1}
                    onClick={() => moveEntry(kind, id, 1)}
                  />
                  <Button
                    type="button"
                    variant="text"
                    small
                    icon="image"
                    onClick={() => attachImage(imgTarget, id, val)}
                  >
                    {t('communities.uploadImage')}
                  </Button>
                </>
              )}
              <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={showPreview}
                  onChange={(e) => setPreviews((p) => ({ ...p, [id]: e.target.checked }))}
                />
                <span className="xsmall muted">Preview</span>
              </label>
              {canDelete && (
                <IconButton
                  icon="delete"
                  label={t('common.delete')}
                  disabled={busy}
                  onClick={() => void (isCustom ? deleteCustom(kind, id) : deleteBuiltIn(kind, id))}
                />
              )}
            </div>
          </div>
          <div className={showPreview ? 'grid-2' : undefined} style={{ gap: 12, alignItems: 'stretch' }}>
            <Field label="">
              <textarea
                rows={rows}
                disabled={!canEdit}
                style={{ height: '100%', minHeight }}
                value={val}
                onChange={(e) => {
                  const v = e.target.value;
                  if (isCustom) {
                    if (kind === 'manual') {
                      setCustomManual((prev) => prev.map((x) => (x.id === id ? { ...x, body: v } : x)));
                    } else {
                      setCustomFaq((prev) => prev.map((x) => (x.id === id ? { ...x, body: v } : x)));
                    }
                  } else if (kind === 'manual') {
                    setManual((prev) => ({ ...prev, [id]: v }));
                  } else {
                    setFaq((prev) => ({ ...prev, [id]: v }));
                  }
                  setSaved(false);
                }}
              />
            </Field>
            {showPreview && (
              <div
                style={{
                  padding: 12,
                  borderRadius: 8,
                  background: 'var(--surface-2)',
                  border: '1px solid var(--outline)',
                  height: '100%',
                  minHeight,
                }}
              >
                <MarkdownView content={val} />
              </div>
            )}
          </div>
        </div>
      );
    });
  }

  const allEntryIds = [
    ...orderedIdsFor('manual'),
    ...orderedIdsFor('faq'),
  ];
  const allPreviewsEnabled =
    allEntryIds.every((id) => Boolean(previews[id])) && newManualPreview && newFaqPreview;

  function toggleAllPreviews(enabled: boolean) {
    const next: Record<string, boolean> = {};
    for (const id of allEntryIds) next[id] = enabled;
    setPreviews(next);
    setNewManualPreview(enabled);
    setNewFaqPreview(enabled);
  }

  return (
    <section className="section">
      <M3Card
        title={`${t('help.manualTitle')} & ${t('help.faqTitle')}`}
        actions={
          <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={allPreviewsEnabled}
              onChange={(e) => toggleAllPreviews(e.target.checked)}
            />
            <span className="small muted">{t('help.previewAll')}</span>
          </label>
        }
      >
        <div className="stack" style={{ gap: 16 }}>
          {!canEdit && canAdd && <Alert tone="info">{t('help.addOnlyNotice')}</Alert>}

          <h3 style={{ margin: 0 }}>{t('help.manualTitle')}</h3>
          {renderSection('manual')}
          {canAdd && (
            <M3Card compact title={t('help.addManualEntry')}>
              <div className="stack" style={{ gap: 8 }}>
                <Field label={t('common.name')}>
                  <input
                    value={newManualTitle}
                    placeholder={t('help.entryTitlePlaceholder')}
                    onChange={(e) => setNewManualTitle(e.target.value)}
                  />
                </Field>
                <div className="row between" style={{ alignItems: 'center' }}>
                  <span className="small muted">{t('common.description')}</span>
                  <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={newManualPreview}
                      onChange={(e) => setNewManualPreview(e.target.checked)}
                    />
                    <span className="xsmall muted">Preview</span>
                  </label>
                </div>
                <div className={newManualPreview ? 'grid-2' : undefined} style={{ gap: 12, alignItems: 'stretch' }}>
                  <Field label="">
                    <textarea
                      rows={3}
                      style={{ height: '100%', minHeight: 80 }}
                      value={newManualBody}
                      placeholder={t('help.entryBodyPlaceholder')}
                      onChange={(e) => setNewManualBody(e.target.value)}
                    />
                  </Field>
                  {newManualPreview && (
                    <div
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        background: 'var(--surface-2)',
                        border: '1px solid var(--outline)',
                        height: '100%',
                        minHeight: 80,
                      }}
                    >
                      <MarkdownView content={newManualBody} />
                    </div>
                  )}
                </div>
                <div className="row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <Button
                    type="button"
                    variant="text"
                    small
                    icon="image"
                    disabled={busy}
                    onClick={() => attachImage('newManual', 'new', newManualBody)}
                  >
                    {t('communities.uploadImage')}
                  </Button>
                  <Button
                    type="button"
                    variant="tonal"
                    icon="add"
                    disabled={busy || !newManualTitle.trim() || !newManualBody.trim()}
                    onClick={() => void addCustomEntry('manual')}
                  >
                    {t('common.add')}
                  </Button>
                </div>
              </div>
            </M3Card>
          )}

          <h3 style={{ margin: '8px 0 0' }}>{t('help.faqTitle')}</h3>
          {renderSection('faq')}
          {canAdd && (
            <M3Card compact title={t('help.addFaqEntry')}>
              <div className="stack" style={{ gap: 8 }}>
                <Field label={t('common.name')}>
                  <input
                    value={newFaqTitle}
                    placeholder={t('help.faqTitlePlaceholder')}
                    onChange={(e) => setNewFaqTitle(e.target.value)}
                  />
                </Field>
                <div className="row between" style={{ alignItems: 'center' }}>
                  <span className="small muted">{t('common.description')}</span>
                  <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={newFaqPreview}
                      onChange={(e) => setNewFaqPreview(e.target.checked)}
                    />
                    <span className="xsmall muted">Preview</span>
                  </label>
                </div>
                <div className={newFaqPreview ? 'grid-2' : undefined} style={{ gap: 12, alignItems: 'stretch' }}>
                  <Field label="">
                    <textarea
                      rows={3}
                      style={{ height: '100%', minHeight: 80 }}
                      value={newFaqBody}
                      placeholder={t('help.entryBodyPlaceholder')}
                      onChange={(e) => setNewFaqBody(e.target.value)}
                    />
                  </Field>
                  {newFaqPreview && (
                    <div
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        background: 'var(--surface-2)',
                        border: '1px solid var(--outline)',
                        height: '100%',
                        minHeight: 80,
                      }}
                    >
                      <MarkdownView content={newFaqBody} />
                    </div>
                  )}
                </div>
                <div className="row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <Button
                    type="button"
                    variant="text"
                    small
                    icon="image"
                    disabled={busy}
                    onClick={() => attachImage('newFaq', 'new', newFaqBody)}
                  >
                    {t('communities.uploadImage')}
                  </Button>
                  <Button
                    type="button"
                    variant="tonal"
                    icon="add"
                    disabled={busy || !newFaqTitle.trim() || !newFaqBody.trim()}
                    onClick={() => void addCustomEntry('faq')}
                  >
                    {t('common.add')}
                  </Button>
                </div>
              </div>
            </M3Card>
          )}

          <ErrorText message={error} />
          {saved && <Alert tone="success">{t('settings.saved')}</Alert>}
          {canEdit && (
            <div className="row end">
              <Button type="button" variant="filled" onClick={() => void save()} disabled={busy}>
                {busy ? t('common.saving') : t('common.save')}
              </Button>
            </div>
          )}
        </div>
      </M3Card>
    </section>
  );
}
