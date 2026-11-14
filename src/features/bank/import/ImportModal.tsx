import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addDoc, serverTimestamp } from 'firebase/firestore';
import { col } from '../../../data';
import { useCollection } from '../../../lib/hooks';
import { useErrorMessage, useSession } from '../../../session';
import { formatDate } from '../../../lib/format';
import { Alert, Button, EmptyState, ErrorText, Field, Icon, M3Modal, Segmented, StatusChip } from '../../../ui';
import type { ImportTemplate } from '../../../types';
import { detectAdapter, type BankImportAdapter, type ParsedStatement } from './adapters';
import { decodeStatement, parseNorma43 } from './norma43';
import {
  BUILTIN_TEMPLATES,
  applyTemplate,
  detectDelimiter,
  headerOf,
  parseCsv,
  readXlsx,
  type Cell,
  type TemplateDraft,
} from './tabular';
import { existingIds, hashLines, importLines, type HashedLine } from '../service';

type Step = 'file' | 'mapping' | 'preview' | 'done';

export default function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return <ImportFlow onClose={onClose} />;
}

function ImportFlow({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { money, locale, perms } = useSession();
  const errorMessage = useErrorMessage();
  const saved = useCollection<ImportTemplate>(() => col.importTemplates(), []);
  const [step, setStep] = useState<Step>('file');
  const [adapter, setAdapter] = useState<BankImportAdapter | null>(null);
  const [fileName, setFileName] = useState('');
  const [text, setText] = useState('');
  const [xlsxRows, setXlsxRows] = useState<Cell[][] | null>(null);
  const [tpl, setTpl] = useState<TemplateDraft>(() => {
    const { id: _id, uncalibrated: _u, ...rest } = BUILTIN_TEMPLATES[0];
    void _id;
    void _u;
    return rest;
  });
  const [templateId, setTemplateId] = useState(BUILTIN_TEMPLATES[0].id);
  const [parsed, setParsed] = useState<ParsedStatement | null>(null);
  const [hashed, setHashed] = useState<HashedLine[]>([]);
  const [duplicates, setDuplicates] = useState<Set<string>>(new Set());
  const [imported, setImported] = useState(0);
  const [templateName, setTemplateName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const templates = useMemo(
    () => [
      ...BUILTIN_TEMPLATES.map((b) => ({ ...b, builtin: true })),
      ...saved.data.map((s) => ({ ...s, builtin: false, uncalibrated: false })),
    ],
    [saved.data],
  );

  const rows: Cell[][] = useMemo(() => {
    if (xlsxRows) return xlsxRows;
    if (!text) return [];
    return parseCsv(text, tpl.delimiter || detectDelimiter(text));
  }, [xlsxRows, text, tpl.delimiter]);
  const header = headerOf(rows, tpl.skipRows);

  async function pickFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      setFileName(file.name);
      if (/\.xlsx$/i.test(file.name)) {
        setAdapter(detectAdapter(file.name, ''));
        setXlsxRows(await readXlsx(file));
        setText('');
        setStep('mapping');
        return;
      }
      if (/\.xls$/i.test(file.name)) throw new Error(t('import.xlsUnsupported'));
      const decoded = decodeStatement(await file.arrayBuffer());
      const detected = detectAdapter(file.name, decoded.slice(0, 200));
      if (!detected) throw new Error(t('import.unknownFormat'));
      setAdapter(detected);
      setXlsxRows(null);
      setText(decoded);
      if (detected.id === 'norma43') await preview(parseNorma43(decoded, money.factor));
      else setStep('mapping');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function preview(result: ParsedStatement) {
    setBusy(true);
    setError(null);
    try {
      const lines = await hashLines(result.lines);
      setParsed(result);
      setHashed(lines);
      setDuplicates(await existingIds(lines.map((l) => l.id)));
      setStep('preview');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function runImport() {
    if (!adapter) return;
    setBusy(true);
    setError(null);
    try {
      const fresh = hashed.filter((l) => !duplicates.has(l.id));
      setImported(await importLines(fresh, adapter.id, perms.uid));
      setStep('done');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveTemplate() {
    if (!templateName.trim()) return;
    setBusy(true);
    try {
      const created = await addDoc(col.importTemplates(), { ...tpl, name: templateName.trim().slice(0, 60), createdAt: serverTimestamp() });
      setTemplateId(created.id);
      setTemplateName('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const chooseTemplate = (id: string) => {
    const found = templates.find((x) => x.id === id);
    if (!found) return;
    setTemplateId(id);
    setTpl({
      name: found.name,
      delimiter: found.delimiter,
      skipRows: found.skipRows,
      dateColumn: found.dateColumn,
      valueDateColumn: found.valueDateColumn,
      conceptColumn: found.conceptColumn,
      referenceColumn: found.referenceColumn,
      amountMode: found.amountMode,
      amountColumn: found.amountColumn,
      debitColumn: found.debitColumn,
      creditColumn: found.creditColumn,
      dateFormat: found.dateFormat,
      decimalSeparator: found.decimalSeparator,
    });
  };
  const current = templates.find((x) => x.id === templateId);
  const set = (patch: Partial<TemplateDraft>) => setTpl({ ...tpl, ...patch });

  const columnSelect = (value: string, onChange: (v: string) => void, optional = false) => (
    <select value={header.includes(value) ? value : ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{optional ? t('import.noColumn') : t('import.pickColumn')}</option>
      {header.map((h) => (
        <option key={h} value={h}>
          {h}
        </option>
      ))}
    </select>
  );

  const fresh = hashed.filter((l) => !duplicates.has(l.id));
  const footer =
    step === 'mapping' ? (
      <>
        <Button variant="text" onClick={() => setStep('file')}>
          {t('common.back')}
        </Button>
        <Button variant="filled" disabled={busy} onClick={() => void preview(applyTemplate(rows, tpl, money.factor))}>
          {t('import.preview')}
        </Button>
      </>
    ) : step === 'preview' ? (
      <>
        <Button variant="text" onClick={() => setStep(adapter?.id === 'norma43' ? 'file' : 'mapping')}>
          {t('common.back')}
        </Button>
        <Button variant="filled" icon="download_done" disabled={busy || fresh.length === 0} onClick={() => void runImport()}>
          {t('import.importCount', { count: fresh.length })}
        </Button>
      </>
    ) : step === 'done' ? (
      <Button variant="filled" onClick={onClose}>
        {t('common.close')}
      </Button>
    ) : undefined;

  return (
    <M3Modal open wide icon="upload_file" title={t('import.title')} onClose={onClose} footer={footer}>
      <div className="form">
        {step === 'file' && (
          <>
            <p className="muted" style={{ margin: 0 }}>
              {t('import.intro')}
            </p>
            <Field label={t('import.file')} hint={t('import.fileHint')}>
              <input type="file" accept=".n43,.aeb,.q43,.txt,.csv,.tsv,.xlsx,.xls" disabled={busy} onChange={(e) => void pickFile(e.target.files?.[0])} />
            </Field>
          </>
        )}

        {step === 'mapping' && (
          <>
            <div className="row">
              <Icon name="description" />
              <strong>{fileName}</strong>
              <StatusChip>{t(`bank.source.${adapter?.id ?? 'csv'}`)}</StatusChip>
            </div>
            <div className="form-grid">
              <Field label={t('import.template')}>
                <select value={templateId} onChange={(e) => chooseTemplate(e.target.value)}>
                  {templates.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                      {x.uncalibrated ? ` (${t('import.uncalibrated')})` : ''}
                    </option>
                  ))}
                </select>
              </Field>
              {!xlsxRows && (
                <Field label={t('import.delimiter')}>
                  <select value={tpl.delimiter} onChange={(e) => set({ delimiter: e.target.value })}>
                    <option value="">{t('import.auto')}</option>
                    <option value=";">;</option>
                    <option value=",">,</option>
                    <option value={'\t'}>{t('import.tab')}</option>
                  </select>
                </Field>
              )}
              <Field label={t('import.skipRows')}>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={tpl.skipRows}
                  onChange={(e) => set({ skipRows: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })}
                />
              </Field>
            </div>
            {current?.uncalibrated && <Alert tone="warning">{t('import.uncalibratedHint')}</Alert>}

            <div className="table-card">
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {header.map((h) => (
                        <th key={h}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(tpl.skipRows + 1, tpl.skipRows + 6).map((r, i) => (
                      <tr key={i}>
                        {header.map((_, j) => (
                          <td key={j} className="small ellipsis" style={{ maxWidth: 200 }}>
                            {r[j] instanceof Date ? (r[j] as Date).toLocaleDateString(locale) : String(r[j] ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="form-grid">
              <Field label={t('import.dateColumn')}>{columnSelect(tpl.dateColumn, (v) => set({ dateColumn: v }))}</Field>
              <Field label={t('import.valueDateColumn')}>{columnSelect(tpl.valueDateColumn, (v) => set({ valueDateColumn: v }), true)}</Field>
              <Field label={t('import.conceptColumn')}>{columnSelect(tpl.conceptColumn, (v) => set({ conceptColumn: v }))}</Field>
              <Field label={t('import.referenceColumn')}>{columnSelect(tpl.referenceColumn, (v) => set({ referenceColumn: v }), true)}</Field>
            </div>
            <Segmented
              value={tpl.amountMode}
              onChange={(v) => set({ amountMode: v })}
              options={[
                { value: 'single', label: t('import.amountSingle') },
                { value: 'split', label: t('import.amountSplit') },
              ]}
            />
            <div className="form-grid">
              {tpl.amountMode === 'single' ? (
                <Field label={t('import.amountColumn')}>{columnSelect(tpl.amountColumn, (v) => set({ amountColumn: v }))}</Field>
              ) : (
                <>
                  <Field label={t('import.debitColumn')}>{columnSelect(tpl.debitColumn, (v) => set({ debitColumn: v }), true)}</Field>
                  <Field label={t('import.creditColumn')}>{columnSelect(tpl.creditColumn, (v) => set({ creditColumn: v }), true)}</Field>
                </>
              )}
              <Field label={t('import.dateFormat')}>
                <select value={tpl.dateFormat} onChange={(e) => set({ dateFormat: e.target.value as TemplateDraft['dateFormat'] })}>
                  {(['DD/MM/YYYY', 'DD-MM-YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY'] as const).map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('import.decimalSeparator')}>
                <select value={tpl.decimalSeparator} onChange={(e) => set({ decimalSeparator: e.target.value as ',' | '.' })}>
                  <option value=",">1.234,56</option>
                  <option value=".">1,234.56</option>
                </select>
              </Field>
            </div>
            <div className="row">
              <input
                value={templateName}
                maxLength={60}
                placeholder={t('import.templateNamePlaceholder')}
                onChange={(e) => setTemplateName(e.target.value)}
                style={{ maxWidth: 320 }}
              />
              <Button icon="bookmark_add" disabled={busy || !templateName.trim()} onClick={() => void saveTemplate()}>
                {t('import.saveTemplate')}
              </Button>
            </div>
          </>
        )}

        {step === 'preview' && parsed && (
          <>
            {parsed.info?.account && (
              <p className="muted small" style={{ margin: 0 }}>
                {t('import.account', { account: `${parsed.info.bank} ${parsed.info.office} ${parsed.info.account}` })}
                {parsed.info.from && ` · ${formatDate(parsed.info.from, locale)} – ${formatDate(parsed.info.to, locale)}`}
              </p>
            )}
            <div className="row">
              <StatusChip tone="success" icon="add">
                {t('import.newLines', { count: fresh.length })}
              </StatusChip>
              <StatusChip tone="neutral" icon="content_copy">
                {t('import.duplicates', { count: hashed.length - fresh.length })}
              </StatusChip>
              {parsed.errors.length > 0 && (
                <StatusChip tone="error" icon="error">
                  {t('import.errorsCount', { count: parsed.errors.length })}
                </StatusChip>
              )}
            </div>
            {parsed.errors.length > 0 && (
              <Alert tone="warning">
                {parsed.errors
                  .slice(0, 5)
                  .map((e) => t('import.rowError', { row: e.row, message: t(e.message as 'import.errors.date') }))
                  .join(' · ')}
              </Alert>
            )}
            {hashed.length === 0 ? (
              <EmptyState title={t('import.nothing')} icon="search_off" />
            ) : (
              <div className="table-card">
                <div className="table-scroll" style={{ maxHeight: 360 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>{t('common.date')}</th>
                        <th>{t('bank.concept')}</th>
                        <th>{t('common.status')}</th>
                        <th className="num">{t('common.amount')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {hashed.slice(0, 200).map((l) => (
                        <tr key={l.id}>
                          <td>{formatDate(l.date, locale)}</td>
                          <td className="ellipsis" style={{ maxWidth: 320 }}>
                            {l.concept}
                          </td>
                          <td>
                            {duplicates.has(l.id) ? (
                              <StatusChip icon="content_copy">{t('import.duplicate')}</StatusChip>
                            ) : (
                              <StatusChip tone="success" icon="add">
                                {t('import.new')}
                              </StatusChip>
                            )}
                          </td>
                          <td className={`num ${l.amountCents > 0 ? 'pos' : 'neg'}`}>{money.formatSigned(l.amountCents)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        {step === 'done' && <Alert tone="success">{t('import.done', { count: imported })}</Alert>}
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}
