/* eslint-env node */
const {createHash, randomUUID} = require("node:crypto");
const {getAccountingCompany} = require("./accountingCompanies");
const {assertAccountingAccess} = require("./accountingAccess");
const {date, localDate, addDays} = require("./accountingRecurringSchedule");
const {PROVIDER} = require("./accountingStripeBank");
const hash = (value) => createHash("sha256").update(String(value)).digest("hex");
const LEASE_MS = 10 * 60 * 1000, MAX_RECORDS = 2000, MAX_CONNECTIONS = 10;
const repairCodes = new Set(["ACCOUNT_INACTIVE"]);
function fail(message, code = "invalid-argument") { const error = new Error(message); error.code = code; error.safe = true; throw error; }
function recordId(value) { const id = String(value || ""); if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) fail("Invalid bank connection request."); return id; }
function short(value, max = 240) { return String(value || "").trim().replace(/\s+/g, " ").slice(0, max); }
function stamp(value) { return value?.toDate ? value.toDate().toISOString() : value || null; }
function serializeBankConnection(id, value) {
  return {id, provider: value.provider || PROVIDER, institutionName: short(value.institutionName || "Connected bank", 120), status: value.status, accounts: (value.accounts || []).map(({key, name, mask, subtype, bankAccountId, syncAfterDate}) => ({key, name, mask, subtype, bankAccountId: bankAccountId || "", syncAfterDate: syncAfterDate || ""})), lastSyncedAt: stamp(value.lastSyncedAt), lastError: short(value.lastError), lastSync: value.lastSync || null};
}
function providerAccounts(accounts = []) {
  return accounts.filter((account) => account.livemode && account.status === "active" && account.category === "cash" && ["checking", "savings"].includes(account.subcategory) && account.permissions?.includes("transactions")).map((account) => ({key: hash(account.id).slice(0, 32), accountId: account.id, name: short(account.display_name || account.institution_name || "Bank account", 120), institutionName: short(account.institution_name || "Connected bank", 120), mask: /^\d{1,4}$/.test(account.last4 || "") ? account.last4 : "", subtype: account.subcategory}));
}
function normalizedTransaction(value, account, currency = "USD") {
  const amountCents = value.amountCents;
  if (!Number.isSafeInteger(amountCents) || Math.abs(amountCents) > 1000000000000 || value.iso_currency_code !== currency) fail("A bank transaction has an unsupported amount or currency.", "failed-precondition");
  const postedDate = date(value.date, "Bank posting date"), description = short(value.merchant_name || value.name || "Bank transaction");
  return {bankAccountId: account.bankAccountId, postedDate, description, amountCents};
}

function createAccountingBankFeed({db, admin, provider, clock = () => new Date(), companyId = "chargerent"}) {
  const company = getAccountingCompany(companyId);
  const root = db.collection("accounting").doc(companyId), now = () => clock().getTime(), today = () => localDate(clock(), company.timezone);
  const ref = (collection, id) => root.collection(collection).doc(recordId(id));
  const timestamp = () => admin.firestore.FieldValue.serverTimestamp();
  const secretRef = (id) => ref("bankConnectionSecrets", id);
  async function connections() { const result = await root.collection("bankConnections").limit(MAX_RECORDS + 1).get(); if (result.docs.length > MAX_RECORDS) fail("The bank connection history needs pagination before continuing.", "resource-exhausted"); return result.docs; }
  async function status() { return {...await provider.status(), connections: (await connections()).map((doc) => serializeBankConnection(doc.id, doc.data()))}; }
  async function ownedSession(sessionId, authState) {
    const operation = (await ref("bankLinkRequests", recordId(sessionId)).get()).data();
    if (!operation || operation.actorUid !== authState.uid) fail("This bank sign-in session does not belong to this user.", "permission-denied");
    return operation;
  }
  async function createSession(data, authState) {
    const requestId = recordId(data.requestId), keyRef = ref("bankLinkRequestKeys", requestId), existing = (await keyRef.get()).data();
    if (existing) {await ownedSession(existing.sessionId, authState); const value = await provider.retrieveSession(existing.sessionId); return {sessionId: value.sessionId, clientSecret: value.clientSecret, publishableKey: value.publishableKey};}
    if ((await connections()).filter((item) => item.data().status !== "disconnected").length >= MAX_CONNECTIONS) fail("A maximum of ten bank connections is supported.");
    const session = await provider.createSession(requestId);
    await db.runTransaction(async (tx) => {
      const existing = await tx.get(keyRef);
      if (existing.exists && existing.data().sessionId !== session.sessionId) fail("Bank sign-in request changed.");
      tx.set(keyRef, {sessionId: session.sessionId, actorUid: authState.uid, createdAt: timestamp()});
      tx.set(ref("bankLinkRequests", session.sessionId), {sessionId: session.sessionId, actorUid: authState.uid, createdAt: timestamp()});
    });
    return session;
  }
  async function completeSession(data, authState) {
    const sessionId = recordId(data.sessionId), operation = await ownedSession(sessionId, authState);
    if (operation.completed) return {connectionId: operation.connectionId, duplicate: true};
    const session = await provider.retrieveSession(sessionId), accounts = providerAccounts(session.accounts);
    if (accounts.length !== 1) fail("Select one USD checking or savings account with transaction sharing enabled.");
    const account = accounts[0], connectionId = `stripe_bank_${hash(account.accountId).slice(0, 32)}`;
    await db.runTransaction(async (tx) => {
      const [publicSnap, privateSnap, requestSnap] = await Promise.all([tx.get(ref("bankConnections", connectionId)), tx.get(secretRef(connectionId)), tx.get(ref("bankLinkRequests", sessionId))]);
      const current = publicSnap.data() || {}, secret = privateSnap.data() || {};
      if (requestSnap.data()?.completed) return;
      if (secret.leaseExpiresAt > now()) fail("Bank syncing is in progress. Try completing this connection again shortly.");
      const previous = current.status === "disconnected" ? {} : (current.accounts || []).find((item) => item.key === account.key) || {};
      const publicAccount = {key: account.key, name: account.name, mask: account.mask, subtype: account.subtype, bankAccountId: previous.bankAccountId || "", syncAfterDate: previous.syncAfterDate || ""};
      tx.set(secretRef(connectionId), {accountId: account.accountId, accounts, cursor: secret.cursor || "", leaseToken: "", leaseExpiresAt: 0, disconnected: false, updatedAt: timestamp()}, {merge: true});
      tx.set(ref("bankConnections", connectionId), {provider: PROVIDER, institutionName: account.institutionName, accounts: [publicAccount], accountCount: 1, status: publicAccount.bankAccountId ? "connected" : "setup_required", lastError: "", updatedAt: timestamp(), createdAt: current.createdAt || timestamp()}, {merge: true});
      tx.set(ref("bankLinkRequests", sessionId), {completed: true, connectionId, updatedAt: timestamp()}, {merge: true});
      tx.set(ref("auditEvents", `bank_connect_${hash(sessionId).slice(0, 40)}`), {action: "bankFeed.authorized", connectionId, actorUid: authState.uid, createdAt: timestamp()});
    });
    return {connectionId};
  }
  async function bind(data, authState) {
    const connectionId = recordId(data.connectionId), accountKey = recordId(data.accountKey), bankAccountId = recordId(data.bankAccountId), syncAfterDate = date(data.syncAfterDate);
    if (syncAfterDate > today() || syncAfterDate < addDays(today(), -179)) fail("Choose a bank statement date within the last 179 days.");
    await db.runTransaction(async (tx) => {
      const [publicSnap, privateSnap, bankSnap, allConnections, rows] = await Promise.all([tx.get(ref("bankConnections", connectionId)), tx.get(secretRef(connectionId)), tx.get(ref("bankAccounts", bankAccountId)), tx.get(root.collection("bankConnections").limit(MAX_RECORDS + 1)), tx.get(root.collection("bankTransactions").where("bankAccountId", "==", bankAccountId).limit(MAX_RECORDS + 1))]);
      const current = publicSnap.data(), secret = privateSnap.data(), bank = bankSnap.data();
      if (!current || current.status === "disconnected" || !secret?.accountId || !bank) fail("Choose an available connection and ledger bank account.");
      if (secret.leaseExpiresAt > now()) fail("Bank syncing is in progress. Try again shortly.", "failed-precondition");
      const account = current.accounts.find((item) => item.key === accountKey);
      if (!account || account.bankAccountId) fail("This bank account is already assigned or unavailable.");
      if (allConnections.docs.some((snap) => snap.data().status !== "disconnected" && (snap.data().accounts || []).some((item) => item.bankAccountId === bankAccountId))) fail("This ledger bank account already has an active feed.");
      if (syncAfterDate < bank.openingDate || syncAfterDate < bank.reconciledThrough) fail("Sync must start after the opening statement and latest reconciliation.");
      if (rows.docs.length > MAX_RECORDS) fail("The bank history exceeds this view's capacity.");
      const csvDates = rows.docs.map((snap) => snap.data().postedDate);
      if (csvDates.some((value) => value > syncAfterDate)) fail("Existing bank history overlaps this feed. Choose a sync start date at or after the last imported transaction.");
      const accounts = current.accounts.map((item) => item.key === accountKey ? {...item, bankAccountId, syncAfterDate} : item);
      tx.set(ref("bankConnections", connectionId), {accounts, status: "connected", updatedAt: timestamp()}, {merge: true});
      tx.set(secretRef(connectionId), {cursor: "", updatedAt: timestamp()}, {merge: true});
      tx.set(ref("auditEvents", `bank_bind_${hash(connectionId+accountKey).slice(0, 40)}`), {action: "bankFeed.accountAssigned", connectionId, accountKey, bankAccountId, syncAfterDate, actorUid: authState.uid, createdAt: timestamp()});
    });
    return {connectionId};
  }
  async function claim(connectionId) {
    return db.runTransaction(async (tx) => {
      const [publicSnap, privateSnap] = await Promise.all([tx.get(ref("bankConnections", connectionId)), tx.get(secretRef(connectionId))]);
      const value = publicSnap.data(), secret = privateSnap.data();
      if (!value || value.status !== "connected" || !secret?.accountId || secret.leaseExpiresAt > now() || !value.accounts.some((item) => item.bankAccountId)) return null;
      const token = randomUUID();
      tx.set(secretRef(connectionId), {leaseToken: token, leaseExpiresAt: now()+LEASE_MS}, {merge: true});
      return {...secret, connection: value, leaseToken: token};
    });
  }
  async function fetchChanges(secret) { return provider.changes(secret.accountId, secret.cursor || ""); }
  async function applyChunk(connectionId, leaseToken, changes) {
    return db.runTransaction(async (tx) => {
      const [publicSnap, privateSnap, companySnap, bankSnaps, rows] = await Promise.all([tx.get(ref("bankConnections", connectionId)), tx.get(secretRef(connectionId)), tx.get(root), tx.get(root.collection("bankAccounts").limit(MAX_RECORDS+1)), tx.get(root.collection("bankTransactions").limit(MAX_RECORDS+1))]);
      const connection = publicSnap.data(), secret = privateSnap.data(), company = companySnap.data() || {};
      if (secret?.leaseToken !== leaseToken || connection?.status !== "connected") fail("This bank sync was superseded.", "aborted");
      if (rows.docs.length > MAX_RECORDS) fail("The transaction view is full. Pagination is required before syncing more history.", "resource-exhausted");
      const existing = new Map(rows.docs.map((snap) => [snap.id, snap.data()])), banks = new Map(bankSnaps.docs.map((snap) => [snap.id, snap.data()]));
      const writes = [], summary = {added: 0, updated: 0, removed: 0, needsReview: 0}; let count = rows.docs.length;
      for (const change of changes) {
        const value = change.value;
        if (typeof value.transaction_id !== "string" || value.transaction_id.length > 200) fail("The bank returned an invalid transaction ID.", "unavailable");
        const transactionId = `stripe_${hash(connectionId+":"+value.transaction_id).slice(0, 48)}`, old = existing.get(transactionId);
        const providerAccount = secret.accounts.find((item) => item.accountId === value.account_id);
        const account = providerAccount && connection.accounts.find((item) => item.key === providerAccount.key && item.bankAccountId);
        if (!account && !old) continue;
        let incoming = null;
        if (change.kind !== "removed" && account && !value.pending) incoming = normalizedTransaction(value, account, company.baseCurrency);
        if (incoming && incoming.postedDate > today()) fail("A bank posting date is in the future. Sync will retry after that date.", "failed-precondition");
        const eligible = incoming && incoming.amountCents && incoming.postedDate > account.syncAfterDate;
        if (!old && !eligible) continue;
        const bank = banks.get(incoming?.bankAccountId || old?.bankAccountId);
        if (!bank) fail("A mapped ledger bank account is missing.", "failed-precondition");
        const sameMoney = old && eligible && old.amountCents === incoming.amountCents && old.postedDate === incoming.postedDate;
        if (old && old.status === "posted") {
          if (sameMoney) continue;
          writes.push({ref: ref("bankFeedIssues", transactionId), value: {connectionId, bankAccountId: old.bankAccountId, transactionId, status: "open", originalDate: old.postedDate, originalAmountCents: old.amountCents, proposedDate: eligible ? incoming.postedDate : null, proposedAmountCents: eligible ? incoming.amountCents : null, message: "An already-reviewed bank transaction changed or was removed. Review its ledger treatment before reconciliation.", updatedAt: timestamp()}}); summary.needsReview++; continue;
        }
        if (eligible && (incoming.postedDate <= bank.reconciledThrough || company.lockedThrough && incoming.postedDate <= company.lockedThrough)) {
          writes.push({ref: ref("bankFeedIssues", transactionId), value: {connectionId, bankAccountId: incoming.bankAccountId, transactionId, status: "open", originalDate: old?.postedDate || incoming.postedDate, originalAmountCents: old?.amountCents || 0, proposedDate: incoming.postedDate, proposedAmountCents: incoming.amountCents, message: "A bank transaction arrived in a reconciled or locked period. Review it before making a ledger adjustment.", updatedAt: timestamp()}}); summary.needsReview++; continue;
        }
        if (!eligible) {
          if (old && ["pending", "excluded"].includes(old.status)) {writes.push({ref: ref("bankTransactions", transactionId), value: {...old, status: "removed", removedBySourceAt: timestamp()}}); summary.removed++;}
          continue;
        }
        if (!old && ++count > MAX_RECORDS) fail("The transaction view is full. Pagination is required before syncing more history.", "resource-exhausted");
        if (old && old.status === "pending" && sameMoney && old.description === incoming.description) continue;
        writes.push({ref: ref("bankTransactions", transactionId), value: {...incoming, source: PROVIDER, bankConnectionId: connectionId, status: "pending", createdAt: old?.createdAt || timestamp(), updatedAt: timestamp()}});
        summary[old ? "updated" : "added"]++;
      }
      for (const write of writes) tx.set(write.ref, write.value);
      tx.set(secretRef(connectionId), {leaseExpiresAt: now()+LEASE_MS}, {merge: true});
      return summary;
    });
  }
  async function sync(connectionId) {
    connectionId = recordId(connectionId);
    const secret = await claim(connectionId);
    if (!secret) return {connectionId, busyOrUnassigned: true};
    try {
      const delta = await fetchChanges(secret), summary = {added: 0, updated: 0, removed: 0, needsReview: 0};
      for (let offset = 0; offset < delta.changes.length; offset += 100) {
        const result = await applyChunk(connectionId, secret.leaseToken, delta.changes.slice(offset, offset+100));
        for (const key of Object.keys(summary)) summary[key] += result[key];
      }
      await db.runTransaction(async (tx) => {
        const current = (await tx.get(secretRef(connectionId))).data();
        if (current?.leaseToken !== secret.leaseToken) fail("This bank sync was superseded.", "aborted");
        tx.set(secretRef(connectionId), {cursor: delta.cursor, leaseToken: "", leaseExpiresAt: 0}, {merge: true});
        tx.set(ref("bankConnections", connectionId), {...(delta.waiting ? {} : {lastSyncedAt: timestamp()}), lastCheckedAt: timestamp(), lastSync: {...summary, waiting: Boolean(delta.waiting)}, lastError: "", updatedAt: timestamp()}, {merge: true});
        tx.set(ref("auditEvents", `bank_sync_${randomUUID()}`), {action: "bankFeed.synced", connectionId, summary, actorService: "accounting-bank-feed", createdAt: timestamp()});
      });
      return {connectionId, ...summary, waiting: Boolean(delta.waiting)};
    } catch (error) {
      await db.runTransaction(async (tx) => {
        const current = (await tx.get(secretRef(connectionId))).data();
        if (current?.leaseToken !== secret.leaseToken) return;
        tx.set(secretRef(connectionId), {leaseToken: "", leaseExpiresAt: 0}, {merge: true});
        tx.set(ref("bankConnections", connectionId), {status: repairCodes.has(error.providerCode) ? "needs_reconnect" : "connected", lastError: error.safe ? error.message : "The bank could not be synced. Try again shortly.", updatedAt: timestamp()}, {merge: true});
      });
      throw error.safe ? error : Object.assign(new Error("Bank sync could not finish. It can be retried safely."), {safe: true, code: "unavailable"});
    }
  }
  async function disconnect(data, authState) {
    const connectionId = recordId(data.connectionId);
    if (data.confirmed !== true) fail("Confirm disconnecting this bank first.");
    const secret = (await secretRef(connectionId).get()).data();
    if (!secret?.accountId) return {connectionId, disconnected: true};
    if (secret.leaseExpiresAt > now()) fail("Wait for the current bank sync to finish before disconnecting.");
    await provider.disconnect(secret.accountId);
    await db.runTransaction(async (tx) => {
      await tx.get(secretRef(connectionId));
      tx.set(secretRef(connectionId), {disconnected: true, leaseToken: "", leaseExpiresAt: 0, revokedAt: timestamp()}, {merge: true});
      tx.set(ref("bankConnections", connectionId), {status: "disconnected", lastError: "", updatedAt: timestamp()}, {merge: true});
      tx.set(ref("auditEvents", `bank_disconnect_${randomUUID()}`), {action: "bankFeed.disconnected", connectionId, actorUid: authState.uid, createdAt: timestamp()});
    });
    return {connectionId, disconnected: true};
  }
  async function execute(data = {}, authState = {}) {
    assertAccountingAccess(authState, companyId);
    switch (data.action) {
      case "getStatus": return status();
      case "configureProvider": return provider.configure(data, authState);
      case "createSession": return createSession(data, authState);
      case "resumeSession": {await ownedSession(recordId(data.sessionId), authState); const value = await provider.retrieveSession(data.sessionId); return {sessionId: value.sessionId, clientSecret: value.clientSecret, publishableKey: value.publishableKey};}
      case "completeSession": return completeSession(data, authState);
      case "bindAccount": return bind(data, authState);
      case "syncNow": return sync(data.connectionId);
      case "disconnect": return disconnect(data, authState);
      default: fail("Unknown bank feed action.");
    }
  }
  async function runScheduled() {
    if (!(await provider.status()).ready) return {configured: false, synced: 0, errors: 0};
    let synced = 0, errors = 0; const began = now();
    for (const snap of await connections()) {
      if (now()-began > 360000) break;
      if (snap.data().status !== "connected") continue;
      try { const result = await sync(snap.id); if (!result.busyOrUnassigned) synced++; } catch { errors++; }
    }
    return {configured: true, synced, errors};
  }
  return {execute, runScheduled, sync};
}
module.exports = {createAccountingBankFeed, serializeBankConnection, providerAccounts, normalizedTransaction};
