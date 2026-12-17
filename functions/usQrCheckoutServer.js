/* eslint-env node */
'use strict';
const http = require('node:http');
const {createUsQrCheckout} = require('./usQrCheckout');
const {createUsQrStripeAdapter} = require('./usQrStripeAdapter');
const {createQrCheckoutProfiles} = require('./qrCheckoutProfiles');
const {createDirectBesiterGateway} = require('./mobileBesiterGateway');
const {isIP} = require('node:net');
function clientAddress(req, cloudRun = Boolean(process.env.K_SERVICE)) {
  const remote = req.socket.remoteAddress || 'unknown';
  if (!cloudRun) return remote;
  // Google appends CLIENT_IP, LOAD_BALANCER_IP; arbitrary values before that
  // pair are untrusted. Never accept a visitor-supplied custom client-IP header.
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map(value => value.trim()).filter(Boolean);
  const candidate = forwarded.at(forwarded.length >= 2 ? -2 : -1);
  return candidate && isIP(candidate) ? candidate : remote;
}

const allowedOrigin = origin => ['https://charge.rent', 'https://www.charge.rent', 'https://chargerentstations.com'].includes(origin) ||
  process.env.NODE_ENV === 'development' && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin || '');

function createHandler(service, {health = () => ({ready: true}), receiptService = null,receiptDelivery=null} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const origin = req.headers.origin;
    if (origin && !allowedOrigin(origin)) {res.writeHead(403); res.end(); return;}
    if (origin) {res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin');}
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Receipt-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') {res.writeHead(204); res.end(); return;}
    const json = (status, value) => {res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'}); res.end(JSON.stringify(value));};
    try {
      const path = new URL(req.url, 'http://localhost').pathname.replace(/^\/api\/mobile-checkout/, '');
      if (req.method === 'GET' && path === '/health') {json(200, health()); return;}
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '')?.[1];
      const ip = clientAddress(req);
      let input;
      if (req.method === 'POST') {
        if (!origin || !allowedOrigin(origin)) throw Object.assign(new Error('Open the checkout from your station QR code.'), {status: 403});
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw Object.assign(new Error('JSON request required.'), {status: 415});
        let size = 0; const chunks = [];
        for await (const chunk of req) {size += chunk.length; if (size > 16384) throw Object.assign(new Error('Request too large.'), {status: 413}); chunks.push(chunk);}
        try {input = JSON.parse(Buffer.concat(chunks).toString('utf8'));} catch {throw Object.assign(new Error('Invalid request.'), {status: 400});}
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw Object.assign(new Error('Invalid request.'), {status: 400});
      }
      const station = /^\/v1\/stations\/(US8\d{3})(\/info)?$/.exec(path);
      const rental = /^\/v1\/checkouts\/([a-f0-9-]{36})(\/(cancel|payment|reserve))?$/.exec(path);
      const receipt = /^\/v1\/receipts\/([A-Za-z0-9_.:-]{1,200})(\/email)?$/.exec(path);
      if(req.method==='POST'&&receipt?.[2]&&receiptDelivery)json(200,await receiptDelivery({id:receipt[1],key:req.headers['x-receipt-key'],email:input.email,requestId:input.requestId,language:input.language,ip}));
      else if (req.method === 'GET' && receipt && !receipt[2] && receiptService) json(200,
        await receiptService.read(receipt[1], req.headers['x-receipt-key'] || new URL(req.url, 'http://localhost').searchParams.get('key')));
      else if (req.method === 'GET' && station) json(200, await (station[2]?service.stationInfo(station[1],ip):service.station(station[1], ip)));
      else if (req.method === 'POST' && path === '/v1/checkouts') json(201, await service.start(input, ip));
      else if (req.method === 'GET' && rental && !rental[2]) json(200, await service.status(rental[1], token));
      else if (req.method === 'POST' && rental?.[3] === 'payment') json(200, await service.payment(rental[1], token, ip));
      else if (req.method === 'POST' && rental?.[3] === 'reserve') json(200, await service.reserve(rental[1],token,input,ip));
      else if (req.method === 'POST' && rental?.[3] === 'cancel') json(200, await service.cancel(rental[1], token));
      else json(404, {message: 'Checkout route not found.'});
    } catch (error) {
      const status = Number(error.status) || 503;
      json(status, {code: error.code || 'unavailable', message: status < 500 || error.code ? error.message : 'The station is temporarily unavailable. Please try again.'});
      if (status >= 500) console.warn('mobile-checkout-request', {code: String(error.code || error.name).slice(0, 70)});
    }
  };
}

async function main() {
  const admin = require('firebase-admin'), mqtt = require('mqtt'), Stripe = require('stripe');
  const {GoogleAuth} = require('google-auth-library');
  const {createReceiptService, createFirestoreReceiptStore, createStripeReceiptObserver} = require('./rentalReceipt');
  const projectId = process.env.GOOGLE_CLOUD_PROJECT || 'node-red-alerts';
  admin.initializeApp({projectId}); const db = admin.firestore();
  const auth = new GoogleAuth({scopes: ['https://www.googleapis.com/auth/cloud-platform']});
  const secrets = new Map(), clients = new Map();
  async function secret(name) {
    if (!/^[A-Z][A-Z0-9_]{2,100}$/.test(name)) throw new Error('invalid-secret-reference');
    if (!secrets.has(name)) secrets.set(name, (async () => {
      const client = await auth.getClient();
      const response = await client.request({url: `https://secretmanager.googleapis.com/v1/projects/${projectId}/secrets/${name}/versions/latest:access`});
      return Buffer.from(response.data.payload.data, 'base64').toString('utf8').trim();
    })().catch(error => {secrets.delete(name); throw error;}));
    return secrets.get(name);
  }
  const mqttAuth = JSON.parse(await secret('BESITER_MQTT_CREDENTIALS'));
  if (!mqttAuth.username || !mqttAuth.password) throw new Error('mqtt-credentials-unavailable');
  const client = mqtt.connect(process.env.MOBILE_CHECKOUT_MQTT_URL || 'mqtt://127.0.0.1:1883', {
    username: mqttAuth.username, password: mqttAuth.password,
    clientId: process.env.MOBILE_CHECKOUT_MQTT_CLIENT_ID || 'chargerent-us-qr-checkout-v1',
    clean: false, manualConnect: true, reconnectPeriod: 2000, connectTimeout: 10000, queueQoSZero: false,
  });
  client.on('error', () => console.warn('mobile-checkout-mqtt-unavailable'));
  const gateway = createDirectBesiterGateway({client});
  let config = (await db.doc('accounting/usQrCheckout').get()).data() || {enabled:false,profiles:{}}, kiosks = [], watching = false;
  const qrProfiles = createQrCheckoutProfiles({db,HttpsError:class extends Error {constructor(code,message){super(message);this.code=code;}}});
  const signingKey = await secret('RENTAL_RECEIPT_SIGNING_KEY');
  const baseReceipts = createReceiptService({store: createFirestoreReceiptStore(db), signingKey,
    publicBaseUrl: 'https://charge.rent/r', observePayment: createStripeReceiptObserver({getStripeClientForAccount: async (accountId, mode) => {
      const matches = Object.values(config.profiles || {}).filter(profile => profile.accountId === accountId && profile.mode === mode);
      if (!matches.length || new Set(matches.map(p => p.secretName)).size !== 1) return null;
      return getStripeClient(matches[0]);
    }})});
  const receiptService = {...baseReceipts, async read(id,key) {
    const rental=(await db.collection('rentals').doc(id).get()).data();
    if(rental?.mobileCheckoutCollection!=='usQrCheckouts')throw Object.assign(new Error('Receipt not found.'),{status:404});
    const value=await baseReceipts.read(id,key);
    if(value.station)value.station.name=value.station.id;
    if(value.returnStation)value.returnStation.name=value.returnStation.id;
    const support=baseReceipts.supportUrl({brand:'chargerent',customerReference:rental.customerReference,clientId:rental.clientId,stationId:rental.rentalStationid,chargerId:rental.chargerid,country:'US',language:rental.language||'en'});
    if(support){const url=new URL(support);url.searchParams.set('source','qr_landing_page');value.supportUrl=url.href;}
    return value;
  }, link(input) {
    if (input.rental?.mobileCheckoutCollection !== 'usQrCheckouts') return null;
    const value = baseReceipts.link(input); if (!value) return value;
    const url = new URL(value.receiptUrl), key = url.searchParams.get('key');
    url.search = ''; url.hash = key; return {...value, receiptUrl: url.href};
  }};
  const sendMail=require('./usQrReceiptMailer').createReceiptMailer({secret,
    createTransport:options=>require('nodemailer').createTransport(options),
    fromEmail:process.env.MOBILE_RECEIPT_FROM_EMAIL});
  const receiptDelivery=require('./usQrReceiptDelivery').createReceiptDelivery({db,receiptService,sendMail});
  const getStripeClient = async profile => {
    if (profile.country !== 'US' || !['STRIPE_TEST_SECRET_KEY', 'STRIPE_US_LIVE_SECRET_KEY'].includes(profile.secretName)) throw new Error('unapproved-stripe-secret');
    const cacheKey = `${profile.secretName}:${profile.mode}`;
    if (!clients.has(cacheKey)) {
      const key = await secret(profile.secretName);
      if (!key.startsWith(profile.mode === 'live' ? 'sk_live_' : 'sk_test_')) throw new Error('stripe-mode-mismatch');
      clients.set(cacheKey, createUsQrStripeAdapter(new Stripe(key, {maxNetworkRetries: 2, timeout: 20000})));
    }
    return clients.get(cacheKey);
  };
  const service = createUsQrCheckout({db,gateway,getStripeClient,getQrProfile:(id,tx)=>qrProfiles.effective(id,tx),
    getConfig:async tx=>tx?(await tx.get(db.doc('accounting/usQrCheckout'))).data():config,receiptService,sendReturnEmail:sendMail});
  const spool = require('./mobileCheckoutSpool').createReturnSpool(process.env.MOBILE_CHECKOUT_SPOOL || require('node:path').join(require('node:os').homedir(), '.local/state/chargerent-us-qr/returns'));
  gateway.onReturn(async report => {
    const id = spool.save(report);
    await service.returned(report, id); spool.acknowledge(id);
  });
  // The broker retains unacknowledged QoS 1 returns in this persistent session.
  // A process restart or Firestore outage cannot silently acknowledge and lose
  // a return. Verification (which needs another MQTT reply) happens after ACK.
  client.handleMessage = (packet, callback) => {
    const report = packet.mobileReturnObservation;
    if (!report) {callback(); return;}
    service.persistReturn(report).then(() => callback(), () => {
      callback(new Error('return-persistence-unavailable')); client.reconnect();
    });
  };
  gateway.onInventory(async report => {
    const ref = db.collection('usQrCheckoutInventory').doc(require('./kioskTerminal').tokenHash(`${report.provisionId}:${report.moduleId}`));
    await ref.set(report);
    // Observe current inventory in the dashboard without changing pricing, locks or ownership.
    await db.runTransaction(async tx => {
      const kioskRef = db.collection('kiosks').doc(report.provisionId), current = (await tx.get(kioskRef)).data();
      if (current?.stationid !== report.stationId) return;
      const modules = (current.modules || []).map(module => String(module.id || module.moduleid) !== report.moduleId ? module : {
        ...module, online: true, output: true, heartbeatOutput: true, lastupdate: report.receivedAt,
        slots: report.slots.map(slot => ({...(module.slots || []).find(s => Number(s.position) === slot.slot),
          position: slot.slot, sn: slot.present ? slot.chargerId : '', chargerId: slot.present ? slot.chargerId : '',
          present: slot.present, status: slot.present ? 1 : 0, batteryLevel: slot.batteryLevel, power: slot.batteryLevel}))});
      const banks = modules.flatMap(m => m.slots || []).filter(s => s.present);
      const count = modules.filter(m => Date.now() - Date.parse(m.lastupdate || '') < 60000).flatMap(m => m.slots || [])
        .filter(s => s.present && !s.lock && !s.locked && !s.abnormal && !s.quarantined && Number(s.batteryLevel) >= Number(current.hardware?.power ?? 80)).length;
      tx.update(kioskRef, {modules, count, total: banks.length, chargers: count || 'soldout', online: true,
        mobileCheckoutLastInventoryAt: report.receivedAt});
    });
  });
  const unsubscribeConfig = db.doc('accounting/usQrCheckout').onSnapshot(snapshot => {config = snapshot.data() || {enabled: false, profiles: {}};},
    () => {config = {enabled: false, profiles: {}}; console.warn('mobile-checkout-config-unavailable');});
  let configuring = Promise.resolve();
  const configure = () => {configuring = configuring.catch(() => {}).then(() => gateway.configure(kiosks)).catch(() => console.warn('mobile-checkout-binding-invalid'));};
  const unsubscribeStations = db.collection('kiosks').where('stationid', '>=', 'US8000').where('stationid', '<=', 'US8999').onSnapshot(snapshot => {
    kiosks = snapshot.docs.map(doc => ({...doc.data(), provisionid: doc.id})).filter(k => Array.isArray(k.mobileCheckout?.mqttModules));
    watching = true; configure();
  }, () => {watching = false; console.warn('mobile-checkout-stations-unavailable');});
  client.on('connect', configure);
  const initial = await db.collection('kiosks').where('stationid', '>=', 'US8000').where('stationid', '<=', 'US8999').get();
  kiosks = initial.docs.map(doc => ({...doc.data(), provisionid: doc.id})).filter(k => Array.isArray(k.mobileCheckout?.mqttModules));
  await gateway.configure(kiosks); client.connect();
  const server = http.createServer(createHandler(service, {receiptService,receiptDelivery, health: () => ({ready: watching && gateway.connected(),
    checkoutEnabled: config.enabled === true, configuredStations: kiosks.length})}));
  server.requestTimeout = 15000; server.headersTimeout = 10000;
  const port = Number(process.env.MOBILE_CHECKOUT_PORT || process.env.PORT || 3197);
  server.listen(port, process.env.MOBILE_CHECKOUT_HOST || '127.0.0.1');
  let working = false;
  const timer = setInterval(async () => {
    if (working) return; working = true;
    try {
      for (const event of spool.pending()) {
        try {await service.returned(event.report, event.id); spool.acknowledge(event.id);} catch { /* Keep the original arrival time for retry. */ }
      }
      const result = await service.tick({skipSettlement: spool.pending().length > 0}); if (result.failed) console.warn('mobile-checkout-reconciliation', {failed: result.failed});
    }
    catch {console.warn('mobile-checkout-worker-unavailable');} finally {working = false;}
  }, 5000);
  const stop = () => {clearInterval(timer); unsubscribeConfig(); unsubscribeStations(); server.close(); client.end(true);};
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  console.log('chargerent-us-qr-checkout-started', {port});
}
if (require.main === module) main().catch(error => {console.error('chargerent-us-qr-checkout-startup-failed', {code: error.code || error.name}); process.exitCode = 1;});
module.exports = {createHandler, allowedOrigin, clientAddress};
