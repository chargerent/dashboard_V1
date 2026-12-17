const {supportRentalState, physicalReturnTime} = require('./supportRentalClose');
/* eslint-env node */
const {createSupportSnippetService} = require("./supportSnippets");
const crypto = require("node:crypto");

const {normalizeSupportNumbers, ticketCallSupportNumbers} = require("./supportTelephony");
const {normalizedQrContext} = require("./supportQrContext");

const ACTIVE_TICKET_STATUSES = new Set(["new", "in_progress", "waiting_customer"]);
const CANADIAN_AREA_CODES = new Set([
  "204", "226", "236", "249", "250", "257", "263", "289", "306", "343",
  "354", "365", "367", "368", "382", "403", "416", "418", "428", "431",
  "437", "438", "450", "468", "474", "506", "514", "519", "548", "579",
  "581", "584", "587", "604", "613", "639", "647", "672", "683", "705",
  "709", "742", "753", "778", "780", "782", "807", "819", "825", "867",
  "873", "879", "902", "905",
]);

function cleanText(value, maxLength = 1000) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function cleanIdentifier(value, maxLength = 200) {
  if (value === null || value === undefined) return "";
  return String(value).trim().slice(0, maxLength);
}

function cleanDocumentId(value, label) {
  const id = cleanText(value, 200);
  if (!id || id.includes("/")) throw new Error(`${label} ID is invalid.`);
  return id;
}

function normalizeLastFour(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!/^\d{4}$/.test(digits)) throw new Error("Enter the last four digits of the card used.");
  return digits;
}

function normalizeRentalReference(value) {
  let reference = cleanIdentifier(value, 32).toUpperCase();
  if (/^\d{7}$/.test(reference)) reference = "R" + reference;
  if (!/^R\d{7}$/.test(reference)) throw new Error("Enter a reference such as R0001234.");
  return reference;
}

function normalizeChargerId(value) {
  const chargerId = cleanIdentifier(value, 40).toUpperCase();
  if (!/^[A-Z0-9_-]{4,40}$/.test(chargerId)) {
    throw new Error("Enter a valid charger ID.");
  }
  return chargerId;
}

function normalizeStationId(value) {
  const id = cleanIdentifier(value, 64).toUpperCase();
  if (!/^[A-Z0-9_-]{1,64}$/.test(id)) throw new Error("Enter a valid station ID.");
  return id;
}

function chargerKey(value) {
  const id = cleanIdentifier(value, 120).toUpperCase();
  return /^\d+$/.test(id) ? id.replace(/^0+(?=\d)/, "") : id;
}

function rentalChargerId(rental = {}) {
  return cleanIdentifier(rental.sn ?? rental.chargerid, 40).toUpperCase();
}

function normalizedSupportScope(value) {
  return value === undefined || value === null ? null : normalizeSupportNumbers(value);
}

function supportNumberCountry(value) {
  const digits = cleanIdentifier(value, 40).replace(/\D/g, "");
  if (digits.startsWith("33")) return "FR";
  if (digits.startsWith("1") && digits.length >= 4) {
    return CANADIAN_AREA_CODES.has(digits.slice(1, 4)) ? "CA" : "US";
  }
  return "";
}

function rentalStationCountry(rental = {}) {
  const stationId = cleanIdentifier(rental.rentalStationid, 80).toUpperCase();
  if (stationId.startsWith("CA")) return "CA";
  if (stationId.startsWith("FR")) return "FR";
  if (stationId.startsWith("US")) return "US";
  if (["US", "CA", "FR"].includes(rental.stripeAccountCountry)) return rental.stripeAccountCountry;
  return "";
}

function ticketSupportCountry(ticket = {}) {
  const details = ticket.details && typeof ticket.details === "object" ? ticket.details : {};
  const supportNumber = cleanIdentifier(
      details.twilioSupportNumber || details.twilioSupportAddress ||
      ticketCallSupportNumbers(ticket)[0],
      40,
  );
  return supportNumberCountry(supportNumber);
}

function ticketRentalCountry(ticket = {}, rental = {}) {
  // A visitor can be abroad. Phone routing must not change a QR rental lookup.
  const qr = ticket.qrContext;
  if ((ticket.channel || ticket.source) === "chat" && qr) {
    const stationCountry = rentalStationCountry({rentalStationid: qr.stationId});
    if (stationCountry) return stationCountry;
    const matchesReference = qr.customerReference && qr.customerReference === rental.customerReference;
    const matchesCharger = qr.chargerId && chargerKey(qr.chargerId) === chargerKey(rentalChargerId(rental));
    if (matchesReference || matchesCharger) return rentalStationCountry(rental) || ticketSupportCountry(ticket);
  }
  return ticketSupportCountry(ticket);
}

function ticketMatchesSupportScope(ticket = {}, scope = null) {
  return scope === null || ticketCallSupportNumbers(ticket)
      .some((number) => scope.includes(number));
}

function messageMatchesSupportScope(message = {}, scope = null) {
  if (scope === null) return true;
  if (message.channel === "chat") return scope.includes(message.supportLine);
  const direction = cleanText(message.direction, 20).toLowerCase();
  const address = direction === "outbound" ? message.from : message.to;
  try {
    return normalizeSupportNumbers(address).some((number) => scope.includes(number));
  } catch {
    return false;
  }
}

function isoString(value) {
  if (!value) return "";
  if (typeof value === "string") return cleanText(value, 80);
  if (value instanceof Date) return value.toISOString();
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (Number.isFinite(Number(value._seconds ?? value.seconds))) {
    return new Date(Number(value._seconds ?? value.seconds) * 1000).toISOString();
  }
  return "";
}

function finiteNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function mobileRentalChargeAmount(rental = {}) {
  const status = cleanText(rental.status, 80).toLowerCase().replace(/[\s-]+/g, "_");
  if (!["returned", "refunded", "purchased"].includes(status)) return null;
  return finiteNumber(rental.totalCharged ?? rental.buyprice);
}

function rentalActivityIso(rental = {}) {
  return isoString(
      rental.returnTime || rental.rentalTime || rental.rentedAt ||
      rental.createdAt || rental.updatedAt,
  );
}

function rentalChronologyMillis(rental = {}) {
  const value = isoString(
      rental.rentalTime || rental.rentedAt || rental.createdAt || rental.updatedAt,
  );
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? millis : 0;
}

function mobileRentalSummary(id, rental = {}, station = {}) {
  return {
    id,
    customerReference: cleanIdentifier(rental.customerReference, 20),
    detachAllowed: rentalDetachAllowed(rental),
    orderId: cleanIdentifier(
        rental.orderid || rental.rawid || rental.transactionid ||
        rental.transactionId || rental.paymentSessionId || id,
        200,
    ),
    transactionId: cleanIdentifier(
        rental.transactionid || rental.transactionId || rental.paymentSessionId ||
        rental.rawid || rental.orderid,
        200,
    ),
    cardLastFour: String(rental.card_last4 ?? "").replace(/\D/g, "").slice(-4),
    chargerId: cleanIdentifier(rental.sn || rental.chargerid, 120),
    stationId: cleanIdentifier(rental.rentalStationid, 80),
    location: cleanText(
        rental.rentalLocation || rental.rentalPlace || station.info?.location || station.info?.place,
        180,
    ),
    rentalTime: isoString(rental.rentalTime || rental.rentedAt || rental.createdAt),
    returnTime: isoString(physicalReturnTime(rental)),
    status: cleanText(supportRentalState(rental), 80),
    totalCharged: ['closing','payment_review'].includes(supportRentalState(rental)) ? null : mobileRentalChargeAmount(rental),
    symbol: cleanText(rental.symbol, 8) || "$",
    refundStatus: cleanText(rental.refundStatus || rental.refund_status, 80),
    refundAmount: finiteNumber(rental.refundAmount),
    refundDate: isoString(rental.refundDate),
    gateway: cleanText(rental.gateway || station.hardware?.gateway, 80),
    billingOwner: cleanText(rental.billingOwner, 80),
    activityAtIso: rentalActivityIso(rental),
  };
}

function rentalDetachAllowed(rental = {}) {
  const status = cleanText(rental.status, 80).toLowerCase();
  const refund = cleanText(rental.refundStatus || rental.refund_status, 80).toLowerCase();
  return status !== "refunded" && rental.refundCompleted !== true &&
    !(Number(rental.refundAmount) > 0) && !(Number(rental.totalRefunded) > 0) &&
    !(Number(rental.stripeRefund?.refundedCents) > 0) && !rental.stripeRefund?.activeRequestId &&
    !["approved", "cancelled", "refunded", "partially-refunded", "partially_refunded", "succeeded", "success", "1",
      "pending", "processing", "accepted", "sent", "2"].includes(refund);
}

function linkedRentalPayload(id, rental = {}) {
  const summary = mobileRentalSummary(id, rental);
  return {
    documentId: id,
    rawid: cleanIdentifier(rental.rawid, 200),
    orderid: cleanIdentifier(rental.orderid, 200),
    transactionid: cleanIdentifier(rental.transactionid || rental.transactionId, 200),
    cardLastFour: summary.cardLastFour,
    chargerId: summary.chargerId,
    rentalStationid: summary.stationId,
    rentalLocation: summary.location,
    rentalTime: summary.rentalTime,
    returnStationid: cleanText(rental.returnStationid || rental.returnStationId, 80),
    returnTime: summary.returnTime,
    status: summary.status,
    refundStatus: summary.refundStatus,
    refundDate: summary.refundDate,
    totalCharged: summary.totalCharged,
    refundAmount: summary.refundAmount,
    symbol: summary.symbol,
    chargerLocation: null,
  };
}

function mobileConversationSummary(id, ticket = {}) {
  const customer = ticket.customer && typeof ticket.customer === "object" ? ticket.customer : {};
  return {
    id,
    displayTicketNumber: cleanText(ticket.displayTicketNumber || ticket.ticketNumber || id, 120),
    subject: cleanText(ticket.subject, 300) || "Customer text",
    status: cleanText(ticket.status, 40) || "new",
    customerName: cleanText(customer.name, 160),
    customerPhone: cleanText(customer.phoneE164 || customer.phone, 40),
    lastMessage: cleanText(ticket.message, 1000),
    unread: ticket.unread === true,
    lastActivityAtIso: cleanText(ticket.lastActivityAtIso || ticket.updatedAtIso, 80),
    qrContext: normalizedQrContext(ticket.qrContext),
    originBrand: normalizedQrContext(ticket.qrContext)?.brand || (["chargerent", "chargedrops", "eventcharging"].includes(ticket.originBrand) ? ticket.originBrand : null),
    channel: cleanText(ticket.channel || ticket.source, 20),
  };
}

function mobileTextMessage(id, message = {}) {
  return {
    id,
    originBrand: normalizedQrContext(message.qrContext)?.brand || (["chargerent", "chargedrops", "eventcharging"].includes(message.originBrand) ? message.originBrand : null),
    direction: cleanText(message.direction, 20) || "inbound",
    channel: cleanText(message.providerChannel || message.channel, 20) || "sms",
    body: cleanText(message.body, 12000),
    buttonText: cleanText(message.buttonText, 200),
    buttonPayload: cleanText(message.buttonPayload, 500),
    deliveryStatus: cleanText(message.deliveryStatus || message.providerStatus, 40),
    createdAtIso: cleanText(message.createdAtIso, 80) || isoString(message.createdAt),
  };
}

function normalizeMessagingConfig(value = {}) {
  const messagingServiceSid = cleanText(value.messagingServiceSid, 80);
  const rcsEnabled = value.rcsEnabled === true && /^MG[a-fA-F0-9]{32}$/.test(messagingServiceSid);
  const templates = Array.isArray(value.richTemplates) ? value.richTemplates
      .map((template) => ({
        id: cleanText(template?.id, 120),
        name: cleanText(template?.name, 120),
        description: cleanText(template?.description, 300),
        contentSid: cleanText(template?.contentSid, 80),
      }))
      .filter((template) => template.id && template.name && /^HX[a-fA-F0-9]{32}$/.test(template.contentSid)) : [];
  return {
    brandName: cleanText(value.brandName, 120) || "Chargerent",
    logoConfigured: value.logoConfigured === true,
    messagingServiceSid,
    rcsEnabled,
    senderStatus: cleanText(value.senderStatus, 80) || "setup_required",
    templates,
  };
}

function createSupportMobileService({db, admin, ticketService, telephonyService, clock = () => new Date()}) {
  if (!db || !admin || !ticketService || !telephonyService) {
    throw new Error("Support mobile dependencies are required.");
  }
  const serverTimestamp = () => admin.firestore.FieldValue.serverTimestamp();

  async function getTicket(ticketId) {
    const id = cleanDocumentId(ticketId, "Support case");
    const ref = db.collection("supportTickets").doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw new Error("Support case was not found.");
    return {id, ref, ticket: snapshot.data() || {}};
  }

  async function messagingConfig() {
    const snapshot = await db.collection("supportTelephonyConfig").doc("messaging").get();
    return normalizeMessagingConfig(snapshot.exists ? snapshot.data() || {} : {});
  }

  const snippets = createSupportSnippetService({db, admin, clock});

  async function messagingCapabilities(data = {}, authState = {}, supportNumbers = undefined) {
    if (["list_snippets", "save_snippet", "delete_snippet"].includes(data.action)) return snippets.run(data, authState, supportNumbers);
    const config = await messagingConfig();
    return {
      ok: true,
      rentalCloseEnabled: true,
      brandName: config.brandName,
      logoConfigured: config.logoConfigured,
      rcsEnabled: config.rcsEnabled,
      senderStatus: config.senderStatus,
      templates: config.templates.map(({id, name, description}) => ({id, name, description})),
    };
  }

  async function searchRentals(data = {}, authState = {}) {
    if (data.action === "linked") return getLinkedRental(data);
    if (data.action === "chat_transactions") return chatTransactions(data, authState);
    const {id: ticketId, ref: ticketRef, ticket} = await getTicket(data.ticketId);
    if (ticket.qrContext?.customerReference && data.manualSearch !== true) {
      return {...await chatTransactions({...data, cursor: undefined}, authState), searchMode: "customer_reference", cardLastFour: ""};
    }
    if (ticket.linkedRental?.documentId) return getLinkedRental(data);
    const searchMode = cleanText(data.searchMode, 40) || "card_last_four";
    if (!["charger_id", "station_id", "card_last_four", "customer_reference"].includes(searchMode)) throw new Error("Choose a rental search mode.");
    const cardLastFour = searchMode === "card_last_four" ?
      normalizeLastFour(data.cardLastFour) : "";
    const chargerId = searchMode === "charger_id" ? normalizeChargerId(data.chargerId) : "";
    const stationId = searchMode === "station_id" ? normalizeStationId(data.stationId) : "";
    const customerReference = searchMode === "customer_reference" ? normalizeRentalReference(data.customerReference) : "";
    const supportCountry = ticketRentalCountry(ticket);
    if (!supportCountry) {
      throw new Error("This case does not identify the country of the support number dialed.");
    }
    const stationCountry = rentalStationCountry({rentalStationid: stationId});
    if (stationId && stationCountry && stationCountry !== supportCountry) {
      throw new Error("This station is not in the country of the case support line.");
    }
    const queries = searchMode === "customer_reference" ? [["customerReference", customerReference]] : searchMode === "station_id" ? [["rentalStationid", stationId]] : searchMode === "charger_id" ? [
      ["sn", chargerId],
      ["chargerid", chargerId],
      ...(/^\d+$/.test(chargerId) && Number.isSafeInteger(Number(chargerId)) ? [
        ["sn", Number(chargerId)],
        ["chargerid", Number(chargerId)],
      ] : []),
    ] : [
      ["card_last4", cardLastFour],
      ["card_last4", Number(cardLastFour)],
    ];
    let cursor = null;
    if (data.cursor) {
      cursor = await db.collection("rentals").doc(cleanDocumentId(data.cursor, "Cursor rental")).get();
      if (!cursor.exists || rentalStationCountry(cursor.data()) !== ticketRentalCountry(ticket, cursor.data())) throw new Error("The transaction cursor is unavailable.");
      const row = cursor.data();
      const inSearch = searchMode === "customer_reference" ? row.customerReference === customerReference : searchMode === "station_id" ? normalizeStationId(row.rentalStationid) === stationId :
        searchMode === "charger_id" ? chargerKey(rentalChargerId(row)) === chargerKey(chargerId) :
        String(row.card_last4 ?? "").replace(/\D/g, "").slice(-4) === cardLastFour;
      if (!inSearch && ticket.linkedRental?.documentId !== cursor.id) throw new Error("The transaction cursor does not match this lookup.");
    }
    const snapshots = await Promise.all(queries.map(([field, value]) => {
      let query = db.collection("rentals").where(field, "==", value);
      if (searchMode === "station_id") {
        query = query.orderBy("rentalTime", "desc");
        if (cursor) query = query.startAfter(cursor);
        query = query.limit(11);
      }
      return query.get();
    }));
    const matches = new Map();
    for (const snapshot of snapshots) {
      for (const document of snapshot.docs) matches.set(document.id, document.data() || {});
    }
    const compare = (left, right) => rentalChronologyMillis(right[1]) - rentalChronologyMillis(left[1]) ||
      Buffer.compare(Buffer.from(right[0]), Buffer.from(left[0]));
    const ordered = [...matches]
        .filter(([, rental]) => rentalStationCountry(rental) === ticketRentalCountry(ticket, rental))
        .filter(([, rental]) => !ticket.qrContext?.customerReference || rental.customerReference === ticket.qrContext.customerReference)
        .filter((row) => !cursor || searchMode === "station_id" || compare(row, [cursor.id, cursor.data()]) > 0)
        .sort(compare);
    const candidates = ordered.slice(0, 10);
    const stationIds = [...new Set(candidates
        .map(([, rental]) => cleanText(rental.rentalStationid, 80))
        .filter(Boolean))];
    const stationSnapshots = await Promise.all(stationIds.map((stationId) => db.collection("kiosks")
        .where("stationid", "==", stationId)
        .limit(1)
        .get()));
    const stations = new Map();
    stationSnapshots.forEach((snapshot, index) => {
      if (snapshot.docs[0]) stations.set(stationIds[index], snapshot.docs[0].data() || {});
    });
    const rentals = candidates.map(([id, rental]) => mobileRentalSummary(
        id,
        rental,
        stations.get(cleanText(rental.rentalStationid, 80)) || {},
    ));
    const nowIso = clock().toISOString();
    if (data.recordSearch !== false) await ticketRef.set({
      ...(searchMode === "card_last_four" ? {
        payment: {...(ticket.payment || {}), cardLastFour},
      } : {}),
      details: {
        ...(ticket.details || {}),
        rentalSearchMode: searchMode,
        ...(cardLastFour ? {cardLastFour} : {}),
        ...(chargerId ? {chargerId} : {}),
        ...(stationId ? {stationId} : {}),
        ...(customerReference ? {customerReference} : {}),
      },
      needsCaseMatch: !ticket.linkedRental?.documentId,
      updatedAt: serverTimestamp(),
      lastActivityAt: serverTimestamp(),
      lastActivityAtIso: nowIso,
      updatedBy: cleanText(
          authState.profile?.displayName || authState.profile?.username || authState.uid,
          160,
      ),
    }, {merge: true});
    return {ok: true, ticketId, searchMode, cardLastFour, chargerId, stationId, customerReference, rentals,
      nextCursor: ordered.length > 10 ? candidates.at(-1)[0] : null};
  }

  async function chatTransactions(data, authState) {
    const {id: ticketId, ref, ticket} = await getTicket(data.ticketId);
    const reference = cleanIdentifier(ticket.qrContext?.customerReference, 20);
    const country = ticketSupportCountry(ticket);
    if (!country) throw new Error("This case does not identify its support country.");
    if (ticket.linkedRental?.documentId) {
      const linked = (await getLinkedRental({ticketId})).rentals;
      return {ok: true, ticketId, rentals: linked, linkedRentalId: linked[0]?.id || null,
        reference: reference || null, referenceLocked: !!reference, startingAtLinked: true, nextCursor: null};
    }
    if (reference) {
      if (!/^R\d{7}$/.test(reference)) throw new Error("The transaction reference is invalid.");
      const found = await db.collection("rentals").where("customerReference", "==", reference).limit(2).get();
      const match = found.docs.length === 1 ? found.docs[0] : null;
      const row = match?.data();
      const client = cleanIdentifier(row?.clientId || row?.clientid).toUpperCase();
      const context = ticket.qrContext;
      const valid = row && rentalStationCountry(row) === ticketRentalCountry(ticket, row) &&
        (!context.stationId || cleanIdentifier(row.rentalStationid).toUpperCase() === context.stationId.toUpperCase()) &&
        (!context.clientId || !client || context.clientId === client) &&
        (!ticket.verifiedSupportContext?.rentalId || ticket.verifiedSupportContext.rentalId === match.id);
      if (valid) {
        await db.runTransaction(async (tx) => {
          const snapshot = await tx.get(ref), current = snapshot.data() || {};
          if (!snapshot.exists || current.qrContext?.customerReference !== reference || current.rentalMatchDetached === true ||
              current.linkedRental?.documentId === match.id) return;
          const now = clock().toISOString();
          tx.update(ref, {linkedRental: linkedRentalPayload(match.id, row), needsCaseMatch: false,
            updatedAt: serverTimestamp(), updatedBy: cleanText(authState.uid, 160)});
          tx.set(ref.collection("messages").doc(crypto.randomUUID()), {
            type: "system", direction: "internal", channel: "dashboard",
            body: `Rental matched to reference ${reference}.`, authorUid: cleanText(authState.uid, 160),
            createdAt: serverTimestamp(), createdAtIso: now});
        });
      }
      const current = (await ref.get()).data();
      return {ok: true, ticketId, rentals: valid ? [mobileRentalSummary(match.id, row)] : [],
        linkedRentalId: valid && current.linkedRental?.documentId === match.id ? match.id : null,
        reference, referenceLocked: true, startingAtLinked: false, nextCursor: null};
    }
    const context = ticket.qrContext || {};
    const mode = context.chargerId ? "charger_id" : context.stationId ? "station_id" : null;
    const linked = (await getLinkedRental({ticketId})).rentals[0];
    if (linked) {
      return {ok: true, ticketId, rentals: [linked], linkedRentalId: linked.id, referenceLocked: false,
        startingAtLinked: true, nextCursor: null};
    }
    if (!mode) return {ok: true, ticketId, rentals: [], linkedRentalId: linked?.id || null,
      referenceLocked: false, startingAtLinked: false, nextCursor: null};
    const page = await searchRentals({ticketId, searchMode: mode, chargerId: context.chargerId,
      stationId: context.stationId, cursor: data.cursor, recordSearch: false}, authState);
    return {...page, linkedRentalId: linked?.id || null, referenceLocked: false, startingAtLinked: false};
  }

  async function detachRental(data, authState) {
    const {id: ticketId, ref} = await getTicket(data.ticketId);
    const rentalId = cleanDocumentId(data.rentalId, "Rental");
    await db.runTransaction(async (tx) => {
      const [snapshot, rentalSnapshot] = await Promise.all([tx.get(ref), tx.get(db.collection("rentals").doc(rentalId))]);
      const ticket = snapshot.data() || {};
      if (!snapshot.exists) throw new Error("Support case was not found.");
      if (!ticket.linkedRental?.documentId && ticket.rentalMatchDetached === true) return;
      if (ticket.linkedRental?.documentId !== rentalId) throw new Error("The attached transaction changed. Refresh the case before detaching.");
      if (!rentalSnapshot.exists) throw new Error("The transaction is unavailable. Refresh the case.");
      if (!rentalDetachAllowed(rentalSnapshot.data())) throw new Error("A refunded transaction or a refund in progress must stay attached to its case.");
      const now = clock().toISOString();
      tx.update(ref, {linkedRental: null, needsCaseMatch: true, rentalMatchDetached: true,
        updatedAt: serverTimestamp(), lastActivityAt: serverTimestamp(), lastActivityAtIso: now,
        updatedBy: cleanText(authState.uid, 160)});
      tx.set(ref.collection("messages").doc(crypto.randomUUID()), {type: "system", direction: "internal", channel: "dashboard",
        body: "Rental detached from the case.", authorUid: cleanText(authState.uid, 160),
        createdAt: serverTimestamp(), createdAtIso: now});
    });
    return {ok: true, ticketId};
  }

  async function getLinkedRental(data = {}) {
    const {id: ticketId, ticket} = await getTicket(data.ticketId);
    const id = ticket.linkedRental?.documentId;
    let rentals = [];
    if (id) {
      const snapshot = await db.collection("rentals").doc(cleanDocumentId(id, "Rental")).get();
      if (snapshot.exists) {
        const rental = snapshot.data() || {};
        if (!ticketRentalCountry(ticket, rental) || rentalStationCountry(rental) !== ticketRentalCountry(ticket, rental)) {
          throw new Error("The linked rental does not match the case support country.");
        }
        if (ticket.qrContext?.customerReference && rental.customerReference !== ticket.qrContext.customerReference) {
          throw new Error("The linked transaction does not match the case reference.");
        }
        rentals = [mobileRentalSummary(id, rental)];
      }
    }
    return {ok: true, ticketId, searchMode: "linked", cardLastFour: "", rentals};
  }

  async function matchRental(data = {}, authState = {}) {
    if (data.action === "detach") return detachRental(data, authState);
    const {id: ticketId, ref: ticketRef, ticket} = await getTicket(data.ticketId);
    const rentalId = cleanDocumentId(data.rentalId, "Rental");
    const rentalSnapshot = await db.collection("rentals").doc(rentalId).get();
    if (!rentalSnapshot.exists) throw new Error("Rental was not found.");
    const rental = rentalSnapshot.data() || {};
    const context = ticket.qrContext || {};
    const qrLookup = data.scope === "qr";
    const searchMode = qrLookup && context.chargerId ? "charger_id" : qrLookup && context.stationId ? "station_id" :
      ticket.details?.rentalSearchMode || "card_last_four";
    if (context.customerReference) {
      if (rental.customerReference !== context.customerReference) throw new Error("Only the transaction with this case reference can be attached.");
      if (ticket.verifiedSupportContext?.rentalId && ticket.verifiedSupportContext.rentalId !== rentalId) throw new Error("This transaction does not match the verified help link.");
      const client = cleanIdentifier(rental.clientId || rental.clientid).toUpperCase();
      if (context.clientId && client && context.clientId !== client) throw new Error("This reference does not match the case client.");
      const found = await db.collection("rentals").where("customerReference", "==", context.customerReference).limit(2).get();
      if (found.docs.length !== 1 || found.docs[0].id !== rentalId) throw new Error("This reference does not identify a unique transaction.");
      if (context.stationId && normalizeStationId(rental.rentalStationid) !== normalizeStationId(context.stationId)) {
        throw new Error("This reference does not match the QR station.");
      }
    } else if (searchMode === "customer_reference") {
      if (rental.customerReference !== normalizeRentalReference(ticket.details?.customerReference)) {
        throw new Error("This rental does not match the reference searched on the case.");
      }
    } else if (searchMode === "charger_id") {
      const searchedChargerId = normalizeChargerId(qrLookup ? context.chargerId : ticket.details?.chargerId);
      if (chargerKey(rentalChargerId(rental)) !== chargerKey(searchedChargerId)) {
        throw new Error("This rental does not match the charger ID saved on the case.");
      }
    } else if (searchMode === "station_id") {
      if (normalizeStationId(rental.rentalStationid) !== normalizeStationId(qrLookup ? context.stationId : ticket.details?.stationId)) {
        throw new Error("This rental does not match the station ID saved on the case.");
      }
    } else {
      const searchedLastFour = normalizeLastFour(
          ticket.payment?.cardLastFour || ticket.details?.cardLastFour,
      );
      if (String(rental.card_last4 ?? "").replace(/\D/g, "").slice(-4) !== searchedLastFour) {
        throw new Error("This rental does not match the card last four saved on the case.");
      }
    }
    const supportCountry = ticketRentalCountry(ticket, rental);
    if (!supportCountry || rentalStationCountry(rental) !== supportCountry) {
      throw new Error("This rental is not from a kiosk in the country of the support number dialed.");
    }
    let attachedRental = rental;
    await db.runTransaction(async (tx) => {
      const [currentSnapshot, currentRental] = await Promise.all([tx.get(ticketRef), tx.get(rentalSnapshot.ref || db.collection("rentals").doc(rentalId))]);
      const current = currentSnapshot.data() || {};
      if (!currentSnapshot.exists || !currentRental.exists) throw new Error("The case or transaction is unavailable.");
      if (current.linkedRental?.documentId && current.linkedRental.documentId !== rentalId) {
        throw new Error("Detach the current transaction before attaching another one.");
      }
      const lookup = (value) => JSON.stringify([value.qrContext, value.details?.rentalSearchMode, value.details?.chargerId,
        value.details?.stationId, value.details?.customerReference, value.payment?.cardLastFour, value.details?.cardLastFour]);
      if (lookup(current) !== lookup(ticket)) throw new Error("The case lookup changed. Refresh before attaching.");
      attachedRental = currentRental.data();
      if (!context.customerReference && searchMode === "customer_reference" &&
          attachedRental.customerReference !== normalizeRentalReference(current.details?.customerReference)) {
        throw new Error("The rental reference changed. Search again before attaching.");
      }
      if (ticketRentalCountry(current, attachedRental) !== rentalStationCountry(attachedRental)) throw new Error("This transaction does not match the case rental country.");
      if (current.linkedRental?.documentId === rentalId) return;
      const now = clock().toISOString();
      const authorName = cleanText(authState.profile?.displayName || authState.profile?.username || authState.uid, 160);
      tx.update(ticketRef, {linkedRental: linkedRentalPayload(rentalId, attachedRental), needsCaseMatch: false, rentalMatchDetached: false,
        updatedAt: serverTimestamp(), lastActivityAt: serverTimestamp(), lastActivityAtIso: now, updatedBy: authorName});
      tx.set(ticketRef.collection("messages").doc(crypto.randomUUID()), {type: "system", direction: "internal", channel: "dashboard",
        body: "Rental linked", summary: "Rental linked", authorUid: cleanText(authState.uid, 160), authorName,
        createdAt: serverTimestamp(), createdAtIso: now});
    });
    return {ok: true, ticketId, rental: mobileRentalSummary(rentalId, attachedRental)};
  }

  async function listTextConversations(requestedLimit = 100, supportNumbers = undefined) {
    const parsedLimit = Number(requestedLimit);
    const resultLimit = Number.isFinite(parsedLimit) ?
      Math.min(150, Math.max(1, Math.floor(parsedLimit))) : 100;
    const snapshot = await db.collection("supportTickets")
        .orderBy("lastActivityAtIso", "desc")
        .limit(300)
        .get();
    const scope = normalizedSupportScope(supportNumbers);
    return snapshot.docs
        .map((document) => ({
          conversation: mobileConversationSummary(document.id, document.data() || {}),
          ticket: document.data() || {},
        }))
        .filter(({conversation}) => conversation.customerPhone || conversation.channel === "chat")
        .filter(({ticket}) => ["sms", "rcs", "chat"].includes(ticket.source) ||
          ["sms", "rcs", "chat"].includes(ticket.channel))
        .filter(({ticket}) => ticketMatchesSupportScope(ticket, scope))
        .map(({conversation}) => scope === null ? conversation : {
          ...conversation,
          lastMessage: "",
        })
        .slice(0, resultLimit);
  }

  async function listTextMessages(data = {}, supportNumbers = undefined) {
    await telephonyService.assertCaseAccess(data.ticketId, supportNumbers);
    const {id, ref, ticket} = await getTicket(data.ticketId);
    const customerPhone = cleanText(ticket.customer?.phoneE164 || ticket.customer?.phone, 40);
    const isChat = ticket.channel === "chat";
    if (!customerPhone && !isChat) throw new Error("This support case does not have a customer phone number.");
    const parsedLimit = Number(data.limit);
    const resultLimit = Number.isFinite(parsedLimit) ?
      Math.min(300, Math.max(1, Math.floor(parsedLimit))) : 200;
    const snapshot = await ref.collection("messages")
        .orderBy("createdAtIso", isChat ? "desc" : "asc")
        .limit(resultLimit)
        .get();
    const messages = snapshot.docs
        .map((document) => ({id: document.id, data: document.data() || {}}))
        .filter(({data: message}) => ["sms", "rcs", "chat"].includes(message.channel))
        .filter(({data: message}) => messageMatchesSupportScope(message, normalizedSupportScope(supportNumbers)))
        .map(({id: messageId, data: message}) => mobileTextMessage(messageId, message));
    if (isChat) messages.reverse();
    if (ticket.unread === true) {
      await ref.set({unread: false, updatedAt: serverTimestamp()}, {merge: true});
    }
    return {
      ok: true,
      conversation: mobileConversationSummary(id, {...ticket, unread: false}),
      messages,
    };
  }

  async function sendText(data = {}, authState = {}, options = {}) {
    await telephonyService.assertCaseAccess(data.ticketId, options.supportNumbers);
    const config = await messagingConfig();
    const templateId = cleanText(data.templateId, 120);
    const richTemplate = templateId ? config.templates.find((template) => template.id === templateId) : null;
    if (templateId && (!config.rcsEnabled || !richTemplate)) {
      throw new Error("Branded RCS messaging is not ready for that template.");
    }
    return telephonyService.sendSmsReply(data, authState, {
      ...options,
      messagingServiceSid: config.rcsEnabled ? config.messagingServiceSid : "",
      richTemplate,
    });
  }

  return {
    listTextConversations,
    listTextMessages,
    matchRental,
    messagingCapabilities,
    searchRentals,
    sendText,
  };
}

module.exports = {
  ACTIVE_TICKET_STATUSES,
  createSupportMobileService,
  linkedRentalPayload,
  mobileConversationSummary,
  mobileRentalChargeAmount,
  mobileRentalSummary,
  mobileTextMessage,
  normalizeMessagingConfig,
  normalizeChargerId,
  normalizeLastFour,
  rentalChargerId,
  rentalChronologyMillis,
  rentalStationCountry,
  messageMatchesSupportScope,
  supportNumberCountry,
  ticketSupportCountry,
  ticketMatchesSupportScope,
};
