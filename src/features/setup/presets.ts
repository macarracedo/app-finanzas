// Starting points for the First-Run Wizard. Values are seed data the superadmin
// can edit afterwards; they are grouped by language so new locales can add theirs.
import type { OrganizationSettings } from '../../types';

export type PresetId = 'gdg' | 'tech' | 'custom';
export type SettingsDraft = Omit<OrganizationSettings, 'createdAt' | 'updatedAt'>;

const DRIVE_DEFAULTS = {
  driveRootFolderId: '',
  driveInboxFolderId: '',
};

const es: Record<PresetId, SettingsDraft> = {
  gdg: {
    name: '',
    logoUrl: '',
    primaryColor: '#1A73E8',
    currency: 'EUR',
    locale: 'es-ES',
    hierarchyConfig: {
      enableIntermediateLevel: true,
      intermediateLabel: 'Comunidad',
      intermediateLabelPlural: 'Comunidades',
      campaignLabel: 'Campaña',
      campaignLabelPlural: 'Campañas',
    },
    complianceRules: { requireBankCertificate: true, requireExpenseApproval: true },
    storageConfig: {
      provider: 'firebase',
      ...DRIVE_DEFAULTS,
      driveIssuedTemplate: '{year}/{community}/Emitidas',
      driveReceivedTemplate: '{year}/{community}/Recibidas',
    },
    categories: {
      income: ['Patrocinio', 'Entradas', 'Cuotas de socios', 'Subvenciones', 'Donaciones', 'Otros ingresos'],
      expense: [
        'Catering',
        'Alquiler de espacio',
        'Material',
        'Merchandising',
        'Viajes y alojamiento',
        'Marketing',
        'Software y servicios',
        'Comisiones bancarias',
        'Otros gastos',
      ],
    },
  },
  tech: {
    name: '',
    logoUrl: '',
    primaryColor: '#1A73E8',
    currency: 'EUR',
    locale: 'es-ES',
    hierarchyConfig: {
      enableIntermediateLevel: true,
      intermediateLabel: 'Grupo',
      intermediateLabelPlural: 'Grupos',
      campaignLabel: 'Evento',
      campaignLabelPlural: 'Eventos',
    },
    complianceRules: { requireBankCertificate: false, requireExpenseApproval: true },
    storageConfig: {
      provider: 'firebase',
      ...DRIVE_DEFAULTS,
      driveIssuedTemplate: '{year}/{community}/Emitidas',
      driveReceivedTemplate: '{year}/{community}/Recibidas',
    },
    categories: {
      income: ['Patrocinio', 'Entradas', 'Donaciones', 'Otros ingresos'],
      expense: ['Catering', 'Espacio', 'Material', 'Ponentes', 'Comunicación', 'Comisiones bancarias', 'Otros gastos'],
    },
  },
  custom: {
    name: '',
    logoUrl: '',
    primaryColor: '#1A73E8',
    currency: 'EUR',
    locale: 'es-ES',
    hierarchyConfig: {
      enableIntermediateLevel: false,
      intermediateLabel: 'Área',
      intermediateLabelPlural: 'Áreas',
      campaignLabel: 'Proyecto',
      campaignLabelPlural: 'Proyectos',
    },
    complianceRules: { requireBankCertificate: false, requireExpenseApproval: false },
    storageConfig: {
      provider: 'firebase',
      ...DRIVE_DEFAULTS,
      driveIssuedTemplate: '{year}/Emitidas',
      driveReceivedTemplate: '{year}/Recibidas',
    },
    categories: {
      income: ['Cuotas', 'Donaciones', 'Subvenciones', 'Otros ingresos'],
      expense: ['Material', 'Servicios', 'Comisiones bancarias', 'Otros gastos'],
    },
  },
};

const BY_LANG: Record<string, Record<PresetId, SettingsDraft>> = { es };

export function getPreset(id: PresetId, lang: string): SettingsDraft {
  const set = BY_LANG[lang] ?? es;
  return structuredClone(set[id]);
}
