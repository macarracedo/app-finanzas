import { describe, expect, it } from 'vitest';
import type { Community, DriveFolderRule, FinancialDocument } from '../../types';
import type { ScannedFile } from './driveApi';
import { communityFolderList, directionForPick, driveIdFromUrl, matchFolder, mayContainMatches, parseFileName, planSync } from './catalog';

const community = (id: string, name: string): Community =>
  ({ id, name, description: '', active: true, isDefault: false }) as unknown as Community;
const communities = [community('ou', 'GDG Ourense'), community('vgo', 'GDG Vigo')];
const folders = communityFolderList({ communityFolders: { vgo: 'Vigo' } }, communities);

const flat: DriveFolderRule[] = [
  { path: 'Tesorería/Facturas Recibidas', direction: 'received', communityId: '' },
  { path: 'Tesorería/Facturas Emitidas', direction: 'issued', communityId: '' },
];

const file = (id: string, name: string, folderPath: string[]): ScannedFile => ({
  id,
  name,
  folderPath,
  mimeType: 'application/pdf',
  webViewLink: `https://drive.google.com/file/d/${id}/view`,
  modifiedTime: '2026-11-01T10:00:00Z',
});

describe('file names', () => {
  it('reads a leading YYYYMMDD date and the merchant/concept', () => {
    expect(parseFileName('20260825 Imprenta Rías - carteles DevFest.pdf')).toEqual({
      date: '2026-08-25',
      title: 'Imprenta Rías - carteles DevFest',
    });
    expect(parseFileName('2026-05-22_Catering.jpg')).toEqual({ date: '2026-05-22', title: 'Catering' });
  });

  it('ignores names without a valid date', () => {
    expect(parseFileName('Factura 123.pdf')).toEqual({ date: '', title: 'Factura 123' });
    expect(parseFileName('20261345 raro.pdf').date).toBe('');
    expect(parseFileName('202608251 no.pdf').date).toBe('');
  });

  it('finds Drive ids in hand-made links', () => {
    expect(driveIdFromUrl('https://drive.google.com/file/d/1AbCdEfGhIjK_lm-no/view?usp=sharing')).toBe('1AbCdEfGhIjK_lm-no');
    expect(driveIdFromUrl('https://drive.google.com/open?id=1AbCdEfGhIjKlmno')).toBe('1AbCdEfGhIjKlmno');
    expect(driveIdFromUrl('https://example.com/file/d/1AbCdEfGhIjKlmno')).toBeNull();
  });
});

describe('folder rules', () => {
  it('matches a fixed path, its subfolders, ignoring case and accents', () => {
    expect(matchFolder(flat, ['Tesorería', 'Facturas Recibidas'], folders, 'ou')).toEqual({
      ruleIndex: 0,
      direction: 'received',
      communityId: 'ou',
    });
    expect(matchFolder(flat, ['TESORERIA', 'facturas emitidas', '2026'], folders, 'ou')).toMatchObject({ direction: 'issued' });
    expect(matchFolder(flat, ['Tesorería'], folders, 'ou')).toBe('noRule');
    expect(matchFolder(flat, ['Actas'], folders, 'ou')).toBe('noRule');
  });

  it('takes the community from {community} and supports {year}', () => {
    const rules: DriveFolderRule[] = [{ path: '{year}/{community}/Recibidas', direction: 'received', communityId: '' }];
    expect(matchFolder(rules, ['2026', 'Vigo', 'Recibidas'], folders, '')).toMatchObject({ communityId: 'vgo' });
    expect(matchFolder(rules, ['2026', 'GDG Ourense', 'Recibidas'], folders, '')).toMatchObject({ communityId: 'ou' });
    expect(matchFolder(rules, ['26', 'Vigo', 'Recibidas'], folders, '')).toBe('noRule');
    expect(matchFolder(rules, ['2026', 'Lugo', 'Recibidas'], folders, '')).toBe('noRule');
  });

  it('needs a community when the folder does not say which one', () => {
    expect(matchFolder(flat, ['Tesorería', 'Facturas Recibidas'], folders, '')).toBe('noCommunity');
    const fixed = [{ ...flat[0], communityId: 'vgo' }];
    expect(matchFolder(fixed, ['Tesorería', 'Facturas Recibidas'], folders, '')).toMatchObject({ communityId: 'vgo' });
  });

  it('only enters folders that can hold catalog files', () => {
    expect(mayContainMatches(flat, ['Tesorería'], folders)).toBe(true);
    expect(mayContainMatches(flat, ['Tesorería', 'Facturas Recibidas', '2026'], folders)).toBe(true);
    expect(mayContainMatches(flat, ['Tesorería', 'Presupuestos'], folders)).toBe(false);
    expect(mayContainMatches(flat, ['Fotos'], folders)).toBe(false);
  });
});

describe('sync plan', () => {
  const doc = (over: Partial<FinancialDocument>): FinancialDocument =>
    ({
      id: 'x',
      direction: 'received',
      source: 'google_drive_link',
      fileName: '',
      fileUrl: 'https://drive.google.com/file/d/x/view',
      driveFileId: '',
      mimeType: 'application/pdf',
      uploadedBy: 'u',
      linkedMovementIds: [],
      scopeCommunityId: 'ou',
      scopeCampaignId: null,
      documentDate: '',
      drivePath: '',
      syncedAt: { seconds: 1 },
      ...over,
    }) as FinancialDocument;

  const config = { rules: flat, communityFolders: {}, defaultCommunityId: 'ou' };
  const recv = ['Tesorería', 'Facturas Recibidas'];

  it('creates new files, refreshes renamed ones and never duplicates', () => {
    const files = [
      file('new1', '20260825 Imprenta.pdf', recv),
      file('ren1', '20260901 Catering corregido.pdf', recv),
      file('same1', '20261001 Taxi.pdf', recv),
      file('hand1234567890', '20261012 Hotel.pdf', recv),
      file('out1', 'foto.jpg', ['Fotos']),
      file('new1', '20260825 Imprenta.pdf', [...recv, 'copia']),
    ];
    const existing = [
      doc({ id: 'gd-ren1', driveFileId: 'ren1', fileName: '20260901 Catering.pdf', documentDate: '2026-09-01', drivePath: 'Tesorería/Facturas Recibidas' }),
      doc({ id: 'gd-same1', driveFileId: 'same1', fileName: '20261001 Taxi.pdf', documentDate: '2026-10-01', drivePath: 'Tesorería/Facturas Recibidas' }),
      doc({ id: 'manual', source: 'external_url', fileUrl: 'https://drive.google.com/file/d/hand1234567890/view', syncedAt: null }),
      doc({ id: 'gd-gone1', driveFileId: 'gone1', fileName: 'borrada.pdf' }),
    ];
    const plan = planSync(files, existing, config, communities, true);
    expect(plan.create.map((e) => [e.docId, e.documentDate, e.drivePath, e.direction, e.communityId])).toEqual([
      ['gd-new1', '2026-08-25', 'Tesorería/Facturas Recibidas', 'received', 'ou'],
    ]);
    expect(plan.update.map((u) => [u.doc.id, u.changes])).toEqual([['gd-ren1', ['fileName']]]);
    expect(plan.unchanged).toBe(1);
    expect(plan.linkedByUrl.map((l) => l.doc.id)).toEqual(['manual']);
    expect(plan.unmatched.map((u) => [u.file.id, u.reason])).toEqual([['out1', 'noRule']]);
    expect(plan.missing.map((d) => d.id)).toEqual(['gd-gone1']);
  });

  it('does not report missing files when the scan was cut short', () => {
    const plan = planSync([], [doc({ id: 'gd-a', driveFileId: 'a' })], config, communities, false);
    expect(plan.missing).toEqual([]);
  });
});

describe('picked files', () => {
  it('takes the kind from the catalog folder, else the movement type', () => {
    const cfg = { rules: flat, communityFolders: {} };
    expect(directionForPick(cfg, communities, ['Tesorería', 'Facturas Emitidas'], 'received')).toBe('issued');
    expect(directionForPick(cfg, communities, ['Otra'], 'received')).toBe('received');
    expect(directionForPick(cfg, communities, null, 'issued')).toBe('issued');
    expect(directionForPick(null, communities, ['Tesorería', 'Facturas Emitidas'], 'received')).toBe('received');
  });
});
