'use strict';
const {randomUUID} = require('node:crypto');
const {isV1, profileSnapshot, publicJob} = require('./v1Provisioning');
function createService({db, HttpsError}) {
  const fail = (code, message) => {throw new HttpsError(code, message);};
  const jobs = db.collection('v1Provisioning');
  async function prepare(data, uid) {
    const kiosk = JSON.parse(JSON.stringify(data.kiosk || {}));
    const provisionid = String(kiosk.provisionid || '').trim();
    if (!/^id-[A-Za-z0-9_-]{1,100}$/.test(provisionid) || !isV1(kiosk)) fail('invalid-argument', 'Select a pending V1 kiosk');
    const existing = await db.collection('kiosks').doc(provisionid).get();
    if (!existing.exists || (existing.data().status !== 'pending-provision' && !data.reinitialize)) fail('failed-precondition', 'This kiosk is no longer pending provisioning');
    if (data.reinitialize && existing.data().stationid !== data.stationid) fail('failed-precondition', 'Kiosk station identity changed');
    const clientId = String(kiosk.info?.client || '').trim().toUpperCase();
    const profiles = await db.collection('uiProfiles').where('clientId', '==', clientId).get();
    const candidates = profiles.docs.filter(s => s.data().status !== 'archived');
    const selected = data.profileId ? candidates.find(s => s.id === data.profileId) : candidates.length === 1 ? candidates[0] : candidates.find(s => s.id === clientId.toLowerCase());
    if (!selected) fail('failed-precondition', 'Select a client with an unambiguous screen profile before provisioning');
    const attemptId = randomUUID();
    let ui;
    try {ui = profileSnapshot({...selected.data(), id: selected.id}, kiosk, attemptId);} catch (e) {fail('failed-precondition', e.message);}
    kiosk.ui = ui;
    delete kiosk.stationid;
    const job = {attemptId, provisionid, clientId, status: 'prepared', expected: ui.profileBootstrap, kiosk,
      stationid: data.reinitialize ? data.stationid : '', reinitialize: data.reinitialize === true, uid,
      createdAt: Date.now(), updatedAt: Date.now(), message: 'Client profile and languages validated; awaiting confirmation'};
    await jobs.doc(attemptId).create(job);
    return {...publicJob(job), kiosk};
  }
  async function start(data, uid) {
    const ref = jobs.doc(String(data.attemptId || 'invalid'));
    return db.runTransaction(async tx => {
      const s = await tx.get(ref); if (!s.exists) fail('not-found', 'Provisioning attempt not found');
      const j = s.data(); if (j.uid !== uid) fail('permission-denied', 'Provisioning attempt belongs to another administrator');
      const activeRef = db.collection('v1ProvisioningActive').doc(j.provisionid), active = await tx.get(activeRef);
      if (active.exists && active.data().attemptId !== j.attemptId) {
        const other = await tx.get(jobs.doc(active.data().attemptId));
        if (other.exists && !['ready', 'error', 'expired'].includes(other.data().status)) fail('already-exists', 'A provisioning attempt is already running for this kiosk');
      }
      if (j.status !== 'prepared') return publicJob(j);
      j.status = 'waiting_kiosk'; j.updatedAt = Date.now(); j.startedAt = Date.now(); j.message = 'Waiting for the kiosk to receive its station identity';
      tx.update(ref, {status: j.status, updatedAt: j.updatedAt, startedAt: j.startedAt, message: j.message});
      tx.set(activeRef, {attemptId: j.attemptId, provisionid: j.provisionid, updatedAt: j.updatedAt});
      return publicJob(j);
    });
  }
  async function status(data) {
    let id = String(data.attemptId || '');
    if (!id && data.provisionid) {const a = await db.collection('v1ProvisioningActive').doc(String(data.provisionid)).get(); id = a.data()?.attemptId || '';}
    if (!id) return null;
    const s = await jobs.doc(id).get(); return s.exists ? publicJob(s.data()) : null;
  }
  async function retry(data, uid) {
    const snap = await jobs.doc(String(data.attemptId || 'invalid')).get();
    if (!snap.exists) fail('not-found', 'Provisioning attempt not found');
    const old = snap.data();
    if (!['error', 'expired'].includes(old.status)) fail('failed-precondition', 'Screen setup is still running');
    const kiosk = (await db.collection('kiosks').doc(old.provisionid).get()).data();
    if (!kiosk?.stationid || kiosk.status === 'pending-provision') fail('failed-precondition', 'The kiosk has not received a station identity; check the original provisioning command before trying again');
    if (kiosk.stationid !== old.stationid || String(kiosk.info?.client || '').toUpperCase() !== old.clientId) fail('failed-precondition', 'The kiosk identity or client changed; review its configuration before retrying');
    const attemptId = randomUUID(), next = {...old, attemptId, uid, sourceAttemptId: old.sourceAttemptId || old.attemptId, reinitialize: Boolean(old.reinitialize || old.flowSentAt), status: 'prepared', createdAt: Date.now(), updatedAt: Date.now(),
      message: 'Retrying the reviewed client screen profile', error: null};
    for (const field of ['acknowledgement', 'acknowledgedAt', 'desiredSaved', 'flowSentAt', 'lastProfileSentAt', 'startedAt', 'lastDeviceError']) delete next[field];
    next.expected = {...old.expected, attemptId};
    next.kiosk = JSON.parse(JSON.stringify(old.kiosk)); next.kiosk.ui.profileBootstrap = next.expected;
    await jobs.doc(attemptId).create(next);
    return start({attemptId}, uid);
  }
  return {prepare, start, status, retry};
}
module.exports = {createService};
