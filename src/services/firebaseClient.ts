import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';

// Named Firestore database provisioned for KisahLayar Studio
export const FIRESTORE_DATABASE_ID =
  import.meta.env.VITE_FIREBASE_DATABASE_ID ||
  'ai-studio-android-kisahlay-127e44b4-531f-4cff-88d1-c11221aed979';

// Public Firebase Web client config (matches app/google-services.json; not a server secret)
const firebaseConfig = {
  apiKey:
    import.meta.env.VITE_FIREBASE_API_KEY ||
    'AIzaSyBZAijIsO8B2UoIZCss6__NFboY66DcVYI',
  authDomain:
    import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ||
    'gen-lang-client-0073467935.firebaseapp.com',
  projectId:
    import.meta.env.VITE_FIREBASE_PROJECT_ID || 'gen-lang-client-0073467935',
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ||
    'gen-lang-client-0073467935.firebasestorage.app',
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '258552422841',
  appId:
    import.meta.env.VITE_FIREBASE_APP_ID ||
    '1:258552422841:android:3c4a05bfc3c087a1dad668',
};

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let cachedStorage: FirebaseStorage | null = null;

export function getFirebaseApp(): FirebaseApp {
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  }
  return cachedApp;
}

export function getFirebaseAuthClient(): Auth {
  if (!cachedAuth) {
    cachedAuth = getAuth(getFirebaseApp());
  }
  return cachedAuth;
}

export function getFirestoreDb(): Firestore {
  if (!cachedDb) {
    // Always target the provisioned named database, never (default)
    cachedDb = getFirestore(getFirebaseApp(), FIRESTORE_DATABASE_ID);
  }
  return cachedDb;
}

export function getFirebaseStorageClient(): FirebaseStorage | null {
  try {
    if (!cachedStorage) {
      cachedStorage = getStorage(getFirebaseApp());
    }
    return cachedStorage;
  } catch {
    return null;
  }
}

export function createGoogleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

export function formatFirebaseAuthError(err: unknown): string {
  const rawCode =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  switch (rawCode) {
    case 'auth/popup-closed-by-user':
      return 'Jendela login Google ditutup sebelum selesai.';
    case 'auth/popup-blocked':
      return 'Browser memblokir jendela popup login. Izinkan popup untuk situs ini lalu coba lagi.';
    case 'auth/cancelled-popup-request':
      return 'Permintaan login dibatalkan karena ada jendela login lain yang terbuka.';
    case 'auth/network-request-failed':
      return 'Tidak ada koneksi internet. Proyek tetap aman tersimpan di penyimpanan lokal.';
    case 'auth/unauthorized-domain': {
      const host =
        typeof window !== 'undefined' && window.location?.hostname
          ? window.location.hostname
          : 'domain ini';
      return `Domain "${host}" belum terdaftar di Firebase Console → Authentication → Settings → Authorized domains. Tambahkan "${host}" lalu coba masuk lagi.`;
    }
    case 'auth/operation-not-allowed':
      return 'Login Google belum diaktifkan di Firebase Console (Authentication → Sign-in method → Google).';
    case 'auth/invalid-api-key':
    case 'auth/api-key-not-valid':
      return 'Konfigurasi API key Firebase tidak valid atau dibatasi untuk domain ini. Periksa Web App & API key di Firebase Console.';
    case 'auth/operation-not-supported-in-this-environment':
      return 'Browser atau WebView ini membatasi popup login Google. Buka langsung di Chrome/Edge desktop lalu coba lagi.';
    case 'auth/too-many-requests':
      return 'Terlalu banyak percobaan login. Tunggu sebentar lalu coba kembali.';
    default: {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('network')) {
        return 'Koneksi internet bermasalah. Data lokal Anda tetap aman.';
      }
      return msg || 'Gagal masuk dengan akun Google. Silakan coba lagi.';
    }
  }
}
