/* eslint-env node */
const {createHash} = require("node:crypto");
const {DEFAULT_COMPANY, normalizeInvoiceDraft, serializeInvoice} = require("./accounting");
const {normalizeProduct, productDocumentId, serializeProduct, snapshotInvoiceProducts} = require("./accountingProducts");
const {getAccountingCompany, accountingCompaniesFor} = require("./accountingCompanies");
const {assertAccountingAccess} = require("./accountingAccess");
const {serializeSchedule} = require("./accountingRecurringSchedule");
const {STARTING_QUOTE_NUMBER, normalizeQuote, serializeQuote} = require("./accountingQuotes");
const {normalizeClient, clientKey, serializeClient, snapshotClient} = require("./accountingClients");
const {serializeBankConnection} = require("./accountingBankFeed");

const CATEGORIES = Object.freeze([
  {id: "service_income", name: "Service and rental income", type: "income"},
  {id: "equipment_income", name: "Equipment sales", type: "income"},
  {id: "equipment_expense", name: "Equipment and supplies", type: "expense"},
  {id: "processing_fees", name: "Bank and processing fees", type: "expense"},
  {id: "software_expense", name: "Software and subscriptions", type: "expense"},
  {id: "shipping_expense", name: "Shipping and freight", type: "expense"},
  {id: "other_expense", name: "Other business expenses", type: "expense"},
  {id: "owner_equity", name: "Owner contributions / distributions", type: "equity"},
]);
const MAX_RECORDS = 2000;
function fail(message) {
  const error = new Error(message);
  error.code = "invalid-argument";
  error.safe = true;
  throw error;
}
function text(value, label, max = 240) {
  const result = String(value || "").trim();
  if (!result || result.length > max) fail(`${label} is required (maximum ${max} characters).`);
  return result;
}
function id(value) {
  const result = text(value, "Record ID", 100);
  if (!/^[A-Za-z0-9_-]+$/.test(result)) fail("Invalid record ID.");
  return result;
}
function date(value) {
  const result = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(Date.parse(result)) ||
    new Date(result).toISOString().slice(0, 10) !== result) fail("Enter a valid date as YYYY-MM-DD.");
  return result;
}
function cents(value, positive = false) {
  if (!Number.isSafeInteger(value) || Math.abs(value) > 1000000000000 || (positive && value <= 0)) fail("Invalid amount in cents.");
  return value;
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  return value;
}
const hash = (value) => createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
function assertUnlocked(company, entryDate) {
  if (company.lockedThrough && entryDate <= company.lockedThrough) fail(`The books are locked through ${company.lockedThrough}. Use a later date.`);
}
function journal({entryDate, description, lines, ...rest}) {
  let balance = 0;
  for (const line of lines) {
    cents(line.debitCents);
    cents(line.creditCents);
    if (line.debitCents < 0 || line.creditCents < 0 || (line.debitCents && line.creditCents)) fail("Invalid journal line.");
    balance += line.debitCents - line.creditCents;
  }
  if (balance !== 0) fail("Journal debits and credits must balance.");
  return {entryDate: date(entryDate), description, lines, ...rest};
}
const line = (accountId, signedDebit) => ({accountId, debitCents: Math.max(0, signedDebit), creditCents: Math.max(0, -signedDebit)});
function incomeLines(items, sign) {
  const totals = {};
  for (const item of items || []) {
    const accountId = item.incomeAccount === "equipment_income" ? "equipment_income" : "service_income";
    totals[accountId] = (totals[accountId] || 0) + item.lineTotalCents;
  }
  return Object.entries(totals).map(([accountId, amount]) => line(accountId, amount * sign));
}

function createAccountingWorkspace({db, admin, companyId = "chargerent"}) {
  const defaults = getAccountingCompany(companyId);
  const today = () => new Intl.DateTimeFormat("en-CA", {timeZone: defaults.timezone}).format(new Date());
  const root = db.collection("accounting").doc(companyId);
  const timestamp = () => admin.firestore.FieldValue.serverTimestamp();
  const doc = (collection, value) => root.collection(collection).doc(id(value));
  async function records(collection) {
    const result = await root.collection(collection).limit(MAX_RECORDS + 1).get();
    if (result.docs.length > MAX_RECORDS) fail(`The ${collection} view exceeds ${MAX_RECORDS} records. Export/pagination is required before continuing.`);
    return result.docs.map((snap) => ({id: snap.id, ...snap.data()}));
  }
  async function getWorkspace(authState) {
    const [companySnap, invoices, bankAccounts, bankTransactions, entries, reconciliations, products, recurringSchedules, quotes, clients, bankConnections, bankFeedIssues] = await Promise.all([
      root.get(), records("invoices"), records("bankAccounts"), records("bankTransactions"), records("journalEntries"), records("reconciliations"), records("products"), records("recurringSchedules"), records("quotes"), records("clients"), records("bankConnections"), records("bankFeedIssues"),
    ]);
    const company = companySnap.data() || {};
    const open = invoices.filter((invoice) => ["issued", "partially_paid"].includes(invoice.status));
    const balances = {};
    for (const entry of entries) for (const item of entry.lines || []) balances[item.accountId] = (balances[item.accountId] || 0) + item.debitCents - item.creditCents;
    return {
      companies: accountingCompaniesFor(authState),
      company: {id: companyId, legalName: defaults.legalName, baseCurrency: defaults.baseCurrency, timezone: defaults.timezone, country: defaults.country, nextInvoiceNumber: company.nextInvoiceNumber || 1000, nextQuoteNumber: company.nextQuoteNumber || STARTING_QUOTE_NUMBER, lockedThrough: company.lockedThrough || null},
      invoices: invoices.map((invoice) => serializeInvoice({id: invoice.id, data: () => invoice})).sort((a, b) => Number(b.invoiceNumber) - Number(a.invoiceNumber)),
      quotes: quotes.map((quote) => serializeQuote(quote.id, quote)).sort((a, b) => Number(b.quoteNumber.replace(/^Q-/, "")) - Number(a.quoteNumber.replace(/^Q-/, ""))),
      clients: clients.map((client) => serializeClient(client.id, client)).sort((a, b) => a.name.localeCompare(b.name)),
      bankConnections: bankConnections.map((connection) => serializeBankConnection(connection.id, connection)),
      bankFeedIssues: bankFeedIssues.filter((issue) => issue.status === "open").map(({id, bankAccountId, transactionId, originalDate, originalAmountCents, proposedDate, proposedAmountCents, message}) => ({id, bankAccountId, transactionId, originalDate, originalAmountCents, proposedDate, proposedAmountCents, message})),
      bankAccounts: bankAccounts.map(({id, name, openingDate, openingBalanceCents, ledgerBalanceCents, reconciledBalanceCents, reconciledThrough}) => ({id, name, openingDate, openingBalanceCents, ledgerBalanceCents, reconciledBalanceCents, reconciledThrough: reconciledThrough || null})),
      bankTransactions: bankTransactions.map(({id, bankAccountId, postedDate, description, amountCents, status, journalEntryId}) => ({id, bankAccountId, postedDate, description, amountCents, status, journalEntryId: journalEntryId || null})).sort((a, b) => b.postedDate.localeCompare(a.postedDate)),
      entries: entries.map(({id, entryDate, description, bankAccountId, bankAmountCents, bankTransactionId, reconciled, lines}) => ({id, entryDate, description, bankAccountId: bankAccountId || null, bankAmountCents: bankAmountCents || 0, bankTransactionId: bankTransactionId || null, reconciled: reconciled === true, lines})).sort((a, b) => b.entryDate.localeCompare(a.entryDate)),
      reconciliations: reconciliations.map(({id, bankAccountId, statementEndDate, statementEndingBalanceCents, clearedEntryCount}) => ({id, bankAccountId, statementEndDate, statementEndingBalanceCents, clearedEntryCount})).sort((a, b) => b.statementEndDate.localeCompare(a.statementEndDate)),
      categories: CATEGORIES,
      products: products.map((product) => serializeProduct(product.id, product)).sort((a, b) => a.sku.localeCompare(b.sku)),
      recurringSchedules: recurringSchedules.map((schedule) => serializeSchedule(schedule.id, schedule)).sort((a, b) => a.name.localeCompare(b.name)),
      balances,
      summary: {openInvoiceCount: open.length, openInvoiceCents: open.reduce((sum, invoice) => sum + invoice.balanceDueCents, 0), overdueInvoiceCount: open.filter((invoice) => invoice.dueDate < today()).length, unreviewedTransactionCount: bankTransactions.filter((row) => row.status === "pending").length},
    };
  }

  async function mutate(action, data, authState, handler) {
    assertAccountingAccess(authState, companyId);
    const requestId = id(data.requestId);
    const payload = {...data};
    delete payload.__authToken;
    const fingerprint = hash({action, payload});
    const requestRef = doc("workspaceRequests", requestId);
    return db.runTransaction(async (transaction) => {
      const previous = await transaction.get(requestRef);
      if (previous.exists) {
        if (previous.data().fingerprint !== fingerprint) fail("This request ID was already used for different data. Refresh before trying again.");
        return {...previous.data().result, duplicate: true};
      }
      const companySnap = await transaction.get(root);
      const company = companySnap.data() || {};
      const writes = [];
      const put = (ref, value, merge = false) => writes.push({ref, value, merge});
      const get = async (collection, recordId) => {
        const ref = doc(collection, recordId);
        const snap = await transaction.get(ref);
        if (!snap.exists) fail(`${collection} record was not found.`);
        return {ref, value: {...snap.data(), id: snap.id}};
      };
      const addJournal = (journalId, value) => put(doc("journalEntries", journalId), {...journal(value), createdAt: timestamp(), createdByUid: authState.uid});
      const result = {ok: true, ...await handler({transaction, company, get, put, addJournal, requestId})};
      for (const write of writes) {
        if (write.merge) transaction.set(write.ref, write.value, {merge: true});
        else transaction.set(write.ref, write.value);
      }
      transaction.set(requestRef, {fingerprint, result, action, createdAt: timestamp(), actorUid: authState.uid});
      transaction.set(doc("auditEvents", `workspace_${requestId}`), {action, result, actorUid: authState.uid, createdAt: timestamp()});
      return result;
    });
  }

  const handlers = {
    async createClient(data, {transaction, put, requestId}) {
      const client = normalizeClient(data.client), key = clientKey(client), clientId = `client_${hash(requestId).slice(0, 32)}`;
      const ref = doc("clients", clientId), keyRef = doc("clientKeys", key);
      const [existing, existingKey] = await Promise.all([transaction.get(ref), transaction.get(keyRef)]);
      if (existing.exists || existingKey.exists && existingKey.data().clientId) fail("This client already exists. Edit the existing client instead.");
      const value = {...client, version: 1, clientKey: key, createdAt: timestamp(), updatedAt: timestamp()};
      put(ref, value); put(keyRef, {clientId});
      return {client: serializeClient(clientId, value)};
    },
    async updateClient(data, {transaction, get, put}) {
      const {ref, value: current} = await get("clients", data.clientId);
      if (current.version !== data.expectedVersion) fail("This client changed. Refresh before editing it again.");
      const client = normalizeClient(data.client), key = clientKey(client), keyRef = doc("clientKeys", key);
      const duplicate = await transaction.get(keyRef);
      if (duplicate.exists && duplicate.data().clientId && duplicate.data().clientId !== current.id) fail("Another client already uses this name and billing email.");
      const value = {...current, ...client, clientKey: key, version: current.version + 1, updatedAt: timestamp()};
      delete value.id;
      put(ref, value); put(keyRef, {clientId: current.id});
      if (current.clientKey && current.clientKey !== key) put(doc("clientKeys", current.clientKey), {clientId: ""});
      return {client: serializeClient(current.id, value)};
    },
    async createQuote(data, {company, transaction, put, requestId}) {
      const normalized = normalizeQuote(data.quote, defaults.baseCurrency);
      const draft = await snapshotClient({transaction, companyRef: root, draft: await snapshotInvoiceProducts({transaction, companyRef: root, draft: normalized})});
      const sequence = company.nextQuoteNumber ?? STARTING_QUOTE_NUMBER;
      if (!Number.isSafeInteger(sequence) || sequence < STARTING_QUOTE_NUMBER) fail("Quote numbering is invalid.");
      const quoteId = `quote_${hash(requestId).slice(0, 32)}`;
      const ref = doc("quotes", quoteId);
      if ((await transaction.get(ref)).exists) fail("Quote request already exists. Refresh before continuing.");
      const value = {...draft, quoteNumber: `Q-${sequence}`, status: "draft", version: 1, createdAt: timestamp(), updatedAt: timestamp()};
      put(ref, value);
      put(doc("quoteVersions", `${quoteId}_v1`), {...value, quoteId});
      put(root, {nextQuoteNumber: sequence + 1, updatedAt: timestamp()}, true);
      return {quoteId, quoteNumber: value.quoteNumber};
    },
    async updateQuote(data, {transaction, get, put}) {
      const {ref, value: current} = await get("quotes", data.quoteId);
      if (current.status !== "draft") fail("Reopen the quote as a draft before editing it.");
      if (current.version !== data.expectedVersion) fail("This quote changed. Refresh before editing it again.");
      const draft = await snapshotClient({transaction, companyRef: root, draft: await snapshotInvoiceProducts({transaction, companyRef: root, draft: normalizeQuote(data.quote, defaults.baseCurrency)})});
      const value = {...current, ...draft, version: current.version + 1, updatedAt: timestamp()};
      delete value.id;
      put(ref, value);
      put(doc("quoteVersions", `${current.id}_v${value.version}`), {...value, quoteId: current.id});
      return {quoteId: current.id, quoteNumber: current.quoteNumber};
    },
    async setQuoteStatus(data, {get, put}) {
      const {ref, value: current} = await get("quotes", data.quoteId);
      if (current.version !== data.expectedVersion) fail("This quote changed. Refresh before updating it again.");
      const transitions = {draft: ["sent", "accepted", "declined"], sent: ["draft", "accepted", "declined"], declined: ["draft"]};
      if (!transitions[current.status]?.includes(data.status)) fail("This quote status cannot be changed that way.");
      if (["sent", "accepted"].includes(data.status) && current.validUntil < today()) fail("This quote has expired. Reopen it and extend its validity first.");
      const value = {...current, status: data.status, version: current.version + 1, updatedAt: timestamp()};
      delete value.id;
      put(ref, value);
      put(doc("quoteVersions", `${current.id}_v${value.version}`), {...value, quoteId: current.id});
      return {quoteId: current.id, status: value.status};
    },
    async convertQuoteToInvoice(data, {company, transaction, get, put, requestId}) {
      const {ref, value: quote} = await get("quotes", data.quoteId);
      if (quote.convertedInvoiceId) {
        const existing = await get("invoices", quote.convertedInvoiceId);
        if (existing.value.sourceQuoteId !== quote.id) fail("Linked invoice requires review.");
        return {quoteId: quote.id, invoiceId: existing.value.id, invoiceNumber: existing.value.invoiceNumber, alreadyConverted: true};
      }
      if (quote.version !== data.expectedVersion) fail("This quote changed. Refresh before converting it.");
      if (!["draft", "sent", "accepted"].includes(quote.status)) fail("Reopen a declined quote before converting it.");
      if (quote.status !== "accepted" && quote.validUntil < today()) fail("This quote has expired. Reopen it and extend its validity before converting it.");
      const invoiceId = `quote_invoice_${hash(quote.id).slice(0, 32)}`;
      const invoiceRef = doc("invoices", invoiceId);
      if ((await transaction.get(invoiceRef)).exists) fail("An invoice already exists for this quote. Refresh before continuing.");
      const issueDate = date(data.issueDate), dueDate = date(data.dueDate);
      const days = Math.round((Date.parse(dueDate) - Date.parse(issueDate)) / 86400000);
      const paymentTerms = /^Net\s+\d+$/i.test(quote.paymentTerms) || quote.paymentTerms.toLowerCase() === "due on receipt" ? days === 0 ? "Due on receipt" : `Net ${days}` : quote.paymentTerms;
      const invoice = normalizeInvoiceDraft({...quote, issueDate, dueDate, paymentTerms}, defaults.baseCurrency);
      const sequence = company.nextInvoiceNumber ?? DEFAULT_COMPANY.startingInvoiceNumber;
      if (!Number.isSafeInteger(sequence) || sequence < DEFAULT_COMPANY.startingInvoiceNumber) fail("Invoice numbering is invalid.");
      const invoiceNumber = String(sequence);
      put(invoiceRef, {...invoice, invoiceNumber, invoiceSequence: sequence, status: "draft", paidCents: 0, sourceQuoteId: quote.id, sourceQuoteNumber: quote.quoteNumber, createdAt: timestamp(), updatedAt: timestamp(), createdByRequestId: requestId});
      put(root, {nextInvoiceNumber: sequence + 1, updatedAt: timestamp()}, true);
      const value = {...quote, status: "converted", convertedInvoiceId: invoiceId, convertedInvoiceNumber: invoiceNumber, version: quote.version + 1, updatedAt: timestamp()};
      delete value.id;
      put(ref, value);
      put(doc("quoteVersions", `${quote.id}_v${value.version}`), {...value, quoteId: quote.id});
      return {quoteId: quote.id, invoiceId, invoiceNumber};
    },
    async createProduct(data, {transaction, put}) {
      const product = normalizeProduct(data.product);
      const productId = productDocumentId(product.sku);
      const ref = doc("products", productId);
      if ((await transaction.get(ref)).exists) fail("This SKU already exists. Edit the existing product or choose another SKU.");
      const value = {...product, version: 1, pricingSource: "Entered in Accounting", createdAt: timestamp(), updatedAt: timestamp()};
      put(ref, value);
      return {product: serializeProduct(productId, value)};
    },
    async updateProduct(data, {get, put}) {
      const {ref, value: current} = await get("products", data.productId);
      const version = Number.isSafeInteger(current.version) ? current.version : 1;
      if (data.expectedVersion !== version) fail("This product changed. Refresh before editing it again.");
      const product = normalizeProduct(data.product);
      if (product.sku !== current.sku) fail("The SKU cannot be changed. Create a new product if you need a different SKU.");
      const value = {...current, ...product, version: version + 1, pricingSource: "Updated in Accounting", updatedAt: timestamp()};
      delete value.id;
      delete value.eventPricesCents;
      put(ref, value);
      return {product: serializeProduct(current.id, value)};
    },
    async updateDraftInvoice(data, {transaction, get, put}) {
      const {ref, value: invoice} = await get("invoices", data.invoiceId);
      if (invoice.status !== "draft") fail("Only draft invoices can be edited.");
      const draft = await snapshotClient({transaction, companyRef: root, draft: await snapshotInvoiceProducts({transaction, companyRef: root, draft: normalizeInvoiceDraft(data.invoice, defaults.baseCurrency)})});
      put(ref, {...draft, updatedAt: timestamp()}, true);
      return {invoiceId: invoice.id};
    },
    async createBankAccount(data, context) {
      const {company, put, addJournal, requestId} = context;
      const name = text(data.name, "Bank account name", 100);
      const openingDate = date(data.openingDate);
      if (openingDate > today()) fail("An opening balance date cannot be in the future.");
      const openingBalanceCents = cents(data.openingBalanceCents);
      assertUnlocked(company, openingDate);
      const bankAccountId = `bank_${requestId}`;
      put(doc("bankAccounts", bankAccountId), {name, openingDate, openingBalanceCents, ledgerBalanceCents: openingBalanceCents, reconciledBalanceCents: openingBalanceCents, reconciledThrough: openingDate, createdAt: timestamp()});
      if (openingBalanceCents) addJournal(`opening_${requestId}`, {entryDate: openingDate, description: `Opening balance: ${name}`, lines: [line(bankAccountId, openingBalanceCents), line("opening_equity", -openingBalanceCents)], opening: true});
      return {bankAccountId};
    },
    async issueInvoice(data, {company, get, put, addJournal}) {
      const {ref, value: invoice} = await get("invoices", data.invoiceId);
      if (invoice.status !== "draft") fail("Only a draft invoice can be issued.");
      const validated = normalizeInvoiceDraft(invoice, defaults.baseCurrency);
      if (validated.totalCents <= 0) fail(`Invoices must have a positive ${defaults.baseCurrency} total.`);
      if (validated.issueDate > today()) fail("Issue the invoice on or after its invoice date.");
      assertUnlocked(company, validated.issueDate);
      put(ref, {status: "issued", issuedAt: timestamp(), updatedAt: timestamp()}, true);
      addJournal(`issue_${invoice.id}`, {entryDate: validated.issueDate, description: `Invoice #${invoice.invoiceNumber}: ${invoice.customerName}`, invoiceId: invoice.id, lines: [line("accounts_receivable", validated.totalCents), ...incomeLines(validated.lineItems, -1), line("sales_tax_payable", -validated.taxCents)]});
      return {invoiceId: invoice.id};
    },
    async voidInvoice(data, {company, get, put, addJournal}) {
      const {ref, value: invoice} = await get("invoices", data.invoiceId);
      if (!["draft", "issued"].includes(invoice.status)) fail("Only an unpaid invoice can be voided.");
      if ((invoice.paidCents || 0) !== 0) fail("An invoice with payments cannot be voided.");
      if (invoice.recurringScheduleId) {
        const email = await get("invoiceEmails", invoice.id);
        if (["preparing", "sending"].includes(email.value.status)) fail("Invoice email delivery is in progress. Wait for it to finish before voiding.");
        put(email.ref, {status: "cancelled", updatedAt: timestamp()}, true);
        put(ref, {emailDelivery: {...invoice.emailDelivery, status: "cancelled"}}, true);
      }
      const entryDate = date(data.entryDate);
      if (entryDate > today()) fail("A void date cannot be in the future.");
      if (invoice.status === "issued") {
        assertUnlocked(company, entryDate);
        if (entryDate < invoice.issueDate) fail("Void date cannot precede the invoice date.");
      }
      if (invoice.status === "issued") addJournal(`void_${invoice.id}`, {entryDate, description: `Void invoice #${invoice.invoiceNumber}`, invoiceId: invoice.id, lines: [line("accounts_receivable", -invoice.totalCents), ...incomeLines(invoice.lineItems, 1), line("sales_tax_payable", invoice.taxCents)]});
      put(ref, {status: "void", balanceDueCents: 0, voidedAt: timestamp(), voidReason: text(data.reason, "Reason for voiding"), updatedAt: timestamp()}, true);
      return {invoiceId: invoice.id};
    },
    async recordPayment(data, context) {
      const {company, get, put, addJournal, requestId} = context;
      const invoiceRecord = await get("invoices", data.invoiceId);
      const bankRecord = await get("bankAccounts", data.bankAccountId);
      const entryDate = date(data.entryDate);
      if (entryDate > today()) fail("A received payment date cannot be in the future.");
      assertUnlocked(company, entryDate);
      const amountCents = cents(data.amountCents, true);
      return payInvoice({invoiceRecord, bankRecord, amountCents, entryDate, reference: text(data.reference, "Payment reference", 120), put, addJournal, requestId});
    },
    async importTransactions(data, {company, transaction, get, put, requestId}) {
      const {ref: accountRef, value: account} = await get("bankAccounts", data.bankAccountId);
      if (!Array.isArray(data.rows) || data.rows.length < 1 || data.rows.length > 100) fail("Import between 1 and 100 rows at a time.");
      const feedConnections = await transaction.get(root.collection("bankConnections").limit(11));
      const activeFeed = feedConnections.docs.filter((snap) => snap.data().status !== "disconnected").flatMap((snap) => snap.data().accounts || []).find((item) => item.bankAccountId === account.id);
      if (activeFeed && data.rows.some((row) => row.postedDate > activeFeed.syncAfterDate)) fail(`This account has a bank feed. Import historical CSV rows only through ${activeFeed.syncAfterDate} to avoid overlapping transactions.`);
      const occurrences = new Map();
      const rows = data.rows.map((row) => {
        const postedDate = date(row.postedDate);
        if (postedDate > today()) fail("A posted bank date cannot be in the future.");
        assertUnlocked(company, postedDate);
        if (postedDate <= account.openingDate || postedDate <= account.reconciledThrough) fail("Import dates must be after the opening balance and last reconciliation.");
        const description = text(row.description, "Transaction description");
        const amountCents = cents(row.amountCents);
        if (!amountCents) fail("Zero-amount transactions cannot be imported.");
        const signature = hash({bankAccountId: account.id, postedDate, description, amountCents});
        const occurrence = (occurrences.get(signature) || 0) + 1;
        occurrences.set(signature, occurrence);
        const transactionId = hash({signature, occurrence});
        return {transactionId, postedDate, description, amountCents};
      });
      const snaps = await Promise.all(rows.map((row) => transaction.get(doc("bankTransactions", row.transactionId))));
      let imported = 0;
      rows.forEach((row, index) => {
        if (snaps[index].exists) return;
        const {transactionId, ...value} = row;
        put(doc("bankTransactions", transactionId), {...value, bankAccountId: account.id, status: "pending", importId: requestId, createdAt: timestamp()});
        imported++;
      });
      // Serialize imports/reconciliations through the account document.
      put(accountRef, {updatedAt: timestamp()}, true);
      return {imported, duplicates: rows.length - imported};
    },
    async reviewTransaction(data, context) {
      const {company, get, put, addJournal, requestId} = context;
      const {ref: transactionRef, value: bankTransaction} = await get("bankTransactions", data.transactionId);
      if (bankTransaction.status !== "pending") fail("This transaction has already been reviewed.");
      const bankRecord = await get("bankAccounts", bankTransaction.bankAccountId);
      const entryDate = bankTransaction.postedDate;
      assertUnlocked(company, entryDate);
      if (entryDate <= bankRecord.value.reconciledThrough) fail("This statement period is already reconciled.");
      const amountCents = bankTransaction.amountCents;
      let journalEntryId = `bank_${bankTransaction.id}`;
      if (data.mode === "invoice") {
        const invoiceRecord = await get("invoices", data.invoiceId);
        const result = payInvoice({invoiceRecord, bankRecord, amountCents, entryDate, reference: bankTransaction.description, put, addJournal, requestId, bankTransactionId: bankTransaction.id});
        journalEntryId = result.journalEntryId;
      } else if (data.mode === "match") {
        const entry = await get("journalEntries", data.journalEntryId);
        if (entry.value.bankAccountId !== bankRecord.value.id || entry.value.bankAmountCents !== amountCents || entry.value.bankTransactionId || entry.value.reconciled) fail("Select an unmatched entry for this account with exactly the same amount.");
        if (entry.value.entryDate !== entryDate) fail("The existing entry date must equal the posted bank date before matching.");
        journalEntryId = entry.value.id;
        put(entry.ref, {bankTransactionId: bankTransaction.id}, true);
      } else if (data.mode === "exclude") {
        put(transactionRef, {status: "excluded", reason: text(data.reason, "Reason for excluding"), reviewedAt: timestamp()}, true);
        put(bankRecord.ref, {updatedAt: timestamp()}, true);
        return {transactionId: bankTransaction.id};
      } else if (data.mode === "category") {
        const category = CATEGORIES.find((item) => item.id === data.categoryId);
        if (!category) fail("Select an accounting category.");
        addJournal(journalEntryId, {entryDate, description: bankTransaction.description, bankAccountId: bankRecord.value.id, bankAmountCents: amountCents, bankTransactionId: bankTransaction.id, lines: [line(bankRecord.value.id, amountCents), line(category.id, -amountCents)]});
        put(bankRecord.ref, {ledgerBalanceCents: cents(bankRecord.value.ledgerBalanceCents + amountCents), updatedAt: timestamp()}, true);
      } else fail("Select how to review this transaction.");
      put(transactionRef, {status: "posted", journalEntryId, reviewedAt: timestamp()}, true);
      put(bankRecord.ref, {updatedAt: timestamp()}, true);
      return {transactionId: bankTransaction.id, journalEntryId};
    },
    async reconcile(data, {company, transaction, get, put, requestId}) {
      const {ref: accountRef, value: account} = await get("bankAccounts", data.bankAccountId);
      const statementEndDate = date(data.statementEndDate);
      const statementEndingBalanceCents = cents(data.statementEndingBalanceCents);
      if (statementEndDate > today()) fail("A statement end date cannot be in the future.");
      if (statementEndDate <= account.reconciledThrough) fail("Select a statement after the last reconciliation.");
      if (!Array.isArray(data.entryIds) || data.entryIds.length > 200 || new Set(data.entryIds).size !== data.entryIds.length) fail("Select up to 200 distinct cleared entries.");
      const pending = await transaction.get(root.collection("bankTransactions").where("bankAccountId", "==", account.id).limit(MAX_RECORDS + 1));
      if (pending.docs.length > MAX_RECORDS) fail("Too many bank transactions to reconcile in this view.");
      if (pending.docs.some((snap) => snap.data().status === "pending" && snap.data().postedDate <= statementEndDate)) fail("Review all imported transactions through the statement end date first.");
      const feedIssues = await transaction.get(root.collection("bankFeedIssues").where("bankAccountId", "==", account.id).limit(MAX_RECORDS + 1));
      if (feedIssues.docs.length > MAX_RECORDS || feedIssues.docs.some((snap) => snap.data().status === "open" && [snap.data().originalDate, snap.data().proposedDate].filter(Boolean).some((value) => value <= statementEndDate))) fail("Resolve bank-feed changes through this statement date before completing reconciliation.");
      const entries = await Promise.all(data.entryIds.map((entryId) => get("journalEntries", entryId)));
      let clearedBalanceCents = account.reconciledBalanceCents;
      for (const entry of entries) {
        if (entry.value.bankAccountId !== account.id || entry.value.reconciled || entry.value.entryDate > statementEndDate) fail("A selected entry is ineligible or already reconciled.");
        clearedBalanceCents = cents(clearedBalanceCents + entry.value.bankAmountCents);
      }
      if (clearedBalanceCents !== statementEndingBalanceCents) fail("The reconciliation difference must be exactly $0.00.");
      const reconciliationId = `statement_${requestId}`;
      for (const entry of entries) put(entry.ref, {reconciled: true, reconciliationId}, true);
      put(doc("reconciliations", reconciliationId), {bankAccountId: account.id, statementEndDate, statementEndingBalanceCents, startingBalanceCents: account.reconciledBalanceCents, entryIds: data.entryIds, clearedEntryCount: entries.length, status: "completed", completedAt: timestamp()});
      put(accountRef, {reconciledThrough: statementEndDate, reconciledBalanceCents: statementEndingBalanceCents, updatedAt: timestamp()}, true);
      put(root, {lockedThrough: company.lockedThrough && company.lockedThrough > statementEndDate ? company.lockedThrough : statementEndDate}, true);
      return {reconciliationId};
    },
  };

  function payInvoice({invoiceRecord, bankRecord, amountCents, entryDate, reference, put, addJournal, requestId, bankTransactionId = null}) {
    const invoice = invoiceRecord.value;
    const bank = bankRecord.value;
    if (!["issued", "partially_paid"].includes(invoice.status)) fail("Payments require an issued, unpaid invoice.");
    if (amountCents <= 0 || amountCents > invoice.balanceDueCents) fail("Payment must be positive and no greater than the invoice balance.");
    if (entryDate < invoice.issueDate) fail("Payment cannot precede the invoice date.");
    if (entryDate <= bank.reconciledThrough) fail("Payments must be after the opening balance and last reconciliation.");
    const balanceDueCents = invoice.balanceDueCents - amountCents;
    const journalEntryId = `payment_${requestId}`;
    put(invoiceRecord.ref, {balanceDueCents, paidCents: (invoice.paidCents || 0) + amountCents, status: balanceDueCents === 0 ? "paid" : "partially_paid", updatedAt: timestamp()}, true);
    put(bankRecord.ref, {ledgerBalanceCents: cents(bank.ledgerBalanceCents + amountCents), updatedAt: timestamp()}, true);
    put(doc("payments", requestId), {invoiceId: invoice.id, bankAccountId: bank.id, amountCents, entryDate, reference, journalEntryId, createdAt: timestamp()});
    addJournal(journalEntryId, {entryDate, description: `Payment for #${invoice.invoiceNumber}: ${reference}`, invoiceId: invoice.id, bankAccountId: bank.id, bankAmountCents: amountCents, bankTransactionId, lines: [line(bank.id, amountCents), line("accounts_receivable", -amountCents)]});
    return {invoiceId: invoice.id, journalEntryId};
  }

  async function execute(data = {}, authState = {}) {
    assertAccountingAccess(authState, companyId);
    if (data.action === "getWorkspace") return getWorkspace(authState);
    const handler = handlers[data.action];
    if (!Object.hasOwn(handlers, data.action) || typeof handler !== "function") fail("Unknown accounting action.");
    return mutate(data.action, data, authState, (context) => handler(data, context));
  }
  return {execute};
}
module.exports = {CATEGORIES, createAccountingWorkspace, journal};
