/* eslint-env node */
const crypto = require("node:crypto");
const {normalizedQrContext, inferSupportEntryPoint} = require("./supportQrContext");
const {ticketCallSupportNumbers} = require("./supportTelephony");
const {rentalFromVerifiedHelp, proofMatchesContext, bindVerifiedCase} = require("./supportReferenceCases");

const SUPPORT_LINES = new Set(["+19179939355", "+13655443855"]);
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BODY_LENGTH = 4000;
const CHAT_CHANNEL = "chat";

function chatError(message, status = 400) {
  return Object.assign(new Error(message), {status});
}

function sessionTicketId(token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
    throw chatError("A valid chat session is required.", 401);
  }
  return `WEB-${crypto.createHash("sha256").update(token).digest("hex")}`;
}

function chatContext(value) {
  const result = normalizedQrContext(value);
  if (!result || !SUPPORT_LINES.has(result.supportNumber)) throw chatError("Invalid support link.");
  return result;
}

function messageInput(data) {
  const body = typeof data?.body === "string" ? data.body.trim() : "";
  const clientMessageId = typeof data?.clientMessageId === "string" ? data.clientMessageId : "";
  if (!body || body.length > MAX_BODY_LENGTH) throw chatError("Enter a message up to 4,000 characters.");
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(clientMessageId)) throw chatError("A message identifier is required.");
  return {body, clientMessageId};
}

function customerChatName(value) {
  if (typeof value !== "string") return "";
  const name = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (!name || name.length > 80 || /[\p{Cc}\p{Cf}<>]/u.test(name)) throw chatError("Please enter your name (up to 80 characters).");
  return name;
}

function publicMessage(id, data) {
  return {id, direction: data.direction, channel: CHAT_CHANNEL, originBrand: ["chargerent", "chargedrops", "eventcharging"].includes(data.originBrand) ? data.originBrand : normalizedQrContext(data.qrContext)?.brand || null, body: String(data.body || ""),
    deliveryStatus: "sent", createdAtIso: data.createdAtIso || ""};
}

function publicThread(id, ticket, documents) {
  return {ok: true, ticket: ticket ? {id, displayTicketNumber: ticket.displayTicketNumber,
    status: ticket.status, customerName: ticket.customer?.name || "", qrContext: normalizedQrContext(ticket.qrContext)} : null,
  messages: documents.filter((doc) => doc.data().channel === CHAT_CHANNEL &&
    ["inbound", "outbound"].includes(doc.data().direction))
      .map((doc) => publicMessage(doc.id, doc.data())).reverse()};
}

function createSupportChatService({db, admin, notify = async () => {}, clock = () => new Date(), helpLinks = null}) {
  const timestamp = () => admin.firestore.FieldValue.serverTimestamp();
  const ticketRef = (token) => db.collection("supportTickets").doc(sessionTicketId(token));
  function assertSession(ticket) {
    if (ticket && (ticket.channel !== CHAT_CHANNEL ||
        !Number.isFinite(Date.parse(ticket.chatSessionExpiresAtIso || "")) ||
        Date.parse(ticket.chatSessionExpiresAtIso) < clock().getTime())) {
      throw chatError("This chat session has expired. Please start a new chat.", 410);
    }
  }

  async function receive(token, data, networkIdentity) {
    const ref = ticketRef(token);
    const {body, clientMessageId} = messageInput(data);
    const context = chatContext(data.context);
    const proof = helpLinks?.verify(data.supportToken);
    const verified = proofMatchesContext(proof, context) ? proof : null;
    const automaticMatch = verified ? await rentalFromVerifiedHelp(db, verified) : null;
    const now = clock();
    const messageRef = ref.collection("messages").doc(`customer-${clientMessageId}`);
    const rateId = crypto.createHash("sha256").update(`${networkIdentity}|${now.toISOString().slice(0, 13)}`).digest("hex");
    const rateRef = db.collection("supportChatRateLimits").doc(rateId);
    let duplicate = false;
    await db.runTransaction(async (tx) => {
      const [ticketSnapshot, messageSnapshot, rateSnapshot] = await Promise.all([
        tx.get(ref), tx.get(messageRef), tx.get(rateRef),
      ]);
      const ticket = ticketSnapshot.exists ? ticketSnapshot.data() : null;
      assertSession(ticket);
      const suppliedName = customerChatName(data.customerName);
      if (!ticket && !suppliedName) throw chatError("Please enter your name before starting the chat.");
      if (messageSnapshot.exists) { duplicate = true; return; }
      if (ticket && ticket.supportLine !== context.supportNumber) throw chatError("Chat support line mismatch.");
      if (ticket?.qrContext && ["brand", "stationId", "customerReference", "clientId", "cardLastFour"].some((key) =>
        (ticket.qrContext[key] || "") !== (context[key] || ""))) throw chatError("Chat link context mismatch. Open a new chat for this transaction.");
      if (ticket?.qrContext?.entryPoint && context.entryPoint && ticket.qrContext.entryPoint !== context.entryPoint) {
        throw chatError("Chat origin mismatch. Open a new chat for this support link.");
      }
      const rate = rateSnapshot.exists ? rateSnapshot.data() : {};
      if (Number(rate.count || 0) >= 1000 || (!ticket && Number(rate.cases || 0) >= 100)) {
        throw chatError("Please wait before sending more messages.", 429);
      }
      if (ticket && now.getTime() - Date.parse(ticket.lastInboundAtIso) < 800) {
        throw chatError("Please wait a moment before sending another message.", 429);
      }
      tx.set(rateRef, {count: Number(rate.count || 0) + 1, cases: Number(rate.cases || 0) + (ticket ? 0 : 1),
        expiresAt: admin.firestore.Timestamp.fromMillis(now.getTime() + 2 * 60 * 60 * 1000)});
      const originalContext = ticket?.qrContext || context;
      const recordedContext = {...originalContext, language: context.language,
        ...(originalContext.visitorCountry || context.visitorCountry ?
          {visitorCountry: originalContext.visitorCountry || context.visitorCountry} : {}),
        entryPoint: originalContext.entryPoint || context.entryPoint || inferSupportEntryPoint(originalContext)};
      const changes = {originBrand: context.brand, qrContext: recordedContext,
        message: body, unread: true, status: "in_progress",
        lastActivityAtIso: now.toISOString(), lastInboundAtIso: now.toISOString(),
        updatedAt: timestamp(), lastActivityAt: timestamp()};
      if (suppliedName && (!ticket || !ticket.customer?.name || ticket.customer.name === "Website visitor")) {
        changes.customer = {...(ticket?.customer || {}), name: suppliedName, locale: context.language};
        changes.subject = suppliedName;
      }
      if (verified && !ticket?.linkedRental?.documentId && ticket?.rentalMatchDetached !== true) {
        changes.verifiedSupportContext = verified;
        if (automaticMatch) {
          changes.linkedRental = automaticMatch.linkedRental;
          changes.needsCaseMatch = false;
          changes.qrContext = {...recordedContext, chargerId: String(automaticMatch.rental.sn || automaticMatch.rental.chargerid || context.chargerId)};
        }
      }
      if (!ticket) {
        const reference = crypto.createHash("sha256").update(ref.id).digest().readBigUInt64BE() % (36n ** 10n);
        tx.set(ref, {schemaVersion: 1, ticketNumber: ref.id,
          displayTicketNumber: `CS-${reference.toString(36).toUpperCase().padStart(10, "0")}`,
          source: CHAT_CHANNEL, channel: CHAT_CHANNEL, replyChannel: CHAT_CHANNEL,
          requestType: CHAT_CHANNEL, category: "customer_support", priority: "normal", assignedTo: "",
          subject: `Web chat${context.stationId ? ` · ${context.stationId}` : ""}`,
          supportLine: context.supportNumber, customer: {name: "Website visitor", locale: context.language},
          details: {source: "qr-help-page", entryPoint: recordedContext.entryPoint}, payment: {cardLastFour: ""},
          linkedRental: null, needsCaseMatch: true,
          chatSessionExpiresAtIso: new Date(now.getTime() + SESSION_LIFETIME_MS).toISOString(),
          createdAtIso: now.toISOString(), createdAt: timestamp(), ...changes});
      } else tx.update(ref, changes);
      if (automaticMatch && !ticket?.linkedRental?.documentId && ticket?.rentalMatchDetached !== true) {
        tx.set(ref.collection("messages").doc("verified-transaction-match"), {
          type: "system", direction: "internal", channel: "dashboard",
          body: "Transaction matched automatically from the validated checkout or receipt help link.",
          summary: "Transaction matched automatically from the help link.",
          createdAt: timestamp(), createdAtIso: now.toISOString()});
      }
      tx.set(messageRef, {type: "message", channel: CHAT_CHANNEL, direction: "inbound",
        body, originBrand: context.brand, qrContext: changes.qrContext, supportLine: context.supportNumber,
        provider: "chargerent-web", createdAt: timestamp(), createdAtIso: now.toISOString()});
    });
    if (verified && !automaticMatch) {
      const match = await rentalFromVerifiedHelp(db, verified);
      if (match) await bindVerifiedCase({db, admin, ticketId: ref.id, match, now});
    }
    if (!duplicate) {
      await notify({type: "text", destination: "messages", resourceId: ref.id, ticketId: ref.id,
        supportNumber: context.supportNumber, fallbackNumber: "+19179939355",
        title: "New support chat", body: "A customer sent a chat message."}).catch(() => {});
    }
    return {ok: true, ticketId: ref.id, messageId: messageRef.id, duplicate};
  }

  async function thread(token) {
    const ref = ticketRef(token);
    const ticket = await ref.get();
    assertSession(ticket.exists ? ticket.data() : null);
    if (!ticket.exists) return publicThread(ref.id, null, []);
    const messages = await ref.collection("messages").orderBy("createdAtIso", "desc").limit(200).get();
    return publicThread(ref.id, ticket.data(), messages.docs);
  }

  async function reply(data, authState, supportNumbers) {
    const {body, clientMessageId} = messageInput(data);
    if (!/^WEB-[a-f0-9]{64}$/.test(data.ticketId || "")) throw chatError("Invalid chat case.");
    const ref = db.collection("supportTickets").doc(data.ticketId);
    const messageRef = ref.collection("messages").doc(`staff-${clientMessageId}`);
    await db.runTransaction(async (tx) => {
      const [snapshot, messageSnapshot] = await Promise.all([tx.get(ref), tx.get(messageRef)]);
      if (!snapshot.exists || snapshot.data().channel !== CHAT_CHANNEL) throw chatError("Chat case not found.", 404);
      if (supportNumbers && !ticketCallSupportNumbers(snapshot.data()).some((n) => supportNumbers.includes(n))) {
        throw chatError("This chat is not assigned to your support lines.", 403);
      }
      if (messageSnapshot.exists) return;
      const nowIso = clock().toISOString();
      tx.set(messageRef, {type: "reply", channel: CHAT_CHANNEL, direction: "outbound", body,
        originBrand: normalizedQrContext(snapshot.data().qrContext)?.brand || null,
        qrContext: normalizedQrContext(snapshot.data().qrContext),
        supportLine: snapshot.data().supportLine, createdAt: timestamp(), createdAtIso: nowIso,
        sentBy: authState.uid, deliveryStatus: "sent"});
      tx.update(ref, {originBrand: normalizedQrContext(snapshot.data().qrContext)?.brand || null, message: body, unread: false, status: "waiting_customer",
        lastActivityAtIso: nowIso, lastActivityAt: timestamp(), updatedAt: timestamp()});
    });
    return {ok: true, ticketId: ref.id, messageId: messageRef.id};
  }

  async function watchCustomer(token, publish, fail) {
    const ref = ticketRef(token);
    const initial = await ref.get();
    assertSession(initial.exists ? initial.data() : null);
    if (!initial.exists) throw chatError("Send a message to begin this chat.", 404);
    let ticket = null;
    let documents = null;
    const emit = () => { if (ticket && documents) publish(publicThread(ref.id, ticket, documents)); };
    const stopTicket = ref.onSnapshot((snap) => {
      if (!snap.exists) return fail(chatError("Chat unavailable.", 404));
      try { assertSession(snap.data()); ticket = snap.data(); emit(); } catch (error) { fail(error); }
    }, fail);
    const stopMessages = ref.collection("messages").orderBy("createdAtIso", "desc").limit(200)
        .onSnapshot((snap) => { documents = snap.docs; emit(); }, fail);
    return () => { stopTicket(); stopMessages(); };
  }

  function watchInbox(supportNumbers, publish, fail) {
    let previous = "";
    return db.collection("supportTickets").orderBy("lastActivityAtIso", "desc").limit(300)
        .onSnapshot((snap) => {
          const allowed = snap.docs.filter((doc) => {
            const ticket = doc.data();
            return ["chat", "sms", "rcs"].includes(ticket.channel || ticket.source) &&
              (!supportNumbers || ticketCallSupportNumbers(ticket).some((n) => supportNumbers.includes(n)));
          });
          const signature = crypto.createHash("sha256").update(JSON.stringify(allowed.map((doc) => {
            const t = doc.data(); return [doc.id, t.lastActivityAtIso, t.unread, t.status, t.linkedRental?.documentId];
          }))).digest("hex");
          if (signature !== previous) { previous = signature; publish({type: "refresh"}); }
        }, fail);
  }
  return {receive, thread, reply, watchCustomer, watchInbox};
}

async function eventStream(req, res, subscribe) {
  res.set({"Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no", "Connection": "keep-alive"});
  res.flushHeaders();
  let closed = false;
  let stop = () => {};
  const publish = (data) => { if (!closed) res.write(`data: ${JSON.stringify(data)}\n\n`); };
  const close = () => { if (!closed) { closed = true; stop(); clearInterval(heartbeat); clearTimeout(expiry); res.end(); } };
  const heartbeat = setInterval(() => { if (!closed) res.write(": heartbeat\n\n"); }, 15000);
  const expiry = setTimeout(close, 240000);
  res.on("close", close);
  try {
    stop = await subscribe(publish, (error) => { publish({error: error.status === 410 ? "session-expired" : "reconnect"}); close(); });
    if (closed) stop();
  } catch (error) { publish({error: error.status === 410 ? "session-expired" : "reconnect"}); close(); }
}

function createPublicChatHandler(service) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const token = String(req.get("authorization") || "").replace(/^Bearer /, "");
      sessionTicketId(token);
      const operation = String(req.query.operation || "thread");
      if (req.method === "GET" && operation === "events") {
        // Check ownership and expiry before starting an HTTP stream.
        await service.thread(token);
        return eventStream(req, res, (publish, fail) => service.watchCustomer(token, publish, fail));
      }
      if (req.method === "GET" && operation === "thread") return res.json(await service.thread(token));
      if (req.method === "POST" && operation === "message") {
        if (!String(req.get("content-type") || "").startsWith("application/json")) throw chatError("JSON is required.", 415);
        if (Number(req.get("content-length")) > 16000) throw chatError("Message is too large.", 413);
        return res.json(await service.receive(token, req.body, req.ip || "unknown"));
      }
      res.status(405).json({ok: false, message: "Unsupported chat operation."});
    } catch (error) {
      if (res.headersSent) return res.end();
      res.status(error.status || 500).json({ok: false,
        message: error.status ? error.message : "Chat is temporarily unavailable. Please try again."});
    }
  };
}

module.exports = {createSupportChatService, createPublicChatHandler, eventStream,
  sessionTicketId, chatContext, messageInput, publicThread};
