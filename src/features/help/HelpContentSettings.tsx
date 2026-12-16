import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { useDocument } from '../../lib/hooks';
import { MarkdownView } from '../../lib/markdown';
import { Alert, Button, ErrorText, Field, M3Card } from '../../ui';

export interface HelpContentDoc {
  manual: Record<string, string>;
  faq: Record<string, string>;
}

export function HelpContentSettings() {
  const { t } = useTranslation();
  const helpDoc = useDocument<HelpContentDoc>(() => doc(db, 'app_info', 'help_content'), []);
  const [previews, setPreviews] = useState<Record<string, boolean>>({});
  const [manual, setManual] = useState<Record<string, string>>({});
  const [faq, setFaq] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const manualKeys = [
    { id: 'topic-dashboard', title: t('help.manual.step1Title'), fallback: t('help.manual.step1Body') },
    { id: 'topic-communities', title: t('help.manual.step2Title'), fallback: t('help.manual.step2Body') },
    { id: 'topic-movements', title: t('help.manual.step3Title'), fallback: t('help.manual.step3Body') },
    { id: 'topic-bank', title: t('help.manual.step4Title'), fallback: t('help.manual.step4Body') },
    { id: 'topic-profile', title: t('help.manual.step5Title'), fallback: t('help.manual.step5Body') },
  ];

  const faqKeys = [
    { id: 'q1', title: t('help.faq.q1'), fallback: t('help.faq.a1') },
    { id: 'q2', title: t('help.faq.q2'), fallback: t('help.faq.a2') },
    { id: 'q3', title: t('help.faq.q3'), fallback: t('help.faq.a3') },
    { id: 'q4', title: t('help.faq.q4'), fallback: t('help.faq.a4') },
  ];

  useEffect(() => {
    if (helpDoc.data) {
      setManual(helpDoc.data.manual ?? {});
      setFaq(helpDoc.data.faq ?? {});
    }
  }, [helpDoc.data]);

  function attachImage(target: 'manual' | 'faq', id: string, currentVal: string) {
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
          if (target === 'manual') {
            setManual((prev) => ({ ...prev, [id]: next }));
          } else {
            setFaq((prev) => ({ ...prev, [id]: next }));
          }
          setSaved(false);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    };
    input.click();
  }

  async function save() {
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      await setDoc(doc(db, 'app_info', 'help_content'), { manual, faq });
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="section">
      <M3Card title={`${t('help.manualTitle')} & ${t('help.faqTitle')}`}>
        <div className="stack" style={{ gap: 16 }}>
          <h3 style={{ margin: 0 }}>{t('help.manualTitle')}</h3>
          {manualKeys.map((item) => {
            const val = manual[item.id] ?? item.fallback;
            const showPreview = Boolean(previews[item.id]);
            return (
              <div key={item.id} className="stack" style={{ gap: 6 }}>
                <div className="row between" style={{ alignItems: 'center' }}>
                  <span className="small" style={{ fontWeight: 500 }}>{item.title}</span>
                  <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                    <Button
                      type="button"
                      variant="text"
                      small
                      icon="image"
                      onClick={() => attachImage('manual', item.id, val)}
                    >
                      {t('communities.uploadImage')}
                    </Button>
                    <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={showPreview}
                        onChange={(e) => setPreviews((p) => ({ ...p, [item.id]: e.target.checked }))}
                      />
                      <span className="xsmall muted">Preview</span>
                    </label>
                  </div>
                </div>
                <div className={showPreview ? 'grid-2' : undefined} style={{ gap: 12, alignItems: 'stretch' }}>
                  <Field label="">
                    <textarea
                      rows={4}
                      style={{ height: '100%', minHeight: 96 }}
                      value={val}
                      onChange={(e) => {
                        setManual((prev) => ({ ...prev, [item.id]: e.target.value }));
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
                        minHeight: 96,
                      }}
                    >
                      <MarkdownView content={val} />
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          <h3 style={{ margin: '8px 0 0' }}>{t('help.faqTitle')}</h3>
          {faqKeys.map((item) => {
            const val = faq[item.id] ?? item.fallback;
            const showPreview = Boolean(previews[item.id]);
            return (
              <div key={item.id} className="stack" style={{ gap: 6 }}>
                <div className="row between" style={{ alignItems: 'center' }}>
                  <span className="small" style={{ fontWeight: 500 }}>{item.title}</span>
                  <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                    <Button
                      type="button"
                      variant="text"
                      small
                      icon="image"
                      onClick={() => attachImage('faq', item.id, val)}
                    >
                      {t('communities.uploadImage')}
                    </Button>
                    <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={showPreview}
                        onChange={(e) => setPreviews((p) => ({ ...p, [item.id]: e.target.checked }))}
                      />
                      <span className="xsmall muted">Preview</span>
                    </label>
                  </div>
                </div>
                <div className={showPreview ? 'grid-2' : undefined} style={{ gap: 12, alignItems: 'stretch' }}>
                  <Field label="">
                    <textarea
                      rows={3}
                      style={{ height: '100%', minHeight: 80 }}
                      value={val}
                      onChange={(e) => {
                        setFaq((prev) => ({ ...prev, [item.id]: e.target.value }));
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
                        minHeight: 80,
                      }}
                    >
                      <MarkdownView content={val} />
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          <ErrorText message={error} />
          {saved && <Alert tone="success">{t('settings.saved')}</Alert>}
          <div className="row end">
            <Button type="button" variant="filled" onClick={() => void save()} disabled={busy}>
              {busy ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </div>
      </M3Card>
    </section>
  );
}
