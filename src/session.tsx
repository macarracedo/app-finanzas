import { createContext, useContext, useEffect, useMemo, useState, type Context, type ReactNode } from 'react';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, onSnapshot, serverTimestamp, writeBatch } from 'firebase/firestore';
import { useTranslation } from 'react-i18next';
import i18n from './i18n';
import { auth, db } from './firebase';
import { makeMoney, type Money } from './lib/format';
import { BUILT_IN_ROLES, type Grants } from './lib/permissionCatalog';
import { makePerms, type Perms } from './lib/permissions';
import type { GlobalRole, OrganizationSettings, UserDoc } from './types';
import { DriveError } from './features/drive/errors';

export type SessionStatus = 'loading' | 'signed_out' | 'needs_setup' | 'ready' | 'error';

export interface Labels {
  community: string;
  communities: string;
  campaign: string;
  campaigns: string;
  /** Lower-case variants for use inside sentences. */
  communityLower: string;
  communitiesLower: string;
  campaignLower: string;
  campaignsLower: string;
}

interface Session {
  status: SessionStatus;
  error: string | null;
  user: User | null;
  /** Effective profile: the main account when signed in with a merged one. */
  profile: UserDoc | null;
  /** The signed-in secondary account, when it was merged into `profile`. */
  linkedFrom: UserDoc | null;
  settings: OrganizationSettings | null;
  perms: Perms;
  realPerms: Perms;
  devRoleOverride: string | null;
  setDevRoleOverride: (role: string | null) => void;
  devCommunityIds: string[];
  setDevCommunityIds: (ids: string[]) => void;
  money: Money;
  labels: Labels;
  locale: string;
  intermediateEnabled: boolean;
  signInEmail: (email: string, password: string) => Promise<void>;
  registerEmail: (name: string, email: string, password: string) => Promise<void>;
  signInGoogle: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const SESSION_CTX_KEY = '__app_finanzas_session_ctx__';
const Ctx: Context<Session | null> =
  ((globalThis as Record<string, unknown>)[SESSION_CTX_KEY] as Context<Session | null> | undefined) ??
  createContext<Session | null>(null);
(globalThis as Record<string, unknown>)[SESSION_CTX_KEY] = Ctx;
export const SETTINGS_REF = () => doc(db, 'organization_settings', 'main');

let registrationName: string | null = null;

const DEFAULT_PRIMARY = '#1a73e8';

function applyTheme(settings: OrganizationSettings | null) {
  const root = document.documentElement.style;
  const hex = (settings?.primaryColor || DEFAULT_PRIMARY).toLowerCase();
  if (hex === DEFAULT_PRIMARY) {
    // Let :root and :root[data-theme='dark'] in styles.css control all primary tokens.
    root.removeProperty('--primary');
    root.removeProperty('--primary-hover');
    root.removeProperty('--primary-container');
    root.removeProperty('--on-primary');
    root.removeProperty('--on-primary-container');
  } else {
    root.setProperty('--primary', hex);
    root.setProperty('--primary-hover', `color-mix(in srgb, ${hex} 78%, black)`);
    root.setProperty('--primary-container', `color-mix(in srgb, ${hex} 18%, var(--surface))`);
    root.setProperty('--on-primary', '#ffffff');
    root.setProperty('--on-primary-container', `color-mix(in srgb, ${hex} 70%, var(--text))`);
  }
  if (settings) {
    document.title = settings.name;
    const lang = settings.locale.split('-')[0];
    document.documentElement.lang = lang;
    if (i18n.language !== lang) void i18n.changeLanguage(lang);
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [settings, setSettings] = useState<OrganizationSettings | null>(null);
  const [settingsState, setSettingsState] = useState<'loading' | 'missing' | 'ready'>('loading');
  const [profile, setProfile] = useState<UserDoc | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const [devRoleOverride, setDevRoleOverride] = useState<string | null>(null);
  const [devCommunityIds, setDevCommunityIds] = useState<string[]>([]);
  const [linkedFrom, setLinkedFrom] = useState<UserDoc | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      onAuthStateChanged(auth, (u) => {
        setUser(u);
        setAuthReady(true);
        setProfile(null);
        setLinkedFrom(null);
        setProfileReady(false);
        setSettingsState('loading');
        setError(null);
      }),
    [],
  );

  // Organization settings (readable by any signed-in user).
  useEffect(() => {
    if (!user) return;
    return onSnapshot(
      SETTINGS_REF(),
      (snap) => {
        if (snap.exists()) {
          const s = snap.data() as OrganizationSettings;
          setSettings(s);
          setSettingsState('ready');
          applyTheme(s);
        } else {
          setSettings(null);
          setSettingsState('missing');
          applyTheme(null);
        }
      },
      (e) => setError(e.message),
    );
  }, [user]);

  // Own profile. Created as 'member' (no access) once the organization exists.
  // A merged (secondary) account acts as its main user: that profile is loaded.
  useEffect(() => {
    if (!user || settingsState !== 'ready') return;
    const ref = doc(db, 'users', user.uid);
    let creating = false;
    let stopMain: (() => void) | null = null;
    let mainId: string | null = null;
    const stopOwn = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const own = { id: snap.id, ...snap.data() } as UserDoc;
          const target = own.mergedInto || null;
          if (!target) {
            stopMain?.();
            stopMain = null;
            mainId = null;
            setLinkedFrom(null);
            setProfile(own);
            setProfileReady(true);
            return;
          }
          if (target === mainId) return;
          stopMain?.();
          mainId = target;
          setLinkedFrom(own);
          stopMain = onSnapshot(
            doc(db, 'users', target),
            (main) => {
              setProfile(main.exists() ? ({ id: main.id, ...main.data() } as UserDoc) : own);
              setProfileReady(true);
            },
            (e) => {
              setError(e.message);
              setProfileReady(true);
            },
          );
          return;
        }
        if (creating || !user.email) return;
        creating = true;
        const displayName = (user.displayName || registrationName || user.email.split('@')[0]).slice(0, 100);
        const batch = writeBatch(db);
        batch.set(ref, {
          email: user.email,
          displayName,
          photoURL: (user.photoURL ?? '').slice(0, 500),
          globalRole: 'member',
          communities: {},
          campaigns: {},
          createdAt: serverTimestamp(),
        });
        batch.set(doc(db, 'directory', user.uid), {
          displayName,
          photoURL: (user.photoURL ?? '').slice(0, 500),
          bankStatus: 'missing',
        });
        batch.commit().catch((e: Error) => {
          setError(t('errors.profileCreate', { message: e.message }));
          setProfileReady(true);
        });
      },
      (e) => {
        setError(e.message);
        setProfileReady(true);
      },
    );
    return () => {
      stopOwn();
      stopMain?.();
    };
  }, [user, settingsState, t]);

  const value = useMemo<Session>(() => {
    let status: SessionStatus;
    if (!authReady) status = 'loading';
    else if (!user) status = 'signed_out';
    else if (error) status = 'error';
    else if (settingsState === 'loading') status = 'loading';
    else if (settingsState === 'missing') status = 'needs_setup';
    else if (!profileReady) status = 'loading';
    else status = profile ? 'ready' : 'error';

    const h = settings?.hierarchyConfig;
    const community = h?.intermediateLabel || t('defaults.community');
    const communities = h?.intermediateLabelPlural || t('defaults.communities');
    const campaign = h?.campaignLabel || t('defaults.campaign');
    const campaigns = h?.campaignLabelPlural || t('defaults.campaigns');
    const locale = settings?.locale || 'es-ES';
    const lower = (s: string) => s.toLocaleLowerCase(locale);

    const builtInOverride = devRoleOverride ? BUILT_IN_ROLES.find((r) => r.id === devRoleOverride) : undefined;
    const isRankOverride =
      devRoleOverride === 'superadmin' || devRoleOverride === 'admin' || devRoleOverride === 'member';

    const effectiveProfile =
      profile && devRoleOverride
        ? (() => {
            if (builtInOverride) {
              const targetComms = devCommunityIds;
              const grants: Grants = {
                org: builtInOverride.scope === 'org' ? [...builtInOverride.permissions] : [],
                communities:
                  builtInOverride.scope === 'community' && targetComms.length > 0
                    ? Object.fromEntries(targetComms.map((id) => [id, [...builtInOverride.permissions]]))
                    : {},
                campaigns: {},
                any: [...builtInOverride.permissions],
              };
              return {
                ...profile,
                globalRole: 'member' as GlobalRole,
                orgRoleId: builtInOverride.scope === 'org' ? builtInOverride.id : '',
                communities:
                  builtInOverride.scope === 'community' && targetComms.length > 0
                    ? Object.fromEntries(targetComms.map((id) => [id, builtInOverride.id]))
                    : {},
                campaigns: {},
                grants,
              };
            }
            return {
              ...profile,
              globalRole: (isRankOverride ? devRoleOverride : 'member') as GlobalRole,
              communities:
                devRoleOverride === 'admin' || devRoleOverride === 'member'
                  ? Object.fromEntries(devCommunityIds.map((id) => [id, 'viewer']))
                  : profile.communities,
              grants: undefined,
              orgRoleId: undefined,
            };
          })()
        : profile;

    const basePerms = makePerms(effectiveProfile);
    const hasPreviewCommunities =
      Boolean(devRoleOverride && devRoleOverride !== 'superadmin') && devCommunityIds.length > 0;
    const perms = hasPreviewCommunities
      ? {
          ...basePerms,
          communityIds: devCommunityIds,
          grants: {
            ...basePerms.grants,
            communities: builtInOverride && builtInOverride.scope === 'community'
              ? basePerms.grants.communities
              : (Object.fromEntries(
                  devCommunityIds.map((id) => [id, ['campaigns.read', 'movements.read', 'budget.read'] as const]),
                ) as typeof basePerms.grants.communities),
          },
          readsAllCampaigns: false,
          readsAllMovements: false,
          canReadCommunity: (id: string) => devCommunityIds.includes(id),
          canReadCampaign: (c: { communityId: string }) => devCommunityIds.includes(c.communityId),
        }
      : basePerms;

    return {
      status,
      error,
      user,
      profile,
      linkedFrom,
      settings,
      perms,
      realPerms: makePerms(profile),
      devRoleOverride,
      setDevRoleOverride,
      devCommunityIds,
      setDevCommunityIds,
      money: makeMoney(settings?.currency || 'EUR', locale),
      labels: {
        community,
        communities,
        campaign,
        campaigns,
        communityLower: lower(community),
        communitiesLower: lower(communities),
        campaignLower: lower(campaign),
        campaignsLower: lower(campaigns),
      },
      locale,
      intermediateEnabled: h?.enableIntermediateLevel ?? true,
      signInEmail: async (email, password) => {
        await signInWithEmailAndPassword(auth, email, password);
      },
      registerEmail: async (name, email, password) => {
        registrationName = name.trim() || null;
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        if (registrationName) await updateProfile(cred.user, { displayName: registrationName }).catch(() => undefined);
        await sendEmailVerification(cred.user).catch(() => undefined);
      },
      signInGoogle: async () => {
        await signInWithPopup(auth, new GoogleAuthProvider());
      },
      resetPassword: (email) => sendPasswordResetEmail(auth, email),
      signOut: () => fbSignOut(auth),
    };
  }, [authReady, user, error, settingsState, settings, profileReady, profile, linkedFrom, devRoleOverride, devCommunityIds, t]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession must be used inside <SessionProvider>');
  return v;
}

/** Maps Firebase Auth error codes to i18n keys. */
export function authErrorKey(e: unknown) {
  const code = (e as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'auth.errors.invalidCredential' as const;
    case 'auth/email-already-in-use':
      return 'auth.errors.emailInUse' as const;
    case 'auth/weak-password':
      return 'auth.errors.weakPassword' as const;
    case 'auth/invalid-email':
      return 'auth.errors.invalidEmail' as const;
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'auth.errors.popupClosed' as const;
    case 'auth/popup-blocked':
      return 'auth.errors.popupBlocked' as const;
    case 'auth/unauthorized-domain':
      return 'auth.errors.unauthorizedDomain' as const;
    case 'auth/too-many-requests':
      return 'auth.errors.tooMany' as const;
    default:
      return 'auth.errors.generic' as const;
  }
}

/** Translates Firestore permission errors into a friendly message. */
export function useErrorMessage() {
  const { t } = useTranslation();
  return (e: unknown): string => {
    if (e instanceof DriveError) {
      return e.code === 'generic' ? t('drive.errors.generic', { detail: e.detail }) : t(`drive.errors.${e.code}`);
    }
    const code = (e as { code?: string })?.code ?? '';
    if (code === 'permission-denied') return t('errors.permission');
    return e instanceof Error ? e.message : t('errors.generic');
  };
}
