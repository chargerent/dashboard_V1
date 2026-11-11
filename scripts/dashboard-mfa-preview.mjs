// Run inside firebase emulators:exec using firebase.dashboard-mfa-test.json.
import { createRequire } from 'node:module';
import { createHmac, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

const projectId = 'demo-dashboard-mfa';
if (process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9089' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:9080' ||
  process.env.GCLOUD_PROJECT !== projectId) throw new Error('Start the dedicated dashboard MFA emulators.');

const require = createRequire(new URL('../functions/dashboardMfa.js', import.meta.url));
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { createDashboardMfa, requireDashboardMfa } = require('./dashboardMfa');
const app = initializeApp({ projectId });
const auth = getAuth(app), db = getFirestore(app);
const fixturePassword = 'Dashboard-MFA-local-2026';
for (const [username, role, clientId] of [['admin', 'admin', ''], ['disney', 'user', 'DISNEYPARIS'], ['sample-client', 'user', 'SAMPLE']]) {
  await auth.createUser({ uid: username, email: `${username}@auth.charge.rent`, password: fixturePassword });
  await auth.setCustomUserClaims(username, { username, role, clientId });
  await db.collection('users').doc(username).set({ username, role, clientId, active: true });
}
await db.collection('kiosks').doc('disney-fixture').set({ info: { client: 'DISNEYPARIS' }, stationid: 'DISNEY-FIXTURE' });

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const factors = new Map();
const currentCode = seed => {
  const bytes = [];
  let buffer = 0, bits = 0;
  for (const character of seed) {
    buffer = (buffer << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 255);
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const digest = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const position = digest.at(-1) & 15;
  return String((digest.readUInt32BE(position) & 0x7fffffff) % 1000000).padStart(6, '0');
};

const service = {
  entities: Object.assign(() => ({
    newFactors: { create: async () => {
      const seed = Array.from({ length: 32 }, () => alphabet[randomInt(32)]).join('');
      factors.set(seed, seed);
      return { sid: seed, binding: { uri: `otpauth://totp/Chargerent%20Test?secret=${seed}&issuer=Chargerent%20Test` } };
    } },
    factors: sid => ({ update: async ({ authPayload }) => ({ status: currentCode(factors.get(sid)) === authPayload ? 'verified' : 'unverified' }) }),
    challenges: { create: async ({ factorSid, authPayload }) => ({ status: currentCode(factors.get(factorSid)) === authPayload ? 'approved' : 'denied' }) },
  }), { create: async () => {} }),
  verifications: { create: async () => ({ sid: 'preview-sms' }) },
  verificationChecks: { create: async ({ code }) => ({ status: code === '123456' ? 'approved' : 'denied' }) },
};
const mfa = createDashboardMfa({
  db, auth, verifyService: () => service,
  sendEmail: async ({ body }) => console.log('Local preview email', body),
  emailKey: () => 'local-preview-key-only-for-the-emulator',
});
await mfa.manage({ uid: 'disney', methods: { google: true } }, 'admin');

const vite = await createServer({
  configFile: false,
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [react(), {
    name: 'dashboard-mfa-preview',
    enforce: 'pre',
    resolveId(id) {
      if (/\/firebase-config(?:\.js)?$/.test(id)) {
        return fileURLToPath(new URL('../tests/fixtures/dashboard-mfa-firebase.js', import.meta.url));
      }
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/__functions/')) return next();
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        try {
          if (req.url === '/__functions/auth_trackAttempt') {
            res.end(JSON.stringify({ result: { ok: true } }));
            return;
          }
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const { data } = JSON.parse(Buffer.concat(chunks));
          const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
          const tokenClaims = await auth.verifyIdToken(token || '', true);
          const uid = tokenClaims.uid;
          const profile = (await db.collection('users').doc(uid).get()).data();
          let result;
          if (req.url === '/__functions/admin_httpDashboardMfa' && profile.role === 'admin') {
            requireDashboardMfa(profile, tokenClaims);
            result = await mfa.manage(data, uid);
          } else if (req.url === '/__functions/auth_httpDashboardMfa') {
            result = await mfa.execute(data, { uid, profile, tokenClaims },
              (issuer, id, version) => issuer.createCustomToken(id, { dashboardMfaVersion: version }));
          } else {
            res.statusCode = 403;
            res.end(JSON.stringify({ error: { message: 'Access denied' } }));
            return;
          }
          res.end(JSON.stringify({ result }));
        } catch (error) {
          res.statusCode = error.httpErrorCode?.status || 400;
          res.end(JSON.stringify({ error: { message: error.message } }));
        }
      });
    },
  }],
  server: { host: '127.0.0.1', port: 5176, strictPort: true },
});
await vite.listen();
console.log('Dashboard MFA preview: http://127.0.0.1:5176/tests/fixtures/dashboard-mfa.html');
