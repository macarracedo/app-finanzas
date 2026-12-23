export interface BankPortalOption {
  id: string;
  name: string;
  code: string;
  portalUrl: string;
}

export const BANK_PORTALS: BankPortalOption[] = [
  { id: 'abanca', name: 'ABANCA Empresas', code: '2080', portalUrl: 'https://be.abanca.com/' },
  { id: 'santander', name: 'Santander Empresas', code: '0049', portalUrl: 'https://empresas.bancosantander.es/' },
  { id: 'bbva', name: 'BBVA Empresas', code: '0182', portalUrl: 'https://www.bbva.es/empresas.html' },
  { id: 'caixabank', name: 'CaixaBank Empresas', code: '2100', portalUrl: 'https://www.caixabank.es/empresa/' },
  { id: 'sabadell', name: 'Banco Sabadell Empresas', code: '0081', portalUrl: 'https://www.bancsabadell.com/bsonline/' },
  { id: 'bankinter', name: 'Bankinter Empresas', code: '0128', portalUrl: 'https://empresas.bankinter.com/' },
  { id: 'kutxabank', name: 'Kutxabank Empresas', code: '2095', portalUrl: 'https://empresas.kutxabank.es/' },
  { id: 'unicaja', name: 'Unicaja Empresas', code: '2103', portalUrl: 'https://www.unicajabanco.es/es/empresas' },
  { id: 'ing', name: 'ING', code: '1465', portalUrl: 'https://www.ing.es/' },
  { id: 'openbank', name: 'Openbank', code: '0073', portalUrl: 'https://www.openbank.es/' },
  { id: 'evo', name: 'EVO Banco', code: '0239', portalUrl: 'https://www.evobanco.com/' },
  { id: 'laboralkutxa', name: 'Laboral Kutxa', code: '3035', portalUrl: 'https://www.laboralkutxa.com/' },
  { id: 'deutsche', name: 'Deutsche Bank', code: '0019', portalUrl: 'https://www.deutsche-bank.es/' },
];

export function cleanIban(iban: string): string {
  return iban.replace(/\s+/g, '').toUpperCase();
}

/**
 * Splits contact address/city fields into separate `address`, `city`, and `postalCode`.
 * Handles combined values such as `"15895 Milladoiro, Ames"` or `"Rúa X 7, 32004 Ourense"`.
 */
export function splitPostalAddress(
  rawAddress?: string,
  rawCity?: string,
): { address: string; city: string; postalCode: string } {
  let address = (rawAddress ?? '').trim();
  let city = (rawCity ?? '').trim();
  let postalCode = '';

  const cpRe = /\b(\d{5})\b/;
  const cityMatch = city.match(cpRe);
  if (cityMatch) {
    postalCode = cityMatch[1];
    city = city.replace(cpRe, '').replace(/^[\s,;-]+|[\s,;-]+$/g, '').replace(/\s{2,}/g, ' ');
  } else {
    const addrMatch = address.match(cpRe);
    if (addrMatch) {
      postalCode = addrMatch[1];
      if (!city) {
        const idx = address.indexOf(addrMatch[0]);
        const before = address.slice(0, idx).replace(/[\s,;-]+$/, '').trim();
        const after = address.slice(idx + addrMatch[0].length).replace(/^[\s,;-]+/, '').trim();
        address = before;
        city = after;
      } else {
        address = address.replace(cpRe, '').replace(/^[\s,;-]+|[\s,;-]+$/g, '').replace(/\s{2,}/g, ' ');
      }
    }
  }

  if (!city && address.includes(',')) {
    const parts = address.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      address = parts[0];
      city = parts.slice(1).join(', ');
    }
  }

  return { address, city, postalCode };
}

/** Detects a known Spanish bank portal from a Spanish `ES` IBAN (bank code at positions 4..8). */
export function detectBankFromIban(iban: string): BankPortalOption | null {
  const clean = cleanIban(iban);
  if (!clean.startsWith('ES') || clean.length < 8) return null;
  const code = clean.slice(4, 8);
  return BANK_PORTALS.find((b) => b.code === code) ?? null;
}

/** Finds a bank portal option by its id (`abanca`, `bbva`, etc.). */
export function getBankPortalById(id?: string): BankPortalOption | null {
  if (!id) return null;
  return BANK_PORTALS.find((b) => b.id === id) ?? null;
}

/** Resolves the portal URL from explicit config, selected bank id, or detected IBAN bank code. */
export function resolveBankPortalUrl(bankAppId?: string, bankPortalUrl?: string, iban?: string): string {
  const custom = (bankPortalUrl ?? '').trim();
  if (custom) return custom;
  const byId = getBankPortalById(bankAppId);
  if (byId) return byId.portalUrl;
  const byIban = iban ? detectBankFromIban(iban) : null;
  return byIban?.portalUrl ?? '';
}

/**
 * Builds an EPC069-12 / SEPA Credit Transfer QR payload.
 * Format: BCD / 002 / 1 (UTF-8) / SCT / BIC / Beneficiary / IBAN / EURx.xx / Purpose / Structured / Unstructured concept
 */
export function buildEpcQrPayload(params: {
  beneficiaryName: string;
  iban: string;
  amountCents: number;
  concept: string;
  bic?: string;
}): string {
  const name = params.beneficiaryName.trim().slice(0, 70) || 'Beneficiario';
  const iban = cleanIban(params.iban);
  const amount = params.amountCents > 0 ? `EUR${(params.amountCents / 100).toFixed(2)}` : '';
  const concept = params.concept.trim().slice(0, 140);
  const bic = (params.bic ?? '').trim().toUpperCase();
  return ['BCD', '002', '1', 'SCT', bic, name, iban, amount, '', '', concept, ''].join('\n');
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Builds a single-transfer ISO 20022 SEPA Credit Transfer XML file (`pain.001.001.03`)
 * compatible with ABANCA Empresas and standard Spanish corporate banking portals.
 */
export function buildSepaPain001Xml(params: {
  debtorName: string;
  debtorIban: string;
  creditorName: string;
  creditorIban: string;
  amountCents: number;
  concept: string;
  messageId: string;
  executionDate?: string;
}): string {
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const execDate = params.executionDate && /^\d{4}-\d{2}-\d{2}$/.test(params.executionDate)
    ? params.executionDate
    : new Date().toISOString().slice(0, 10);
  const amount = (Math.max(0, params.amountCents) / 100).toFixed(2);
  const msgId = params.messageId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 35) || `MSG-${Date.now()}`;
  const debtorName = escapeXml(params.debtorName.trim().slice(0, 70) || 'Organizacion');
  const debtorIban = escapeXml(cleanIban(params.debtorIban));
  const creditorName = escapeXml(params.creditorName.trim().slice(0, 70) || 'Beneficiario');
  const creditorIban = escapeXml(cleanIban(params.creditorIban));
  const concept = escapeXml(params.concept.trim().slice(0, 140) || 'Transferencia');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>${msgId}</MsgId>
      <CreDtTm>${nowIso}</CreDtTm>
      <NbOfTxs>1</NbOfTxs>
      <CtrlSum>${amount}</CtrlSum>
      <InitgPty>
        <Nm>${debtorName}</Nm>
      </InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>${msgId}-PMT</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <NbOfTxs>1</NbOfTxs>
      <CtrlSum>${amount}</CtrlSum>
      <PmtTpInf>
        <SvcLvl>
          <Cd>SEPA</Cd>
        </SvcLvl>
      </PmtTpInf>
      <ReqdExctnDt>${execDate}</ReqdExctnDt>
      <Dbtr>
        <Nm>${debtorName}</Nm>
      </Dbtr>
      <DbtrAcct>
        <Id>
          <IBAN>${debtorIban}</IBAN>
        </Id>
      </DbtrAcct>
      <ChrgBr>SLEV</ChrgBr>
      <CdtTrfTxInf>
        <PmtId>
          <EndToEndId>${msgId}-TX1</EndToEndId>
        </PmtId>
        <Amt>
          <InstdAmt Ccy="EUR">${amount}</InstdAmt>
        </Amt>
        <Cdtr>
          <Nm>${creditorName}</Nm>
        </Cdtr>
        <CdtrAcct>
          <Id>
            <IBAN>${creditorIban}</IBAN>
          </Id>
        </CdtrAcct>
        <RmtInf>
          <Ustrd>${concept}</Ustrd>
        </RmtInf>
      </CdtTrfTxInf>
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>`;
}
