/* eslint-env node */
const {createHash, randomUUID} = require("node:crypto");
const {getAccountingCompany} = require("./accountingCompanies");
const {assertAccountingAccess} = require("./accountingAccess");
const {DEFAULT_COMPANY, normalizeInvoiceDraft} = require("./accounting");
const {snapshotInvoiceProducts} = require("./accountingProducts");
const {snapshotClient} = require("./accountingClients");
const {journal} = require("./accountingWorkspace");
const {MAX_ACTIVE_SCHEDULES, date, localDate, localHour, addDays, nextMonthlyDate, onOrAfter, normalizeSchedule, contractKey, recipientList, serializeSchedule} = require("./accountingRecurringSchedule");

const LEASE_MS = 10 * 60 * 1000;
const PENDING_EMAIL_STATES = ["queued", "preparing", "sending", "retry"];
function fail(message, code = "invalid-argument") { const error = new Error(message); error.code = code; error.safe = true; throw error; }
function recordId(value) {
  const id = String(value || "");
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) fail("Invalid recurring record ID.");
  return id;
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().filter((key) => key !== "__authToken").map((key) => [key, stable(value[key])]));
  return value;
}
const hash = (value) => createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
const ledgerLine = (accountId, debitCents, creditCents) => ({accountId, debitCents, creditCents});
const snapshotInvoice = (snap) => ({...snap.data(), id: snap.id});

function createAccountingRecurring({db, admin, mailer, clock = () => new Date(), companyId = "chargerent"}) {
  const defaults = getAccountingCompany(companyId);
  const root = db.collection("accounting").doc(companyId);
  const doc = (collection, id) => root.collection(collection).doc(recordId(id));
  const stamp = () => admin.firestore.FieldValue.serverTimestamp();
  const today = () => localDate(clock(), defaults.timezone);
  const outbox = (invoiceId) => doc("invoiceEmails", invoiceId);
  async function activeCount(transaction, exceptId = "") {
    const snapshot = await transaction.get(root.collection("recurringSchedules").where("status", "==", "active").limit(MAX_ACTIVE_SCHEDULES + 1));
    if (snapshot.docs.filter((snap) => snap.id !== exceptId).length >= MAX_ACTIVE_SCHEDULES) fail(`A maximum of ${MAX_ACTIVE_SCHEDULES} active recurring schedules is supported.`, "resource-exhausted");
  }
  function nextAfterPause(schedule) {
    let next = onOrAfter(today(), schedule.billingDay, schedule.startDate);
    if (schedule.lastInvoiceDate && next.slice(0, 7) <= schedule.lastInvoiceDate.slice(0, 7)) next = nextMonthlyDate(schedule.lastInvoiceDate, schedule.billingDay);
    if (schedule.endDate && next > schedule.endDate) fail("This lease has ended. Extend its end date before resuming.");
    return next;
  }
  async function execute(data = {}, authState = {}) {
    assertAccountingAccess(authState, companyId);
    if (data.action === "checkEmailSetup") {
      try { return {ok: true, ...await mailer.verify()}; }
      catch { fail("The billing email connection could not be verified. No email was sent. Contact the dashboard administrator.", "failed-precondition"); }
    }
    const actions = ["createSchedule", "updateSchedule", "setScheduleStatus", "retryDelivery"];
    if (!actions.includes(data.action)) fail("Unknown recurring invoice action.");
    const requestId = recordId(data.requestId);
    const fingerprint = hash(data);
    const requestRef = doc("recurringRequests", requestId);
    return db.runTransaction(async (transaction) => {
      const previous = await transaction.get(requestRef);
      if (previous.exists) {
        if (previous.data().fingerprint !== fingerprint) fail("This request ID was already used for different recurring data.");
        return {...previous.data().result, duplicate: true};
      }
      const writes = [];
      const put = (ref, value, merge = false) => writes.push({ref, value, merge});
      let result;
      if (["createSchedule", "updateSchedule"].includes(data.action)) {
        const scheduleId = data.action === "createSchedule" ? `lease_${hash(requestId).slice(0, 28)}` : recordId(data.scheduleId);
        const ref = doc("recurringSchedules", scheduleId);
        const currentSnap = await transaction.get(ref);
        const current = currentSnap.data() || {};
        if (data.action === "createSchedule" && currentSnap.exists) fail("This recurring schedule already exists.");
        if (data.action === "updateSchedule" && (!currentSnap.exists || current.version !== data.expectedVersion)) fail("This lease changed. Refresh before editing it again.");
        const normalized = normalizeSchedule(data.schedule, today(), defaults);
        if (data.action === "createSchedule" && normalized.startDate < today()) fail("Choose today or a future date for the first invoice.");
        if (current.lastInvoiceDate && (normalized.startDate !== current.startDate || normalized.billingDay !== current.billingDay)) fail("Billing dates cannot change after the first invoice. Pause this lease and create a replacement schedule.");
        const key = contractKey(normalized), keyRef = doc("recurringKeys", key);
        const keySnap = await transaction.get(keyRef);
        if (keySnap.exists && keySnap.data().scheduleId && keySnap.data().scheduleId !== scheduleId) fail("A recurring lease with this name and billing email already exists. Edit the existing lease.");
        if (normalized.status === "active" && current.status !== "active") await activeCount(transaction, scheduleId);
        const resolved = await snapshotClient({transaction, companyRef: root, draft: await snapshotInvoiceProducts({transaction, companyRef: root, draft: normalized})});
        const proposed = {...normalized, lineItems: resolved.lineItems, clientVersion: resolved.clientVersion};
        if (proposed.status === "active" && current.sourceQuickBooksTemplateId && !current.sourceQuickBooksCutoverDate) fail("QuickBooks is still scheduled to bill this lease. Complete the QuickBooks cutover before enabling it.", "failed-precondition");
        let nextInvoiceDate = current.lastInvoiceDate ? current.nextInvoiceDate : normalized.startDate;
        if (normalized.status === "active" && current.status && current.status !== "active") nextInvoiceDate = nextAfterPause({...current, ...proposed});
        const status = proposed.endDate && nextInvoiceDate > proposed.endDate ? "completed" : proposed.status;
        const value = {...current, ...proposed, status, nextInvoiceDate, contractKey: key, version: (current.version || 0) + 1, createdAt: current.createdAt || stamp(), updatedAt: stamp(), updatedByUid: authState.uid};
        put(ref, value);
        put(keyRef, {scheduleId, updatedAt: stamp()});
        if (current.contractKey && current.contractKey !== key) put(doc("recurringKeys", current.contractKey), {scheduleId: "", releasedAt: stamp()});
        result = {schedule: serializeSchedule(scheduleId, value)};
      } else if (data.action === "setScheduleStatus") {
        const ref = doc("recurringSchedules", data.scheduleId);
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists || snapshot.data().version !== data.expectedVersion) fail("This lease changed. Refresh before updating it again.");
        if (!["active", "paused"].includes(data.status)) fail("Choose active or paused.");
        const current = snapshot.data();
        if (data.status === "active" && current.sourceQuickBooksTemplateId && !current.sourceQuickBooksCutoverDate) fail("QuickBooks is still scheduled to bill this lease. Complete the QuickBooks cutover before enabling it.", "failed-precondition");
        if (data.status === "active" && current.status !== "active") await activeCount(transaction, snapshot.id);
        const value = {...current, status: data.status, nextInvoiceDate: data.status === "active" && current.status !== "active" ? nextAfterPause(current) : current.nextInvoiceDate, version: current.version + 1, updatedAt: stamp(), updatedByUid: authState.uid};
        put(ref, value); result = {schedule: serializeSchedule(snapshot.id, value)};
      } else {
        const ref = outbox(data.emailId);
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists) fail("Invoice email was not found.");
        const email = snapshot.data();
        const invoiceSnap = await transaction.get(doc("invoices", email.invoiceId));
        if (!invoiceSnap.exists || invoiceSnap.data().status === "void") fail("A void or missing invoice cannot be emailed.");
        if (!["failed", "delivery_unknown"].includes(email.status)) fail("Only failed or unconfirmed emails can be retried.");
        if (email.status === "delivery_unknown" && data.confirmedNotSent !== true) fail("Check the sender mailbox first, then confirm that this invoice was not sent before retrying.");
        const toEmails = recipientList(data.to || email.toEmails || email.to);
        const ccEmails = recipientList(data.cc ?? email.ccEmails, false).filter((address) => !toEmails.includes(address));
        const to = toEmails.join(", ");
        put(ref, {status: "queued", to, toEmails, ccEmails, attempts: 0, nextAttemptAt: 0, leaseExpiresAt: 0, attemptToken: "", lastError: "", updatedAt: stamp()}, true);
        put(doc("invoices", email.invoiceId), {emailDelivery: {status: "queued", to, cc: ccEmails.join(", "), attempts: 0, lastError: ""}}, true);
        result = {invoiceId: email.invoiceId, queued: true};
      }
      for (const write of writes) transaction.set(write.ref, write.value, {merge: write.merge});
      const response = {ok: true, ...result};
      transaction.set(requestRef, {fingerprint, result: response, createdAt: stamp(), actorUid: authState.uid});
      transaction.set(doc("auditEvents", `recurring_${hash(requestId).slice(0, 40)}`), {action: data.action, result: response, createdAt: stamp(), actorUid: authState.uid});
      return response;
    });
  }

  async function generateCycle(scheduleId) {
    const scheduleRef = doc("recurringSchedules", scheduleId);
    return db.runTransaction(async (transaction) => {
      const [scheduleSnap, companySnap] = await Promise.all([transaction.get(scheduleRef), transaction.get(root)]);
      if (!scheduleSnap.exists) return {created: false};
      const schedule = scheduleSnap.data(), company = companySnap.data() || {};
      if (schedule.status !== "active" || schedule.nextInvoiceDate > today()) return {created: false};
      if (schedule.sourceQuickBooksTemplateId && !schedule.sourceQuickBooksCutoverDate) fail("QuickBooks cutover is not confirmed for this lease.", "failed-precondition");
      const issueDate = date(schedule.nextInvoiceDate);
      if (schedule.endDate && issueDate > schedule.endDate) {
        transaction.set(scheduleRef, {status: "completed", updatedAt: stamp(), version: schedule.version + 1}, {merge: true}); return {created: false};
      }
      const cycle = issueDate.slice(0, 7).replace("-", "");
      const invoiceId = `recurring_${scheduleId}_${cycle}`;
      const invoiceRef = doc("invoices", invoiceId), emailRef = outbox(invoiceId), journalRef = doc("journalEntries", `issue_${invoiceId}`);
      const invoiceSnap = await transaction.get(invoiceRef);
      const next = nextMonthlyDate(issueDate, schedule.billingDay);
      if (invoiceSnap.exists) {
        if (invoiceSnap.data().recurringScheduleId !== scheduleId) fail("Recurring invoice identity mismatch.");
        transaction.set(scheduleRef, {nextInvoiceDate: next, lastInvoiceId: invoiceId, lastInvoiceNumber: invoiceSnap.data().invoiceNumber, lastInvoiceDate: issueDate, lastError: "", version: schedule.version + 1, updatedAt: stamp()}, {merge: true});
        return {created: false, duplicate: true};
      }
      if (company.lockedThrough && issueDate <= company.lockedThrough) fail(`Billing date ${issueDate} is in a locked accounting period. Review this lease before billing.`, "failed-precondition");
      const end = addDays(next, -1);
      const draft = normalizeInvoiceDraft({...schedule, issueDate, dueDate: addDays(issueDate, schedule.termsDays), paymentTerms: schedule.termsDays ? `Net ${schedule.termsDays}` : "Due on receipt", notes: [schedule.notes, `Monthly lease period: ${issueDate} to ${end}.`].filter(Boolean).join("\n")}, defaults.baseCurrency);
      const sequence = company.nextInvoiceNumber == null ? DEFAULT_COMPANY.startingInvoiceNumber : company.nextInvoiceNumber;
      if (!Number.isSafeInteger(sequence) || sequence < DEFAULT_COMPANY.startingInvoiceNumber) fail("Invoice numbering is invalid.");
      const toEmails = schedule.toEmails || [draft.customerEmail], ccEmails = schedule.ccEmails || [];
      const invoice = {...draft, id: invoiceId, invoiceNumber: String(sequence), invoiceSequence: sequence, status: "issued", recurringScheduleId: scheduleId, recurringPeriod: cycle, leasePeriodStart: issueDate, leasePeriodEnd: end, billingRecipients: {to: toEmails, cc: ccEmails}, emailDelivery: {status: "queued", to: toEmails.join(", "), cc: ccEmails.join(", "), attempts: 0, lastError: ""}, createdAt: stamp(), updatedAt: stamp(), issuedAt: stamp(), createdByService: "accounting-recurring-worker"};
      const entry = journal({entryDate: issueDate, description: `Invoice #${sequence}: ${draft.customerName}`, invoiceId, lines: [ledgerLine("accounts_receivable", draft.totalCents, 0), ledgerLine("service_income", 0, draft.subtotalCents), ledgerLine("sales_tax_payable", 0, draft.taxCents)]});
      transaction.set(invoiceRef, invoice);
      transaction.set(journalRef, {...entry, createdAt: stamp(), createdByService: "accounting-recurring-worker"});
      transaction.set(emailRef, {invoiceId, scheduleId, to: toEmails.join(", "), toEmails, ccEmails, status: "queued", attempts: 0, nextAttemptAt: 0, leaseExpiresAt: 0, attemptToken: "", createdAt: stamp(), updatedAt: stamp()});
      transaction.set(root, {configured: true, legalName: defaults.legalName, baseCurrency: defaults.baseCurrency, timezone: defaults.timezone, invoiceTaxMode: "per_invoice", nextInvoiceNumber: sequence + 1, updatedAt: stamp(), createdAt: company.createdAt || stamp()}, {merge: true});
      transaction.set(scheduleRef, {nextInvoiceDate: next, lastInvoiceId: invoiceId, lastInvoiceNumber: String(sequence), lastInvoiceDate: issueDate, lastEmailStatus: "queued", lastError: "", status: schedule.endDate && next > schedule.endDate ? "completed" : "active", version: schedule.version + 1, lastCheckedAt: stamp(), updatedAt: stamp()}, {merge: true});
      transaction.set(doc("auditEvents", `recurring_invoice_${invoiceId}`), {action: "recurring.invoiceIssued", scheduleId, invoiceId, invoiceNumber: String(sequence), createdAt: stamp(), actorService: "accounting-recurring-worker"});
      return {created: true, invoiceId};
    });
  }
  async function scheduleError(scheduleId, message) {
    return db.runTransaction(async (transaction) => {
      const ref = doc("recurringSchedules", scheduleId), snap = await transaction.get(ref);
      if (snap.exists) transaction.set(ref, {lastError: message, lastCheckedAt: stamp()}, {merge: true});
    });
  }
  async function claimEmail(emailId) {
    return db.runTransaction(async (transaction) => {
      const ref = outbox(emailId), emailSnap = await transaction.get(ref);
      if (!emailSnap.exists) return null;
      const email = emailSnap.data(), now = clock().getTime();
      const [invoiceSnap, scheduleSnap] = await Promise.all([transaction.get(doc("invoices", email.invoiceId)), transaction.get(doc("recurringSchedules", email.scheduleId))]);
      if (!PENDING_EMAIL_STATES.includes(email.status)) return null;
      if (email.status === "sending" && email.leaseExpiresAt <= now) {
        const delivery = {status: "delivery_unknown", to: email.to, cc: (email.ccEmails || []).join(", "), attempts: email.attempts, lastError: "The send result was not confirmed. Check the sender mailbox before retrying."};
        transaction.set(ref, {...delivery, updatedAt: stamp()}, {merge: true});
        transaction.set(doc("invoices", email.invoiceId), {emailDelivery: delivery}, {merge: true});
        if (scheduleSnap.exists && scheduleSnap.data().lastInvoiceId === email.invoiceId) transaction.set(doc("recurringSchedules", email.scheduleId), {lastEmailStatus: delivery.status, lastError: delivery.lastError}, {merge: true});
        return null;
      }
      if (["preparing", "sending"].includes(email.status) && email.leaseExpiresAt > now) return null;
      if (!invoiceSnap.exists || invoiceSnap.data().status === "void") { transaction.set(ref, {status: "cancelled", updatedAt: stamp()}, {merge: true}); return null; }
      if (!scheduleSnap.exists || scheduleSnap.data().status === "paused" || (email.nextAttemptAt || 0) > now) return null;
      if ((email.attempts || 0) >= 3) { transaction.set(ref, {status: "failed", updatedAt: stamp()}, {merge: true}); return null; }
      const token = randomUUID();
      transaction.set(ref, {status: "preparing", attemptToken: token, attempts: (email.attempts || 0) + 1, leaseExpiresAt: now + LEASE_MS, updatedAt: stamp()}, {merge: true});
      return {emailId, token, attempts: (email.attempts || 0) + 1, invoice: {...snapshotInvoice(invoiceSnap), deliveryToEmails: email.toEmails || recipientList(email.to), deliveryCCEmails: email.ccEmails || []}, scheduleId: email.scheduleId};
    });
  }
  async function markSending(claim) {
    return db.runTransaction(async (transaction) => {
      const ref = outbox(claim.emailId), snap = await transaction.get(ref);
      const [invoice, schedule] = await Promise.all([transaction.get(doc("invoices", claim.invoice.id)), transaction.get(doc("recurringSchedules", claim.scheduleId))]);
      if (!snap.exists || snap.data().attemptToken !== claim.token || snap.data().status !== "preparing") return false;
      if (!invoice.exists || invoice.data().status === "void" || !schedule.exists || schedule.data().status === "paused") {
        transaction.set(ref, {status: invoice.data()?.status === "void" ? "cancelled" : "queued", leaseExpiresAt: 0, attemptToken: "", attempts: Math.max(0, claim.attempts - 1)}, {merge: true}); return false;
      }
      transaction.set(ref, {status: "sending", leaseExpiresAt: clock().getTime() + LEASE_MS, updatedAt: stamp()}, {merge: true}); return true;
    });
  }
  async function finishEmail(claim, {status, messageId = "", message = ""}) {
    return db.runTransaction(async (transaction) => {
      const ref = outbox(claim.emailId), snapshot = await transaction.get(ref);
      const scheduleRef = doc("recurringSchedules", claim.scheduleId), schedule = await transaction.get(scheduleRef);
      if (!snapshot.exists || snapshot.data().attemptToken !== claim.token || snapshot.data().status === "sent") return;
      const delivery = {status, to: claim.invoice.deliveryToEmails.join(", "), cc: claim.invoice.deliveryCCEmails.join(", "), attempts: claim.attempts, messageId, lastError: message, ...(status === "sent" ? {sentAt: stamp()} : {})};
      transaction.set(ref, {...delivery, nextAttemptAt: status === "retry" ? clock().getTime() + 60 * 60 * 1000 : 0, leaseExpiresAt: 0, updatedAt: stamp()}, {merge: true});
      transaction.set(doc("invoices", claim.invoice.id), {emailDelivery: delivery, updatedAt: stamp()}, {merge: true});
      if (schedule.exists && schedule.data().lastInvoiceId === claim.invoice.id) transaction.set(scheduleRef, {lastEmailStatus: status, lastError: message, ...(status === "sent" ? {lastSentAt: stamp()} : {})}, {merge: true});
      transaction.set(doc("auditEvents", `invoice_email_${hash([claim.emailId, claim.token]).slice(0, 40)}`), {action: "invoice.emailDelivery", invoiceId: claim.invoice.id, scheduleId: claim.scheduleId, status, attempts: claim.attempts, messageId, createdAt: stamp(), actorService: "accounting-recurring-worker"});
    });
  }
  async function deliverEmail(emailId) {
    const claim = await claimEmail(emailId);
    if (!claim) return {sent: false};
    let prepared;
    try { prepared = await mailer.prepare(claim.invoice); }
    catch {
      const status = claim.attempts < 3 ? "retry" : "failed";
      await finishEmail(claim, {status, message: "The email could not be prepared or the billing sender could not be verified. No send was attempted."}); return {sent: false, attempted: true, status};
    }
    if (!await markSending(claim)) return {sent: false};
    try {
      const result = await prepared.send();
      await finishEmail(claim, {status: "sent", messageId: result.messageId});
      return {sent: true, attempted: true};
    } catch (error) {
      const status = error.definitelyNotSent === true ? (claim.attempts < 3 ? "retry" : "failed") : "delivery_unknown";
      await finishEmail(claim, {status, message: status === "delivery_unknown" ? "The send result was not confirmed. Check the sender mailbox before retrying." : "The recipient was not accepted. Check the billing address and email setup."});
      return {sent: false, attempted: true, status};
    }
  }
  async function runDue() {
    const now = clock(), deadline = now.getTime() + 7 * 60 * 1000;
    if (localHour(now, defaults.timezone) < 9) return {created: 0, sent: 0, beforeBillingTime: true};
    const active = await root.collection("recurringSchedules").where("status", "==", "active").limit(MAX_ACTIVE_SCHEDULES + 1).get();
    if (active.docs.length > MAX_ACTIVE_SCHEDULES) fail("Recurring billing exceeds its supported active schedule limit.", "resource-exhausted");
    const due = active.docs.filter((snap) => snap.data().nextInvoiceDate <= today()).sort((a, b) => a.data().nextInvoiceDate.localeCompare(b.data().nextInvoiceDate)).slice(0, 50);
    const summary = {created: 0, sent: 0, errors: 0, needsReview: 0};
    for (const snap of due) {
      if (clock().getTime() >= deadline) break;
      try { if ((await generateCycle(snap.id)).created) summary.created++; }
      catch (error) { summary.errors++; await scheduleError(snap.id, error.safe ? error.message : "This lease could not be billed. Review the schedule before the next run."); }
    }
    const pending = await root.collection("invoiceEmails").where("status", "in", PENDING_EMAIL_STATES).limit(501).get();
    if (pending.docs.length > 500) fail("The invoice email queue needs administrator review.", "resource-exhausted");
    const candidates = pending.docs.filter((snap) => (snap.data().nextAttemptAt || 0) <= clock().getTime()).sort((a, b) => (a.data().nextAttemptAt || 0) - (b.data().nextAttemptAt || 0));
    let attempted = 0;
    for (const email of candidates) {
      if (clock().getTime() >= deadline) break;
      const result = await deliverEmail(email.id);
      if (result.attempted) attempted++;
      if (result.sent) summary.sent++;
      if (["failed", "delivery_unknown"].includes(result.status)) summary.needsReview++;
      if (attempted >= 50) break;
    }
    return summary;
  }
  return {execute, runDue, generateCycle, deliverEmail};
}
module.exports = {createAccountingRecurring, PENDING_EMAIL_STATES};
