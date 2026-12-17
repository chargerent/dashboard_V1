/* eslint-env node */
const crypto = require("node:crypto");
const {ticketCallSupportNumbers, mobileCaseSummary} = require("./supportTelephony");

const COLLECTION = "supportCaseAttention";
const INACTIVE_DUE = "9999-12-31T23:59:59.999Z";
const ACTIVE_STATUSES = ["new", "in_progress"];
const MINUTE = 60 * 1000;

function validTicketId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(value)) {
    throw new Error("A valid support case is required.");
  }
  return value;
}

function assigned(ticket) {
  return Boolean(String(ticket?.assignedToUid || ticket?.assignedTo || "").trim());
}

function isOwner(ticket, member) {
  if (ticket.assignedToUid) return ticket.assignedToUid === member.userUid;
  const owner = String(ticket.assignedTo || "").trim().toLowerCase();
  return Boolean(owner && [member.name, member.email, member.userUid].some(value =>
    String(value || "").trim().toLowerCase() === owner));
}

function needsAttention(ticket) {
  const mobileCase = ticket && (ticket.source === "phone" || ticket.channel === "phone" ||
    ticketCallSupportNumbers(ticket).length > 0);
  return Boolean(mobileCase && ACTIVE_STATUSES.includes(ticket.status) &&
    (!assigned(ticket) || ticket.unread === true));
}

function caseEvent(ticketId, ticket) {
  const source = ticket.source || ticket.channel;
  const type = source === "phone" ? "missed_call" :
    ["chat", "sms", "rcs"].includes(source) ? "text" : "case";
  return {type, resourceId: ticketId, ticketId, destination: "cases",
    supportNumber: ticketCallSupportNumbers(ticket)[0] || "",
    title: type === "missed_call" ? "Missed support call" :
      type === "text" ? "New support message" : "New support case",
    body: "A customer needs assistance. Open the case to respond or assign it to yourself."};
}

function createSupportCaseAttention({db, admin, listRoutingStaff, eligibleRecipients, sendAlert,
  sendBadge, sendEscalation, clock = () => new Date()}) {
  const stamp = () => admin.firestore.FieldValue.serverTimestamp();

  function recipientsFor(ticket, staff, includeBackup = false) {
    const number = ticketCallSupportNumbers(ticket)[0] || "";
    const eligible = eligibleRecipients(staff, number, "+19179939355");
    if (assigned(ticket)) return eligible.filter(member => isOwner(ticket, member));
    const primary = eligible.filter(member => member.routingGroup !== "backup");
    return includeBackup || !primary.length ? eligible : primary;
  }

  async function sync(ticketId) {
    validTicketId(ticketId);
    const ticketRef = db.collection("supportTickets").doc(ticketId);
    const ref = db.collection(COLLECTION).doc(ticketId);
    return db.runTransaction(async tx => {
      const [ticketSnapshot, currentSnapshot] = await Promise.all([tx.get(ticketRef), tx.get(ref)]);
      const ticket = ticketSnapshot.exists ? ticketSnapshot.data() : null;
      const current = currentSnapshot.exists ? currentSnapshot.data() : {};
      const pending = needsAttention(ticket);
      if (!pending && !currentSnapshot.exists) return {ticket, pending: false};
      if (pending === current.pending) return {ticket, pending};
      const now = clock();
      tx.set(ref, {...current, ticketId, pending, updatedAt: stamp(),
        nextAttemptAtIso: pending ? new Date(now.getTime() + 2 * MINUTE).toISOString() : INACTIVE_DUE,
        ...(pending ? {startedAtIso: now.toISOString(), stage: 0, emailState: "", lease: ""} : {lease: ""}),
      });
      return {ticket, pending};
    });
  }

  async function counts(member, tickets) {
    const rows = tickets || (await db.collection("supportTickets")
        .where("status", "in", ACTIVE_STATUSES).get()).docs.map(doc => doc.data());
    const result = {missedCalls: 0, unreadMessages: 0, newCases: 0, total: 0};
    for (const ticket of rows) {
      if (!needsAttention(ticket)) continue;
      if (!eligibleRecipients([member], ticketCallSupportNumbers(ticket)[0] || "", "+19179939355").length) continue;
      if (assigned(ticket) && !isOwner(ticket, member)) continue;
      const type = caseEvent("badge", ticket).type;
      result[type === "missed_call" ? "missedCalls" : type === "text" ? "unreadMessages" : "newCases"]++;
      result.total++;
    }
    return result;
  }

  async function refreshBadges(staff) {
    const members = staff || await listRoutingStaff();
    const tickets = (await db.collection("supportTickets").where("status", "in", ACTIVE_STATUSES).get())
        .docs.map(doc => doc.data());
    await Promise.all(members.filter(member => member.enabled !== false && member.userUid)
        .map(async member => sendBadge(member, await counts(member, tickets))));
  }

  async function status(authState) {
    const staff = await listRoutingStaff();
    const member = staff.find(row => row.userUid === authState.uid && row.enabled !== false);
    if (!member) throw new Error("This account is not assigned to support.");
    return {ok: true, counts: await counts(member),
      reminders: {firstMinutes: 2, escalationMinutes: 5, repeatMinutes: 5,
        escalationEmail: "info@charge.rent"}};
  }

  async function claim(ticketId, authState) {
    validTicketId(ticketId);
    const staff = await listRoutingStaff();
    const member = staff.find(row => row.userUid === authState.uid && row.enabled !== false);
    if (!member) throw new Error("This account is not assigned to support.");
    const ref = db.collection("supportTickets").doc(ticketId);
    const attentionRef = db.collection(COLLECTION).doc(ticketId);
    await db.runTransaction(async tx => {
      const snapshot = await tx.get(ref);
      if (!snapshot.exists) throw new Error("Support case was not found.");
      const ticket = snapshot.data();
      if (!eligibleRecipients([member], ticketCallSupportNumbers(ticket)[0] || "", "+19179939355").length) {
        throw new Error("This case is not assigned to your support numbers.");
      }
      if (!ACTIVE_STATUSES.includes(ticket.status)) throw new Error("This case is pending or resolved.");
      if (assigned(ticket) && !isOwner(ticket, member)) throw new Error("Another staff member already owns this case.");
      if (ticket.assignedToUid === member.userUid && ticket.unread === false) return;
      const nowIso = clock().toISOString();
      tx.update(ref, {assignedTo: member.name || member.userUid, assignedToUid: member.userUid,
        assignedAtIso: nowIso, status: "in_progress", unread: false,
        updatedAt: stamp(), updatedBy: member.name || member.userUid});
      tx.set(attentionRef, {ticketId, pending: false, nextAttemptAtIso: INACTIVE_DUE, lease: ""});
      tx.set(ref.collection("messages").doc(`assignment-${crypto.randomUUID()}`), {
        type: "system", direction: "internal", channel: "mobile",
        body: `Case assigned to ${member.name || member.userUid}.`,
        authorUid: member.userUid, authorName: member.name || member.userUid,
        createdAt: stamp(), createdAtIso: nowIso});
    });
    await refreshBadges(staff);
    return status(authState);
  }

  async function caseDetails(ticketId, authState) {
    validTicketId(ticketId);
    const staff = await listRoutingStaff();
    const member = staff.find(row => row.userUid === authState.uid && row.enabled !== false);
    const snapshot = await db.collection("supportTickets").doc(ticketId).get();
    if (!snapshot.exists) throw new Error("Support case was not found.");
    const ticket = snapshot.data();
    if (!member || !eligibleRecipients([member], ticketCallSupportNumbers(ticket)[0] || "", "+19179939355").length) {
      throw new Error("This case is not assigned to your support numbers.");
    }
    return {ok: true, ticket: {...mobileCaseSummary(ticketId, ticket), qrContext: ticket.qrContext || null}};
  }

  async function processReminders() {
    const now = clock();
    const snapshot = await db.collection(COLLECTION).where("nextAttemptAtIso", "<=", now.toISOString())
        .orderBy("nextAttemptAtIso").limit(100).get();
    const staff = await listRoutingStaff();
    const result = {processed: 0, sent: 0, failed: 0, emailed: 0};
    for (const document of snapshot.docs) {
      const ref = document.ref;
      const ticketId = document.id;
      const lease = crypto.randomUUID();
      const work = await db.runTransaction(async tx => {
        const [currentSnapshot, ticketSnapshot] = await Promise.all([
          tx.get(ref), tx.get(db.collection("supportTickets").doc(ticketId)),
        ]);
        const current = currentSnapshot.data() || {};
        const ticket = ticketSnapshot.exists ? ticketSnapshot.data() : null;
        if (!current.pending || current.nextAttemptAtIso > now.toISOString()) return null;
        if (!needsAttention(ticket)) {
          tx.update(ref, {pending: false, nextAttemptAtIso: INACTIVE_DUE, lease: ""});
          return null;
        }
        const escalated = now.getTime() - Date.parse(current.startedAtIso) >= 5 * MINUTE;
        tx.update(ref, {lease, nextAttemptAtIso: new Date(now.getTime() + MINUTE).toISOString(),
          ...(escalated && !current.emailState ? {emailState: "claimed"} : {})});
        return {ticket, current, escalated, email: escalated && !current.emailState};
      });
      if (!work) continue;
      result.processed++;
      // Re-read immediately before delivery: claiming/resolving a case cancels due work.
      const latest = await db.collection("supportTickets").doc(ticketId).get();
      if (!latest.exists || !needsAttention(latest.data())) { await sync(ticketId); continue; }
      const event = {...caseEvent(ticketId, latest.data()),
        title: work.escalated ? "Support case needs attention" : "Support case reminder",
        body: "This case still needs a response or an owner. Open it to help the customer."};
      let delivery = {sent: 0, failed: 0};
      let emailState = work.current.emailState || "";
      try {
        delivery = await sendAlert(event, recipientsFor(latest.data(), staff, work.escalated));
      } catch { delivery.failed = 1; }
      if (work.email) {
        try {
          await sendEscalation({ticketId, ticket: latest.data(), to: "info@charge.rent"});
          emailState = "sent";
          result.emailed++;
        } catch {
          emailState = "needs_review";
          console.error("Support escalation email needs delivery review", {ticketId});
        }
      }
      result.sent += delivery.sent;
      result.failed += delivery.failed;
      await db.runTransaction(async tx => {
        const current = (await tx.get(ref)).data() || {};
        if (current.lease !== lease || !current.pending) return;
        const escalationAt = Date.parse(work.current.startedAtIso) + 5 * MINUTE;
        const next = delivery.failed && !delivery.sent ?
          (work.escalated ? now.getTime() + MINUTE : Math.min(now.getTime() + MINUTE, escalationAt)) :
          work.escalated ? now.getTime() + 5 * MINUTE : escalationAt;
        tx.update(ref, {stage: Number(work.current.stage || 0) + 1, lease: "", emailState,
          nextAttemptAtIso: new Date(next).toISOString(), lastAttemptAtIso: now.toISOString(),
          lastDelivery: delivery});
      });
    }
    return result;
  }

  return {sync, counts, status, claim, caseDetails, recipientsFor, refreshBadges, processReminders};
}

module.exports = {createSupportCaseAttention, needsAttention, isOwner, caseEvent, validTicketId};
