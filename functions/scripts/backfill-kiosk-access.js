/* eslint-env node */
const admin = require("firebase-admin");
const {
  KIOSK_ACCESS_COLLECTION,
  buildKioskAccessRecord, buildCurrentKioskAccessRecord,
} = require("../kioskAccessScope");

admin.initializeApp();
const db = admin.firestore();

async function main() {
  const apply = process.argv.includes("--apply");
  const snapshot = await db.collection("kiosks").get();
  const records = new Map();
  const duplicates = new Set();

  snapshot.docs.forEach((doc) => {
    const record = buildKioskAccessRecord(doc.id, doc.data());
    if (!record) return;
    if (records.has(record.stationId)) duplicates.add(record.stationId);
    records.set(record.stationId, record);
  });

  if (duplicates.size > 0) {
    throw new Error(`Duplicate station identifiers found: ${Array.from(duplicates).join(", ")}`);
  }

  console.log(JSON.stringify({
    mode: apply ? "apply" : "dry-run",
    kioskDocuments: snapshot.size,
    accessRecords: records.size,
  }));
  if (!apply) return;

  let written = 0;
  for (const record of records.values()) {
    await db.runTransaction(async transaction => {
      const live = await transaction.get(db.collection('kiosks').doc(record.kioskDocId));
      if (!live.exists) return;
      const current = await buildCurrentKioskAccessRecord(transaction, db, record.kioskDocId, live.data());
      transaction.set(db.collection(KIOSK_ACCESS_COLLECTION).doc(current.stationId), {...current, updatedAt: admin.firestore.FieldValue.serverTimestamp()});
    });
    written += 1;
  }

  console.log(JSON.stringify({status: "complete", written}));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
