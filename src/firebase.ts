import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

// Single-tenant: each organization deploys its own Firebase project and sets
// these values in `.env.local` (see `.env.example`). Web config is public by
// design; access is enforced by Firebase Auth + Firestore security rules.
const env = import.meta.env;

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};

if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
  throw new Error('Missing Firebase configuration. Copy .env.example to .env.local and fill it in.');
}

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);

/**
 * File uploads (Firebase Storage / Google Drive via Cloud Functions) need the
 * Firebase Blaze plan. Off by default: documents are then linked by URL only.
 */
export const UPLOADS_ENABLED = env.VITE_ENABLE_UPLOADS === 'true';
