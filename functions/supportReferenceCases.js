/* eslint-env node */
const {linkedRentalPayload, rentalStationCountry} = require("./supportMobile");

async function rentalFromVerifiedHelp(db, context) {
  if (!context || !context.stationId || !context.supportNumber) return null;
  let docs;
  if (context.rentalId) {
    const snapshot = await db.collection("rentals").doc(context.rentalId).get();
    docs = snapshot.exists ? [snapshot] : [];
  } else {
    const snapshot = await db.collection("rentals").where("customerReference", "==", context.customerReference).limit(2).get();
    docs = snapshot.docs;
  }
  if (docs.length !== 1) return null;
  const doc = docs[0], rental = doc.data() || {};
  if (String(rental.rentalStationid || "").toUpperCase() !== context.stationId ||
      context.customerReference && rental.customerReference !== context.customerReference) return null;
  const country = rentalStationCountry(rental);
  if (country && country !== context.country) return null;
  const savedClient = String(rental.clientId || rental.clientid || '').toUpperCase();
  if (context.clientId && savedClient && savedClient !== context.clientId) return null;
  return {id: doc.id, rental, linkedRental: linkedRentalPayload(doc.id, rental)};
}

function proofMatchesContext(proof, context) {
  return proof && proof.brand === context.brand && proof.stationId === context.stationId &&
    proof.supportNumber === context.supportNumber &&
    (!proof.clientId || proof.clientId === context.clientId) &&
    (!proof.customerReference || proof.customerReference === context.customerReference);
}

async function bindVerifiedCase({db, admin, ticketId, match, now = new Date()}) {
  const ref = db.collection("supportTickets").doc(ticketId);
  const timestamp = () => admin.firestore.FieldValue.serverTimestamp();
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref), ticket = snapshot.data() || {};
    if (!snapshot.exists || ticket.linkedRental?.documentId || ticket.rentalMatchDetached === true ||
        !proofMatchesContext(ticket.verifiedSupportContext, ticket.qrContext || {}) ||
        ticket.verifiedSupportContext.customerReference &&
        ticket.verifiedSupportContext.customerReference !== match.rental.customerReference) return false;
    tx.update(ref, {linkedRental: match.linkedRental, needsCaseMatch: false,
      qrContext: {...ticket.qrContext, chargerId: String(match.rental.sn ?? match.rental.chargerid ?? ticket.qrContext.chargerId ?? "")},
      updatedAt: timestamp(), updatedAtIso: now.toISOString()});
    tx.set(ref.collection("messages").doc("verified-transaction-match"), {
      type: "system", direction: "internal", channel: "dashboard",
      body: "Transaction matched automatically from the validated checkout or receipt help link.",
      summary: "Transaction matched automatically from the help link.",
      createdAt: timestamp(), createdAtIso: now.toISOString()});
    return true;
  });
}

async function matchWaitingReferenceCases({db, admin, rental}) {
  if (!/^R\d{7}$/.test(rental?.customerReference || "")) return 0;
  const cases = await db.collection("supportTickets")
      .where("verifiedSupportContext.customerReference", "==", rental.customerReference).limit(30).get();
  let matched = 0;
  for (const ticket of cases.docs) {
    const context = ticket.data()?.verifiedSupportContext;
    const match = await rentalFromVerifiedHelp(db, context);
    if (match && await bindVerifiedCase({db, admin, ticketId: ticket.id, match})) matched++;
  }
  return matched;
}

module.exports = {rentalFromVerifiedHelp, proofMatchesContext, bindVerifiedCase, matchWaitingReferenceCases};
