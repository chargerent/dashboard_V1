import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore } from 'firebase/firestore';

export const app = initializeApp({ projectId: 'demo-dashboard-mfa', apiKey: 'fake-api-key' });
export const auth = getAuth(app);
connectAuthEmulator(auth, 'http://127.0.0.1:9089', { disableWarnings: true });
export const db = initializeFirestore(app, { experimentalForceLongPolling: true });
connectFirestoreEmulator(db, '127.0.0.1', 9080);
export const FUNCTIONS_REGION = 'us-central1';
