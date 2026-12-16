/* eslint-env node */

const KIOSK_ACCESS_COLLECTION = "kioskAccess";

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
    ...(kiosk.clientAssignment?.assignedAt ? {rentalSince: kiosk.clientAssignment.assignedAt, assignmentVersion: Number(kiosk.clientAssignment.version || 0)} : {}),
  };
}

function kioskAccessRecordsEqual(left, right) {
  if (left === right) return true;
  if (!left || !right) return false;
  return left.stationId === right.stationId &&
    left.kioskDocId === right.kioskDocId &&
    left.clientId === right.clientId &&
    left.repId === right.repId && left.rentalSince === right.rentalSince && left.assignmentVersion === right.assignmentVersion &&
    JSON.stringify([left.repIds,left.partnerShares,left.previousPartnerShares,left.commissionEffectiveAt,left.commissionVenuePercent,left.partnerRentalSince]) === JSON.stringify([right.repIds,right.partnerShares,right.previousPartnerShares,right.commissionEffectiveAt,right.commissionVenuePercent,right.partnerRentalSince]);
}

async function syncKioskAccessFromWrite({
  before,
  after,
  kioskDocId,
  db,
  serverTimestamp,
  force = false,
}) {
  const previous = buildKioskAccessRecord(kioskDocId, before);
  const desired = buildKioskAccessRecord(kioskDocId, after);

  const finance = k => JSON.stringify([k?.info?.reppercent,k?.info?.accountpercent,k?.pricing?.kioskmode]);
  if (!force && kioskAccessRecordsEqual(previous, desired) && finance(before) === finance(after)) {
    return {changed: false, stationId: desired?.stationId || previous?.stationId || ""};
  }

  const collection = db.collection(KIOSK_ACCESS_COLLECTION);
  await db.runTransaction(async transaction => {
    // Trigger delivery can be delayed or reordered. Re-read the current kiosk
    // in this transaction rather than restoring ownership from an old event.
    const live = await transaction.get(db.collection('kiosks').doc(kioskDocId));
    let current = live.exists ? buildKioskAccessRecord(kioskDocId, live.data()) : null;
    if(current){
      const people = await transaction.get(db.collection('users'));
      const users = (people.docs || []).map(d=>({...d.data(),uid:d.id}));
      if(users.some(u=>u.partnerAccessVersion===1 || u.regionalPartner?.commissionPolicy)) {
        const {commissionProjection}=require('./partnerCommissionAccounting');
        current={...current,...commissionProjection(live.data(),users)};
      }
    }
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
  kioskAccessRecordsEqual,
  syncKioskAccessFromWrite,
};
