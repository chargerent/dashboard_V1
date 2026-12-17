// Local-only fixture service. Uses the real profile service with an in-memory
// database; no Firebase authentication, production data, payments or hardware.
import http from 'node:http';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {FakeDb} = require('../functions/testsupport/ctf7FakeDb.js');
const {createQrCheckoutProfiles} = require('../functions/qrCheckoutProfiles.js');
const {yyzKiosk} = require('../functions/testsupport/yyzKiosk.js');
class HttpsError extends Error {constructor(code, message) {super(message); this.code = code;}}
const db = new FakeDb();
db.rows.set('kiosks/fixture-us', {stationid: 'US0000', provisionid: 'fixture-us', active: true, info: {client: 'DEMO', country: 'US', place: 'Your venue', location: 'Chargerent station'},
  hardware: {type: 'CK12', gateway: 'STRIPE', gatewayoptions: 'FULLPRICE', checkoutExecution: 'local', billingOwner: 'local_station_v1'},
  pricing: {text: 'PURCHASE - HOURLY', currency: 'US', hourlyprice: 3, dailyprice: 3, authamount: 35, buyprice: 35, initialperiod: 1, overdue: 30, taxrate: 0,
    checkoutMethods: ['card', 'qr'], cardCheckout: true, qrCheckout: true, rate: Array.from({length: 12}, (_, i) => ({time: (i + 1) * 60, price: Math.min((i + 1) * 3, 35)}))},
  mobileCheckout: {cables: ['usb_c', 'lightning']}, modules: []});
const ca=structuredClone(db.rows.get('kiosks/fixture-us'));ca.stationid='CA8000';ca.provisionid='fixture-ca';ca.info.country='CA';ca.info.location='YYZ';ca.info.place='GATE D31';ca.pricing.currency='CAN';ca.pricing.rate=[{time:1440,price:0}];ca.pricing.text='LEASE - SIMPLE DAILY';ca.pricing.overdue=1;db.rows.set('kiosks/fixture-ca',ca);
db.rows.set('kiosks/fixture-yyz', yyzKiosk('CA8007', 'fixture-yyz'));
const {documentId} = require('../functions/qrCheckoutProfiles.js');
const {yyzQrProfile} = await import('../functions/qrCheckoutProfile.mjs');
db.rows.set('qrCheckoutProfiles/' + documentId('client', 'SDI', 'CA'), {version: 1, profile: yyzQrProfile()});
const service = createQrCheckoutProfiles({db, HttpsError});
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'application/json');
  const origin = req.headers.origin;
  if (origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) {res.writeHead(403); res.end('{}'); return;}
  if (origin) {res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin');}
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {res.writeHead(204); res.end(); return;}
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/qrCheckout_publicPage') {res.end(JSON.stringify(await service.publicPage(url.searchParams.get('stationId')))); return;}
    if (req.method === 'POST' && url.pathname === '/fixture-api') {
      const chunks = []; let size = 0;
      for await (const chunk of req) {size += chunk.length; if (size > 32768) throw new HttpsError('invalid-argument', 'Fixture request too large.'); chunks.push(chunk);}
      const {name, data, role = 'chargerent'} = JSON.parse(Buffer.concat(chunks));
      const auth = {uid: `fixture-${role}`, isAdmin: ['chargerent', 'admin'].includes(role), profile: {username: role, role: ['chargerent', 'admin'].includes(role) ? 'admin' : role, clientId: 'DEMO'}};
      const fn = name === 'qrCheckout_getProfile' ? service.read : name === 'qrCheckout_saveProfile' ? service.save : null;
      if (!fn) throw new HttpsError('not-found', 'Unknown fixture route.');
      res.end(JSON.stringify({result: await fn(data, auth)})); return;
    }
    res.writeHead(404); res.end('{}');
  } catch (error) {res.writeHead(error.code === 'permission-denied' ? 403 : error.code === 'aborted' ? 409 : 400); res.end(JSON.stringify({error: {code: error.code, message: error.message}}));}
});
server.listen(4320, '127.0.0.1', () => console.log('QR fixture API: http://127.0.0.1:4320 (in-memory sample records only)'));
