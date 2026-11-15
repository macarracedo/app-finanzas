import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addDoc, serverTimestamp } from 'firebase/firestore';
import { col } from '../../../data';
import { useCollection } from '../../../lib/hooks';
import { useErrorMessage, useSession } from '../../../session';
import { formatDate, formatIban } from '../../../lib/format';
import { Alert, Button, EmptyState, ErrorText, Field, Icon, M3Card, M3Modal, Segmented, StatusChip } from '../../../ui';
import type { BankImport, BankTransactionL1, ImportTemplate } from '../../../types';
import { detectAdapter, type BankImportAdapter, type ParsedStatement } from './adapters';
import { decodeStatement, parseNorma43 } from './norma43';
import { balanceUpTo } from './statement';
import {
  BUILTIN_TEMPLATES,
  applyTemplate,
  detectDelimiter,
  detectHeaderRow,
  headerOf,
  matchTemplate,
  parseCsv,
  readXlsx,
  resolveColumns,
  toDraft,
  type Cell,
  type TemplateDraft,
} from './tabular';
import { existingIds, hashLines, importLines, type HashedLine } from '../service';

type Step = 'file' | 'mapping' | 'preview' | 'done';
type Format = { id: string; name: string };

const GENERIC = BUILTIN_TEMPLATES.find((b) => !b.autoDetect) ?? BUILTIN_TEMPLATES[0];

export default function ImportModal({
  open,
  onClose,
  bankLines,
  imports,
}: {
  open: boolean;
  onClose: () => void;
  /** Level 1 lines already in the app, to compare balances with the bank. */
  bankLines: BankTransactionL1[];
  /** Statements imported before, to warn about a different account. */
  imports: BankImport[];
}) {
  if (!open) return null;
  return <ImportFlow onClose={onClose} bankLines={bankLines} imports={imports} />;
}

function ImportFlow({
  onClose,
  bankLines,
  imports,
}: {
  onClose: () => void;
  bankLines: BankTransactionL1[];
  imports: BankImport[];
}) {
  const { t } = useTranslation();
  const { money, locale, perms, settings } = useSession();
  const errorMessage = useErrorMessage();
  const saved = useCollection<ImportTemplate>(() => col.importTemplates(), []);
  const [step, setStep] = useState<Step>('file');
  const [adapter, setAdapter] = useState<BankImportAdapter | null>(null);
  const [format, setFormat] = useState<Format>({ id: 'template', name: '' });
  const [fileName, setFileName] = useState('');
  const [text, setText] = useState('');
  const [xlsxRows, setXlsxRows] = useState<Cell[][] | null>(null);
  const [tpl, setTpl] = useState<TemplateDraft>(() => toDraft(GENERIC));
  const [templateId, setTemplateId] = useState(GENERIC.id);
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
      ...saved.data.map((s) => ({ ...s, builtin: false, uncalibrated: false, autoDetect: true })),
    ],
    [saved.data],
  );

  const rows: Cell[][] = useMemo(() => {
    if (xlsxRows) return xlsxRows;
    if (!text) return [];
    return parseCsv(text, tpl.delimiter || detectDelimiter(text));
  }, [xlsxRows, text, tpl.delimiter]);
  const header = headerOf(rows, tpl.skipRows);

  /** Puts a template on screen, fitted to the file: header row found and column names as spelled in it. */
  function fitTemplate(source: TemplateDraft, fileRows: Cell[][]): TemplateDraft {
    const draft = toDraft(source);
    const headerRow = detectHeaderRow(fileRows, draft) ?? draft.skipRows;
    return resolveColumns({ ...draft, skipRows: headerRow }, headerOf(fileRows, headerRow));
  }

  async function startTabular(fileRows: Cell[][]) {
    const match = matchTemplate(fileRows, templates);
    const chosen = match ?? GENERIC;
    const fitted = fitTemplate(chosen, fileRows);
    setTemplateId(chosen.id);
    setTpl(fitted);
    if (match) {
      setFormat(match.builtin ? { id: match.id, name: match.name } : { id: 'template', name: match.name });
      await preview(applyTemplate(fileRows, fitted, money.factor));
    } else setStep('mapping');
  }

  async function pickFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      setFileName(file.name);
      if (/\.xlsx$/i.test(file.name)) {
        const fileRows = await readXlsx(file);
        setAdapter(detectAdapter(file.name, ''));
        setXlsxRows(fileRows);
        setText('');
        await startTabular(fileRows);
        return;
      }
      if (/\.xls$/i.test(file.name)) throw new Error(t('import.xlsUnsupported'));
      const decoded = decodeStatement(await file.arrayBuffer());
      const detected = detectAdapter(file.name, decoded.slice(0, 200));
      if (!detected) throw new Error(t('import.unknownFormat'));
      setAdapter(detected);
      setXlsxRows(null);
      setText(decoded);
      if (detected.id === 'norma43') {
        setFormat({ id: 'norma43', name: t('bank.source.norma43') });
        await preview(parseNorma43(decoded, money.factor));
      } else {
        await startTabular(parseCsv(decoded, detectDelimiter(decoded)));
      }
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
    if (!adapter || !parsed) return;
    setBusy(true);
    setError(null);
    try {
      const fresh = hashed.filter((l) => !duplicates.has(l.id));
      const info = parsed.info;
      setImported(
        await importLines(fresh, adapter.id, perms.uid, {
          format: format.id,
          formatName: (format.name || t(`bank.source.${adapter.id}`)).slice(0, 60),
          fileName,
          accountIban: info.iban,
          accountLabel: info.accountLabel.slice(0, 100),
          periodFrom: info.periodFrom,
          periodTo: info.periodTo,
          currency: info.currency.slice(0, 20),
          openingBalanceCents: info.openingBalanceCents,
          closingBalanceCents: info.closingBalanceCents,
          closingDate: info.closingDate,
          metadata: info.fields,
          linesInFile: parsed.lines.length,
          balanceBreaks: info.balanceBreakDates.length,
        }),
      );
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
      const name = templateName.trim().slice(0, 60);
      const created = await addDoc(col.importTemplates(), { ...tpl, name, createdAt: serverTimestamp() });
      setTemplateId(created.id);
      setFormat({ id: 'template', name });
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
    setTpl(fitTemplate(found, rows));
    setFormat(found.builtin ? { id: found.id, name: found.name } : { id: 'template', name: found.name });
  };
  const current = templates.find((x) => x.id === templateId);
  const set = (patch: Partial<TemplateDraft>) => setTpl({ ...tpl, ...patch });

  const columnSelect = (value: string | undefined, onChange: (v: string) => void, optional = false) => (
    <select value={value && header.includes(value) ? value : ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{optional ? t('import.noColumn') : t('import.pickColumn')}</option>
      {header.map((h) => (
        <option key={h} value={h}>
          {h}
        </option>
      ))}
    </select>
  );

  const fresh = hashed.filter((l) => !duplicates.has(l.id));
  const info = parsed?.info;
  const currencyMismatch = !!info?.currency && !!settings?.currency && info.currency !== settings.currency;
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
          {adapter?.id === 'norma43' ? t('common.back') : t('import.adjustColumns')}
        </Button>
        <Button
          variant="filled"
          icon="download_done"
          disabled={busy || fresh.length === 0 || currencyMismatch}
          onClick={() => void runImport()}
        >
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
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <StatusChip icon="description">{t('bank.source.norma43')}</StatusChip>
              {BUILTIN_TEMPLATES.filter((b) => b.autoDetect).map((b) => (
                <StatusChip key={b.id} icon="account_balance">
                  {b.name}
                </StatusChip>
              ))}
              <StatusChip icon="table_view">{t('import.anyCsv')}</StatusChip>
            </div>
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
              <Field label={t('import.skipRows')} hint={t('import.skipRowsHint')}>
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
            <div className="form-grid">
              <Field label={t('import.balanceColumn')} hint={t('import.balanceColumnHint')}>
                {columnSelect(tpl.balanceColumn, (v) => set({ balanceColumn: v }), true)}
              </Field>
              <Field label={t('import.operationTypeColumn')}>
                {columnSelect(tpl.operationTypeColumn, (v) => set({ operationTypeColumn: v }), true)}
              </Field>
              <Field label={t('import.currencyColumn')}>
                {columnSelect(tpl.currencyColumn, (v) => set({ currencyColumn: v }), true)}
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

        {step === 'preview' && parsed && info && (
          <>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Icon name="description" />
              <strong className="ellipsis" style={{ maxWidth: 360 }}>
                {fileName}
              </strong>
              <StatusChip tone="success" icon="verified">
                {t('import.detectedFormat', { format: format.name || t(`bank.source.${adapter?.id ?? 'csv'}`) })}
              </StatusChip>
            </div>

            <StatementSummary parsed={parsed} />
            <StatementChecks parsed={parsed} fresh={fresh} bankLines={bankLines} imports={imports} currencyMismatch={currencyMismatch} />

            <div className="row" style={{ flexWrap: 'wrap' }}>
              <StatusChip tone="success" icon="add">
                {t('import.newLines', { count: fresh.length })}
              </StatusChip>
              <StatusChip tone="neutral" icon="content_copy">
                {t('import.duplicates', { count: hashed.length - fresh.length })}
              </StatusChip>
              {parsed.skipped > 0 && (
                <StatusChip tone="neutral" icon="block">
                  {t('import.skipped', { count: parsed.skipped })}
                </StatusChip>
              )}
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
              <PreviewTable lines={hashed} duplicates={duplicates} />
            )}
          </>
        )}

        {step === 'done' && <Alert tone="success">{t('import.done', { count: imported })}</Alert>}
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}

/** What the bank says about the file: account, period, currency, balances and raw header data. */
function StatementSummary({ parsed }: { parsed: ParsedStatement }) {
  const { t } = useTranslation();
  const { money, locale } = useSession();
  const info = parsed.info;
  const items: [string, string][] = [];
  if (info.iban) items.push([t('import.info.account'), formatIban(info.iban)]);
  else if (info.accountLabel) items.push([t('import.info.account'), info.accountLabel]);
  if (info.holder) items.push([t('import.info.holder'), info.holder]);
  if (info.periodFrom)
    items.push([t('import.info.period'), `${formatDate(info.periodFrom, locale)} – ${formatDate(info.periodTo, locale)}`]);
  if (info.currency) items.push([t('import.info.currency'), info.currency]);
  if (info.openingBalanceCents !== null) items.push([t('import.info.opening'), money.format(info.openingBalanceCents)]);
  if (info.closingBalanceCents !== null)
    items.push([
      t('import.info.closing'),
      info.closingDate
        ? t('import.info.atDate', { amount: money.format(info.closingBalanceCents), date: formatDate(info.closingDate, locale) })
        : money.format(info.closingBalanceCents),
    ]);
  const raw = Object.entries(info.fields);
  if (items.length === 0 && raw.length === 0) return null;
  return (
    <M3Card compact title={t('import.info.title')}>
      <dl className="kv-grid">
        {items.map(([k, v]) => (
          <div key={k}>
            <dt className="muted xsmall">{k}</dt>
            <dd className="tabular">{v}</dd>
          </div>
        ))}
      </dl>
      {raw.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary className="muted small">{t('import.info.rawFields', { count: raw.length })}</summary>
          <dl className="kv-grid" style={{ marginTop: 8 }}>
            {raw.map(([k, v]) => (
              <div key={k}>
                <dt className="muted xsmall">{k}</dt>
                <dd className="small">{v}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </M3Card>
  );
}

/** Integrity checks: running balance, currency, account and what the app will hold after importing. */
function StatementChecks({
  parsed,
  fresh,
  bankLines,
  imports,
  currencyMismatch,
}: {
  parsed: ParsedStatement;
  fresh: HashedLine[];
  bankLines: BankTransactionL1[];
  imports: BankImport[];
  currencyMismatch: boolean;
}) {
  const { t } = useTranslation();
  const { money, locale, settings } = useSession();
  const info = parsed.info;
  const fmtDates = (dates: string[]) =>
    [...new Set(dates)]
      .slice(0, 4)
      .map((d) => formatDate(d, locale))
      .join(', ');

  const knownIbans = [...new Set(imports.map((i) => i.accountIban).filter(Boolean))];
  const otherAccount = !!info.iban && knownIbans.length > 0 && !knownIbans.includes(info.iban);

  const firstDate = parsed.lines.map((l) => l.date).sort()[0];
  const appBefore = firstDate ? balanceUpTo(bankLines, firstDate, false) : 0;
  const openingGap = info.openingBalanceCents !== null && firstDate ? info.openingBalanceCents - appBefore : 0;

  const after =
    info.closingDate !== ''
      ? balanceUpTo(bankLines, info.closingDate) + balanceUpTo(fresh, info.closingDate)
      : null;
  const closingMatches = info.closingBalanceCents !== null && after !== null && after === info.closingBalanceCents;

  return (
    <>
      {currencyMismatch && (
        <Alert tone="error">{t('import.checks.currency', { file: info.currency, org: settings?.currency ?? '' })}</Alert>
      )}
      {otherAccount && (
        <Alert tone="warning">
          {t('import.checks.otherAccount', { iban: formatIban(info.iban), known: knownIbans.map(formatIban).join(', ') })}
        </Alert>
      )}
      {info.balanceCheck === 'ok' && <Alert tone="success">{t('import.checks.chainOk')}</Alert>}
      {info.balanceCheck === 'breaks' && (
        <Alert tone="warning">
          {t('import.checks.chainBreaks', { count: info.balanceBreakDates.length, dates: fmtDates(info.balanceBreakDates) })}
        </Alert>
      )}
      {openingGap !== 0 && (
        <Alert tone="warning">
          {t('import.checks.openingGap', {
            date: formatDate(firstDate, locale),
            bank: money.format(info.openingBalanceCents ?? 0),
            app: money.format(appBefore),
          })}
        </Alert>
      )}
      {info.closingBalanceCents !== null &&
        after !== null &&
        (closingMatches ? (
          <Alert tone="success">
            {t('import.checks.closingOk', { amount: money.format(after), date: formatDate(info.closingDate, locale) })}
          </Alert>
        ) : (
          <Alert tone="warning">
            {t('import.checks.closingGap', {
              date: formatDate(info.closingDate, locale),
              bank: money.format(info.closingBalanceCents),
              app: money.format(after),
            })}
          </Alert>
        ))}
    </>
  );
}

function PreviewTable({ lines, duplicates }: { lines: HashedLine[]; duplicates: Set<string> }) {
  const { t } = useTranslation();
  const { money, locale } = useSession();
  const withBalance = lines.some((l) => typeof l.balanceCents === 'number');
  return (
    <div className="table-card">
      <div className="table-scroll" style={{ maxHeight: 360 }}>
        <table>
          <thead>
            <tr>
              <th>{t('common.date')}</th>
              <th>{t('bank.concept')}</th>
              <th>{t('common.status')}</th>
              <th className="num">{t('common.amount')}</th>
              {withBalance && <th className="num">{t('bank.bankBalance')}</th>}
            </tr>
          </thead>
          <tbody>
            {lines.slice(0, 300).map((l) => (
              <tr key={l.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{formatDate(l.date, locale)}</td>
                <td style={{ maxWidth: 320 }}>
                  <div className="ellipsis">{l.concept}</div>
                  {(l.operationType || l.reference) && (
                    <div className="muted xsmall ellipsis">{[l.operationType, l.reference].filter(Boolean).join(' · ')}</div>
                  )}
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
                {withBalance && (
                  <td className="num muted">{typeof l.balanceCents === 'number' ? money.format(l.balanceCents) : ''}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
