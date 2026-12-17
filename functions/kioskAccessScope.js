/* eslint-env node */

const KIOSK_ACCESS_COLLECTION = "kioskAccess";
const {createHash} = require('node:crypto');
const {partnerIds, locationScopeKey, applyPartnerAllocation} = require('./locationPartnerShares.mjs');

function normalizeIdentifier(value) {
  return String(value || "").trim().toUpperCase();
}

function buildKioskAccessRecord(kioskDocId, kiosk) {
  if (!kiosk || typeof kiosk !== "object") return null;

  const stationId = normalizeIdentifier(kiosk.stationid || kiosk.stationId || kioskDocId);
  if (!stationId || stationId.includes("/")) return null;

  return {
    stationId,
    kioskDocId: String(kioskDocId || "").trim(),
    clientId: normalizeIdentifier(kiosk.info?.client || kiosk.info?.clientId),
    repId: normalizeIdentifier(kiosk.info?.rep || kiosk.info?.repId),
    repIds: partnerIds(kiosk.info),
    ...(Array.isArray(kiosk.info?.partnerShares) ? {partnerSharesVersion: 1, partnerShares: kiosk.info.partnerShares} : {}),
    ...(kiosk.clientAssignment?.assignedAt ? {rentalSince: kiosk.clientAssignment.assignedAt, assignmentVersion: Number(kiosk.clientAssignment.version || 0)} : {}),
  };
}

function kioskAccessRecordsEqual(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  return left.stationId === right.stationId &&
    left.kioskDocId === right.kioskDocId &&
    left.clientId === right.clientId &&
    left.repId === right.repId && JSON.stringify(left.repIds || []) === JSON.stringify(right.repIds || []) &&
    JSON.stringify(commissionFields(left)) === JSON.stringify(commissionFields(right)) &&
    left.rentalSince === right.rentalSince && left.assignmentVersion === right.assignmentVersion;
}

function commissionFields(record) {
  return [record.partnerShares, record.previousPartnerShares, record.commissionEffectiveAt,
    record.commissionVenuePercent, record.partnerRentalSince, record.commissionPolicyVersion,
    record.partnerSharesVersion];
}

async function buildCurrentKioskAccessRecord(transaction, db, kioskDocId, kiosk) {
  const id = createHash('sha256').update(locationScopeKey(kiosk)).digest('hex');
  const config = await transaction.get(db.collection('locationPartnerShares').doc(id));
  const allocated = applyPartnerAllocation(kiosk, config.data());
  const record = buildKioskAccessRecord(kioskDocId, allocated);
  if (!record) return null;
  const people = await transaction.get(db.collection('users'));
  const users = (people.docs || []).map(d => ({...d.data(), uid: d.id}));
  if (!users.some(u => u.partnerAccessVersion === 1 || u.regionalPartner?.commissionPolicy)) return record;
  const {commissionProjection} = require('./partnerCommissionAccounting');
  return {...record, ...commissionProjection(allocated, users)};
}

async function syncKioskAccessFromWrite({
  before,
  after,
  kioskDocId,
  db,
  serverTimestamp,
}) {
  const previous = buildKioskAccessRecord(kioskDocId, before);
  const desired = buildKioskAccessRecord(kioskDocId, after);

  if (kioskAccessRecordsEqual(previous, desired) && locationScopeKey(before) === locationScopeKey(after)) {
    return {changed: false, stationId: desired?.stationId || previous?.stationId || ""};
  }

  const collection = db.collection(KIOSK_ACCESS_COLLECTION);
  await db.runTransaction(async transaction => {
    // Trigger delivery can be delayed or reordered. Re-read the current kiosk
    // in this transaction rather than restoring ownership from an old event.
    const live = await transaction.get(db.collection('kiosks').doc(kioskDocId));
    const current = live.exists ? await buildCurrentKioskAccessRecord(transaction, db, kioskDocId, live.data()) : null;
    const oldRef = previous && previous.stationId !== current?.stationId ? collection.doc(previous.stationId) : null;
    const newRef = current ? collection.doc(current.stationId) : null;
    const oldProjection = oldRef ? await transaction.get(oldRef) : null;
    const newProjection = newRef ? await transaction.get(newRef) : null;
    if (oldProjection?.exists && oldProjection.data()?.kioskDocId === kioskDocId) transaction.delete(oldRef);
    if (current && !kioskAccessRecordsEqual(newProjection?.data(), current)) transaction.set(newRef, {...current, updatedAt: serverTimestamp()});
  });

  return {changed: true, stationId: desired?.stationId || previous?.stationId || ""};
}

module.exports = {
  KIOSK_ACCESS_COLLECTION,
  buildKioskAccessRecord,
  buildCurrentKioskAccessRecord,
  kioskAccessRecordsEqual,
  syncKioskAccessFromWrite,
};
