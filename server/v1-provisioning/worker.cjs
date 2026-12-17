'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {acknowledgementMatches} = require('./v1Provisioning');
const {shouldInstallStartup} = require('./protocol.cjs');
const {patchKioskFlows, checkSource, ackSource, CHECK, ACK} = require('./v1-kiosk-bootstrap.cjs');
const root = '/home/george/.node-red/';
const mqtt = require(root + 'node_modules/mqtt');
const admin = require(root + 'node_modules/firebase-admin');
admin.initializeApp({credential: admin.credential.cert(require('/home/george/firestore/firestore-key.json'))});
const db = admin.firestore(), jobs = db.collection('v1Provisioning');
const flows = JSON.parse(fs.readFileSync(root + 'hq.json'));
const broker = flows.find(n => n.type === 'mqtt-broker' && n.name === 'Mosquito Broker');
if (!broker) throw Error('Configured kiosk MQTT broker is missing');
let creds = JSON.parse(fs.readFileSync(root + 'hq_cred.json'));
if (creds.$) {
  const settings = require(root + 'settings.js'), runtime = JSON.parse(fs.readFileSync(root + '.config.runtime.json'));
  let decoded;
  for (const secret of [settings.credentialSecret, runtime._credentialSecret].filter(s => typeof s === 'string')) {
    try {const c = crypto.createDecipheriv('aes-256-ctr', crypto.createHash('sha256').update(secret).digest(), Buffer.from(creds.$.slice(0,32), 'hex')); decoded = JSON.parse(c.update(creds.$.slice(32), 'base64', 'utf8') + c.final('utf8')); break;} catch {}
  }
  if (!decoded) throw Error('Configured MQTT credentials could not be loaded');
  creds = decoded;
}
const auth = creds[broker.id] || {};
const client = mqtt.connect({host: broker.broker, port: Number(broker.port), protocol: 'mqtt', username: auth.user, password: auth.password, clientId: 'chargerent-v1-provisioning-google', reconnectPeriod: 5000, connectTimeout: 15000, clean: false});
const state = process.env.CHARGERENT_V1_STATE || path.join(__dirname, 'state'); fs.mkdirSync(state, {recursive: true, mode: 0o700});
const log = (event, fields = {}) => console.log(JSON.stringify({event, ...fields}));
const active = new Map(); let connected = false, ticking = false;
const publish = (topic, payload) => new Promise((resolve, reject) => {
  if (!connected) return reject(Error('Kiosk broker is unavailable'));
  client.publish(topic, JSON.stringify(payload), {qos: 2, retain: false}, e => e ? reject(e) : resolve());
});
const update = async (job, values) => db.runTransaction(async tx => {
  const ref = jobs.doc(job.attemptId), snap = await tx.get(ref);
  if (!snap.exists) return false;
  if (snap.data().status === 'ready' && values.status !== 'ready') {job.status = 'ready'; return false;}
  tx.update(ref, {...values, updatedAt: Date.now()}); Object.assign(job, values); return true;
});
client.on('connect', () => {client.subscribe(['admin/res-provision','admin/res-change','ack/+/ui-profile','ack/+/v1-bootstrap','req/+/v1-bootstrap'], {qos: 2}, err => {if (err) return log('subscription_error'); connected = true; log('broker_connected');});});
client.on('offline', () => {connected = false;});
client.on('error', () => log('broker_error'));
jobs.where('status', 'in', ['waiting_kiosk','installing_startup_check','loading_profile','awaiting_ack']).onSnapshot(snapshot => {
  active.clear(); for (const doc of snapshot.docs) active.set(doc.id, doc.data());
}, () => log('job_listener_error'));
client.on('message', (topic, bytes) => {handle(topic, bytes).catch(() => log('message_processing_error'));});
async function handle(topic, bytes) {
  let p; try {p = JSON.parse(bytes.toString());} catch {return;}
  if (topic === 'admin/res-provision') {
    const provisionid = p.kioskinfo?.provisionid;
    if (!/^id-[A-Za-z0-9_-]{1,100}$/.test(String(provisionid || ''))) return;
    let job = [...active.values()].find(j => j.provisionid === provisionid && !j.reinitialize);
    if (!job && provisionid) {
      const activeRef = await db.collection('v1ProvisioningActive').doc(String(provisionid)).get();
      if (activeRef.exists) job = (await jobs.doc(activeRef.data().attemptId).get()).data();
    }
    if (job && (job.reinitialize || ['ready','error','prepared'].includes(job.status))) return;
    if (!job || !p.flow?.data) return;
    const base = typeof p.flow.data === 'string' ? JSON.parse(p.flow.data) : p.flow.data;
    try {
      const patched = patchKioskFlows(base);
      const byId = new Map(base.map(n => [n.id, n]));
      const included = byId.get(CHECK)?.func === checkSource && byId.get(ACK)?.func === ackSource &&
        byId.get('1be654ec.c9af3b')?.wires?.[0]?.includes(CHECK) && byId.get('c8a13f129b44d006')?.wires?.[0]?.includes(ACK);
      fs.writeFileSync(path.join(state, job.attemptId + '.json'), JSON.stringify({base, patched, fversion: p.flow.fversion}), {mode: 0o600});
      await update(job, {flowCaptured: true, baseFlowVersion: String(p.flow.fversion || ''), startupCheckSeen: Boolean(included), bootstrapIncludedInMaster: Boolean(included)});
      log('provision_template_captured', {attemptId: job.attemptId});
    } catch (error) {await update(job, {status: 'error', error: error.message, message: 'The kiosk base flow needs an update before its screen can be initialized'});}
    return;
  }
  const legacyAck = /^ack\/([^/]+)\/ui-profile$/.exec(topic);
  if (topic === 'admin/res-change' || legacyAck) {
    const job = active.get(p.requestId);
    const stationid = legacyAck?.[1] || p.kiosk?.stationid || p.stationid;
    const provisionid = p.provisionid || p.kiosk?.provisionid;
    const accepted = legacyAck ? p.status === 'applied' && p.profileId === job?.expected?.profileId && Number(p.profileVersion) === job?.expected?.profileVersion : String(p.statuscode) === '1' && provisionid === job?.provisionid;
    if (job && stationid === job.stationid && accepted) await update(job, {profileDeliveredAt: job.profileDeliveredAt || Date.now(), latestLegacyAckAt: Date.now()});
    return;
  }
  const ack = /^ack\/([^/]+)\/v1-bootstrap$/.exec(topic);
  if (ack) {
    const job = active.get(p.attemptId); if (!job) return;
    if (acknowledgementMatches(job, p, ack[1])) {
      // Re-read the target: a changed station/client must never receive an old Ready result.
      const k = (await db.collection('kiosks').doc(job.provisionid).get()).data();
      if (k?.stationid !== job.stationid || k?.info?.client !== job.clientId || k?.ui?.profileBootstrap?.attemptId !== job.attemptId) return;
      const acknowledgedAt = new Date().toISOString();
      await update(job, {status: 'ready', acknowledgedAt, acknowledgement: p, message: 'Client profile, language data and screen initialization confirmed by the kiosk'});
      log('kiosk_ready', {attemptId: job.attemptId, stationid: job.stationid});
    } else if (p.status === 'error' && job.stationid === ack[1] && job.provisionid === p.provisionid) {
      await update(job, {startupCheckSeen: true, message: 'Kiosk is connected; screen initialization has not passed validation', lastDeviceError: String(p.error || '').slice(0,300)});
    }
    return;
  }
  const request = /^req\/([^/]+)\/v1-bootstrap$/.exec(topic);
  if (request) {
    const ref = await db.collection('v1ProvisioningActive').doc(String(p.provisionid || 'invalid')).get();
    const job = ref.exists ? (await jobs.doc(ref.data().attemptId).get()).data() : null;
    if (job && job.stationid === request[1] && job.provisionid === p.provisionid && job.clientId === p.clientId && (!p.attemptId || job.attemptId === p.attemptId)) {
      const kiosk = (await db.collection('kiosks').doc(job.provisionid).get()).data();
      if (kiosk?.stationid === job.stationid && kiosk?.info?.client === job.clientId && (!kiosk.ui?.profileId || (kiosk.ui.profileId === job.expected.profileId && Number(kiosk.ui.profileVersion) === job.expected.profileVersion))) await sendProfile(job);
    }
  }
}
async function sendProfile(job) {
  await publish('admin/req-change', {action: 'uichange', stationid: job.stationid, admin: 'v1-provisioning', requestId: job.attemptId, kiosk: {stationid: job.stationid, provisionid: job.provisionid, ui: job.kiosk.ui}});
}
async function tick() {
  if (ticking || !connected) return; ticking = true;
  try {
    for (const job of [...active.values()]) {
      try {
        if (Date.now() - job.startedAt > 15 * 60 * 1000) {await update(job, {status: 'error', error: job.lastDeviceError || 'No matching kiosk screen acknowledgement was received. Check connectivity and retry screen setup.', message: 'Setup incomplete; the kiosk has not confirmed its screen'}); continue;}
        const ref = db.collection('kiosks').doc(job.provisionid), snap = await ref.get(), kiosk = snap.data();
        if (!kiosk || kiosk.status === 'pending-provision' || !kiosk.stationid || !/^(US|FR|CA)\d+$/i.test(kiosk.stationid)) continue;
        if (String(kiosk.info?.client || '').toUpperCase() !== job.clientId) {await update(job, {status:'error',error:'Kiosk client does not match the reviewed provisioning request',message:'Setup stopped: client identity mismatch'});continue;}
        const country = String(job.kiosk.info?.country || 'US'); const prefix = country === 'FR' ? 'FR' : country === 'CA' ? 'CA' : 'US';
        if (!kiosk.stationid.startsWith(prefix)) {await update(job,{status:'error',error:'Provisioning server assigned a station ID outside the selected country',message:'Setup stopped: country and station ID do not match'});continue;}
        if (!job.stationid) await update(job, {stationid: kiosk.stationid});
        if (kiosk.stationid !== job.stationid) {await update(job,{status:'error',error:'Kiosk station identity changed during setup',message:'Setup stopped: station identity mismatch'});continue;}
        if (!job.desiredSaved) {
          await ref.update({ui: job.kiosk.ui, uiProfileId: job.expected.profileId});
          await update(job, {desiredSaved: true, status:'loading_profile',message:'Loading client screen profile and language data on the kiosk'});
        }
        if (!job.lastProfileSentAt || Date.now() - job.lastProfileSentAt > 30000) {
          await sendProfile(job);
          await update(job,{lastProfileSentAt:Date.now(),status:'awaiting_ack',message:'Waiting for the kiosk to confirm its client profile, languages and initialized screen'});
        }
        if (!job.reinitialize && !job.flowSentAt && !job.profileDeliveredAt) {
          await update(job,{message:'Waiting for the kiosk to receive its client profile before installing the startup check'});
        }
        if (shouldInstallStartup(job)) {
          const filename = path.join(state, (job.sourceAttemptId || job.attemptId) + '.json');
          if (!fs.existsSync(filename)) {await update(job,{message:'Waiting for the provisioning server to deliver the kiosk startup flow'});continue;}
          const flow = JSON.parse(fs.readFileSync(filename));
          if (kiosk.fversion && String(kiosk.fversion) !== String(flow.fversion)) {await update(job,{status:'error',error:'Kiosk flow version changed during provisioning; startup check was not installed',message:'Setup incomplete: kiosk flow changed'});continue;}
          await publish('admin/res-update', {action:'updateflow',provisionid:job.provisionid,admin:'v1-provisioning',requestId:job.attemptId,flow:{fversion:flow.fversion,data:JSON.stringify(flow.patched)}});
          await update(job,{flowSentAt:Date.now(),flowAttempts:(job.flowAttempts || 0)+1,status:'installing_startup_check',message:'Installing the startup check and waiting for the kiosk to restart'});
        }
      } catch {log('job_retry', {attemptId: job.attemptId});}
    }
  } finally {ticking = false;}
}
setInterval(() => tick().catch(() => log('tick_error')), 5000);
log('worker_started');
