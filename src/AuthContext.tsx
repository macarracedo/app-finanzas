import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as fbSignOut,
  type User,
} from 'firebase/auth';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { BOOTSTRAP_ADMIN_EMAILS } from './config';
import type { UserProfile } from './types';

interface AuthState {
  user: User | null;
  profile: UserProfile | null;
  /** True until Firebase Auth and the profile document have resolved. */
  loading: boolean;
  error: string | null;
  signInEmail: (email: string, password: string) => Promise<void>;
  registerEmail: (name: string, email: string, password: string) => Promise<void>;
  signInGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  isAdmin: boolean;
  isMember: boolean;
  /** Can the user create/edit movements and campaigns of this community? */
  canWrite: (communityId: string) => boolean;
}

const Ctx = createContext<AuthState | null>(null);

// Name typed in the registration form, used when the profile is created right after sign-up.
let registrationName: string | null = null;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
      if (!u) {
        setProfile(null);
        setProfileReady(true);
      } else {
        setProfileReady(false);
      }
    });
  }, []);

  useEffect(() => {
    if (!user) return;
    const ref = doc(db, 'users', user.uid);
    let creating = false;
    return onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          setProfile({ id: snap.id, ...snap.data() } as UserProfile);
          setProfileReady(true);
          setError(null);
          return;
        }
        // First sign-in: create the profile ('pending', unless bootstrapped as admin).
        if (creating || !user.email) return;
        creating = true;
        const email = user.email;
        const bootstrap = user.emailVerified && BOOTSTRAP_ADMIN_EMAILS.includes(email.toLowerCase());
        setDoc(ref, {
          email,
          displayName: user.displayName || registrationName || email.split('@')[0],
          ...(user.photoURL ? { photoURL: user.photoURL } : {}),
          role: bootstrap ? 'admin' : 'pending',
          communityIds: [],
          createdAt: serverTimestamp(),
        }).catch((e: Error) => {
          setError(`No se pudo crear tu perfil: ${e.message}`);
          setProfileReady(true);
        });
      },
      (e) => {
        setError(`No se pudo leer tu perfil: ${e.message}`);
        setProfileReady(true);
      },
    );
  }, [user]);

  const value = useMemo<AuthState>(() => {
    const role = profile?.role;
    const isAdmin = role === 'admin';
    return {
      user,
      profile,
      loading: !authReady || !profileReady,
      error,
      signInEmail: async (email, password) => {
        await signInWithEmailAndPassword(auth, email, password);
      },
      registerEmail: async (name, email, password) => {
        registrationName = name.trim() || null;
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        await sendEmailVerification(cred.user).catch(() => undefined);
      },
      signInGoogle: async () => {
        await signInWithPopup(auth, new GoogleAuthProvider());
      },
      signOut: () => fbSignOut(auth),
      isAdmin,
      isMember: role === 'viewer' || role === 'treasurer' || role === 'admin',
      canWrite: (communityId) =>
        isAdmin || (role === 'treasurer' && (profile?.communityIds.includes(communityId) ?? false)),
    };
  }, [user, profile, authReady, profileReady, error]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
  return v;
}

/** Maps Firebase Auth error codes to Spanish messages. */
export function authErrorMessage(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Email o contraseña incorrectos.';
    case 'auth/email-already-in-use':
      return 'Ya existe una cuenta con ese email.';
    case 'auth/weak-password':
      return 'La contraseña debe tener al menos 6 caracteres.';
    case 'auth/invalid-email':
      return 'El email no es válido.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Se cerró la ventana de Google antes de terminar.';
    case 'auth/popup-blocked':
      return 'El navegador bloqueó la ventana de Google. Permite las ventanas emergentes.';
    case 'auth/unauthorized-domain':
      return 'Este dominio no está autorizado en Firebase Authentication.';
    case 'auth/too-many-requests':
      return 'Demasiados intentos. Inténtalo de nuevo más tarde.';
    default:
      return e instanceof Error ? e.message : 'Ha ocurrido un error.';
  }
}
