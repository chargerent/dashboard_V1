/* eslint-env node */
const {createHash} = require('node:crypto');
const {locationScope, locationScopeKey, partnerId, partnerShares, normalizePartnerShares, applyPartnerAllocation} = require('./locationPartnerShares.mjs');
const {buildKioskAccessRecord} = require('./kioskAccessScope');
const key = kiosk => createHash('sha256').update(locationScopeKey(kiosk)).digest('hex');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function createLocationPartners({db, HttpsError, now = () => new Date().toISOString()}) {
  const fail = (code, message) => {throw new HttpsError(code, message);};
  async function state(tx, stationid) {
    const id = partnerId(stationid);
    if (!id || id.includes('/')) fail('invalid-argument', 'Choose a location with a station.');
    const found = await tx.get(db.collection('kiosks').where('stationid', '==', id).limit(2));
    if (found.docs.length !== 1) fail('failed-precondition', 'The station is missing or duplicated. Reload the location.');
    const kiosk = found.docs[0].data();
    const scope = locationScope(kiosk);
    if (!scope[1] || !scope[2]) fail('failed-precondition', 'Set the location and client before assigning partners.');
    const configRef = db.collection('locationPartnerShares').doc(key(kiosk));
    const [config, allKiosks, users] = await Promise.all([tx.get(configRef), tx.get(db.collection('kiosks')), tx.get(db.collection('users'))]);
    const stations = allKiosks.docs.filter(doc => locationScopeKey(doc.data()) === locationScopeKey(kiosk));
    if (stations.length > 150 || stations.some(doc => !partnerId(doc.data().stationid) || partnerId(doc.data().stationid).includes('/')) || new Set(stations.map(doc => partnerId(doc.data().stationid))).size !== stations.length) fail('failed-precondition', 'This location has too many stations or missing/duplicate station IDs.');
    const profiles = users.docs.map(doc => ({...doc.data(), uid: doc.id}));
    const client = profiles.find(user => partnerId(user.clientId) === scope[1] && user.role !== 'partner' && !user.partner);
    const clientPercent = stations.reduce((max, doc) => Math.max(max, partnerId(doc.data().pricing?.kioskmode) === 'LEASE' ? 0 : Number(client?.revShare ?? client?.commission) || Number(doc.data().info?.accountpercent) || 0), 0);
    if (!Number.isFinite(clientPercent) || clientPercent < 0 || clientPercent > 100) fail('failed-precondition', 'Review the client revenue share before changing partner shares.');
    const allocation = config.data();
    const lists = stations.map(doc => partnerShares(applyPartnerAllocation(doc.data(), allocation).info).map(row => allocation ? row : {...row, percent: Number(row.percent) || Number(profiles.find(user => partnerId(user.clientId) === row.partnerId)?.commission) || 0}));
    const mixed = lists.some(rows => JSON.stringify(rows) !== JSON.stringify(lists[0]));
    const membership = stations.map(doc => [doc.id, doc.data().stationid]).sort();
    const membershipHash = hash([scope, membership, allocation?.revision || 0, !allocation ? lists : null, clientPercent]);
    return {configRef, allocation, stations, profiles, scope, clientPercent, mixed, shares: mixed ? [] : lists[0] || [], membershipHash};
  }
  function describe(s) {
    return {location: s.scope[2], clientId: s.scope[1], country: s.scope[0], shares: s.shares, mixed: s.mixed, clientPercent: s.clientPercent,
      revision: s.allocation?.revision || 0, membershipHash: s.membershipHash, stationIds: s.stations.map(doc => doc.data().stationid).sort(),
      partners: s.profiles.filter(user => (user.role === 'partner' || user.partner === true) && user.active !== false && user.clientId).map(user => ({partnerId: partnerId(user.clientId), name: String(user.companyName || user.contact?.name || user.username || user.clientId)}))};
  }
  const assertAdmin = auth => {if (!auth?.isAdmin) fail('permission-denied', 'Only administrators can assign location partners or change their percentages.');};
  async function read(data, auth) {assertAdmin(auth); return db.runTransaction(async tx => describe(await state(tx, data.stationid)));}
  async function save(data, auth) {
    assertAdmin(auth);
    return db.runTransaction(async tx => {
      const s = await state(tx, data.stationid);
      if (s.membershipHash !== data.membershipHash || Number(data.revision) !== (s.allocation?.revision || 0)) fail('aborted', 'The location or its shares changed. Reload before saving; your draft has been kept.');
      let shares;
      try {shares = normalizePartnerShares(data.shares, s.clientPercent);} catch (error) {fail('invalid-argument', error.message);}
      const eligible = new Set(describe(s).partners.map(user => user.partnerId));
      for (const row of shares) if (!eligible.has(row.partnerId)) fail('failed-precondition', `Set up an active partner account for ${row.partnerId} before assigning revenue share.`);
      const allocation = {version: 1, shares, scope: s.scope, revision: (s.allocation?.revision || 0) + 1, updatedAt: now(), updatedBy: auth.uid};
      tx.set(s.configRef, allocation);
      for (const doc of s.stations) tx.set(db.collection('kioskAccess').doc(partnerId(doc.data().stationid)), {...buildKioskAccessRecord(doc.id, applyPartnerAllocation(doc.data(), allocation)), partnerSharesVersion: 1, partnerShares: shares, locationPartnerRevision: allocation.revision});
      return describe({...s, allocation, shares, mixed: false, membershipHash: hash([s.scope, s.stations.map(doc => [doc.id, doc.data().stationid]).sort(), allocation.revision, null, s.clientPercent])});
    });
  }
  return {read, save};
}
module.exports = {createLocationPartners, locationPartnerDocumentId: key};
