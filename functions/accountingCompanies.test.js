/* eslint-env node */
const test = require("node:test");
const assert = require("node:assert/strict");
const {ACCOUNTING_ADMIN_UID, ACCOUNTING_WADE_UID, COMPANIES, accountingCompaniesFor, resolveAccountingCompany, getAccountingCompany} = require("./accountingCompanies");
const {createAccountingTestStore} = require("./accountingTestStore");
const {createAccountingService} = require("./accounting");
const {createAccountingWorkspace} = require("./accountingWorkspace");
const {createAccountingRecurring} = require("./accountingRecurring");
const {createAccountingBankFeed, normalizedTransaction} = require("./accountingBankFeed");
const {createStripeBankProvider} = require("./accountingStripeBank");
const {createInvoiceMailer} = require("./accountingInvoiceMailer");
const owner = {uid: ACCOUNTING_ADMIN_UID, isAdmin: true, profile: {username: "chargerent"}};
const wade = {uid: ACCOUNTING_WADE_UID, isAdmin: false, profile: {username: "wade", role: "partner"}};
const admin = {firestore: {FieldValue: {serverTimestamp: () => "2026-11-29T19:00:00Z"}}};
const draft = (requestId, currency) => ({requestId, currency, customerName: "Canadian venue", customerEmail: "billing@example.com", issueDate: "2026-11-01", dueDate: "2026-12-01", taxEnabled: true, taxRateMilliPercent: 13000, lineItems: [{description: "Monthly lease", productName: "CTS12", quantityMillis: 1000, unitPriceCents: 10000}]});
function setup(id) {
  const store = createAccountingTestStore(), options = {db: store.db, admin, companyId: id};
  return {...store, options, invoices: createAccountingService(options), workspace: createAccountingWorkspace(options)};
}
test("Wade defaults to Canada; pinned UID plus trusted username prevents impersonation and path injection", () => {
  assert.equal(resolveAccountingCompany({}, wade).id, "chargerent-inc");
  assert.deepEqual(accountingCompaniesFor(owner).map(c => c.id), ["chargerent", "chargerent-inc"]);
  for (const state of [null, {}, {...wade, uid: "other"}, {...wade, profile: {username: "chargerent"}}, {...owner, isAdmin: false}]) assert.deepEqual(accountingCompaniesFor(state), []);
  for (const id of ["chargerent", "../chargerent", "__proto__", null, {}, ["chargerent-inc"]]) assert.throws(() => resolveAccountingCompany({companyId: id}, wade), e => e.code === "permission-denied");
  assert.throws(() => getAccountingCompany("unknown"), /Unknown/);
});
test("Canadian invoice lifecycle and quotes keep CAD, independent numbering, payments and balanced books", async () => {
  const s = setup("chargerent-inc");
  const us = createAccountingService({db: s.db, admin});
  const cad = (await s.invoices.createDraftInvoice(draft("shared_request_001", "CAD"), wade)).invoice;
  const usd = (await us.createDraftInvoice(draft("shared_request_001", "USD"), owner)).invoice;
  assert.equal(cad.invoiceNumber, "1000"); assert.equal(usd.invoiceNumber, "1000");
  assert.equal(cad.currency, "CAD"); assert.equal(cad.totalCents, 11300);
  await assert.rejects(s.invoices.createDraftInvoice(draft("wrong_currency_01", "USD"), wade), /requires CAD/);
  await assert.rejects(us.createDraftInvoice(draft("wrong_currency_02", "CAD"), owner), /requires USD/);
  let count = 0;
  const run = (action, data = {}) => s.workspace.execute({action, requestId: `canada_action_${++count}`, ...data}, wade);
  const bank = await run("createBankAccount", {name: "RBC CAD", openingDate: "2026-10-31", openingBalanceCents: 20000});
  await run("issueInvoice", {invoiceId: cad.id});
  await run("recordPayment", {invoiceId: cad.id, bankAccountId: bank.bankAccountId, amountCents: 11300, entryDate: "2026-11-02", reference: "Deposit"});
  const quote = await run("createQuote", {quote: {...draft("quote_unused", "CAD"), quoteDate: "2026-11-01", validUntil: "2026-12-15"}});
  const converted = await run("convertQuoteToInvoice", {quoteId: quote.quoteId, expectedVersion: 1, issueDate: "2026-11-29", dueDate: "2026-12-29"});
  assert.equal(converted.invoiceNumber, "1001");
  const state = await run("getWorkspace");
  assert.equal(state.company.legalName, "Chargerent Inc."); assert.equal(state.company.baseCurrency, "CAD");
  assert.deepEqual(state.companies.map(c => c.id), ["chargerent-inc"]);
  assert.equal(state.bankAccounts[0].ledgerBalanceCents, 31300);
  for (const entry of state.entries) assert.equal(entry.lines.reduce((n,l)=>n+l.debitCents-l.creditCents,0),0);
  const usState = await createAccountingWorkspace({db:s.db,admin}).execute({action:"getWorkspace"},owner);
  assert.equal(usState.invoices.length,1); assert.equal(usState.entries.length,0); assert.equal(usState.bankAccounts.length,0);
});
test("all Canadian features reject other identities and Wade cannot access any US service", async () => {
  for (const id of ["chargerent", "chargerent-inc"]) {
    const s=setup(id), actor=id === "chargerent" ? wade : {...wade,uid:"other-admin",isAdmin:true};
    const recurring=createAccountingRecurring({...s.options,mailer:{}}), bank=createAccountingBankFeed({...s.options,provider:{}});
    const forbidden = e => e.code === "permission-denied";
    await assert.rejects(s.invoices.getOverview({authState:actor}),forbidden);
    await assert.rejects(s.invoices.createDraftInvoice(draft("blocked_request_1","CAD"),actor),forbidden);
    for(const action of ["getWorkspace","createClient","createQuote","createProduct","recordPayment","importTransactions","reconcile"]) await assert.rejects(s.workspace.execute({action},actor),forbidden);
    await assert.rejects(recurring.execute({action:"checkEmailSetup"},actor),forbidden);
    await assert.rejects(bank.execute({action:"getStatus"},actor),forbidden);
    assert.equal(s.documents().length,0);
  }
});
test("Canadian recurring billing uses Toronto date and CAD without touching the US company", async () => {
  const s=setup("chargerent-inc"); let now=new Date("2026-12-01T13:59:00Z"); const sent=[];
  const service=createAccountingRecurring({...s.options,clock:()=>now,mailer:{prepare:async invoice=>({send:async()=>{sent.push(invoice);return {messageId:"local-test"};}})}});
  await service.execute({action:"createSchedule",requestId:"canada_recurring_1",schedule:{...draft("unused","CAD"),name:"Canada lease",startDate:"2026-12-01",billingDay:1,termsDays:0,status:"active",toEmails:["billing@example.com"]}},wade);
  assert.equal((await service.runDue()).beforeBillingTime,true);
  now=new Date("2026-12-01T14:00:00Z"); const result=await service.runDue();
  assert.equal(result.created,1); assert.equal(sent.length,1); assert.equal(sent[0].currency,"CAD");
  const root=s.documents().find(d=>d.path==="accounting/chargerent-inc");
  assert.equal(root.legalName,"Chargerent Inc."); assert.equal(root.baseCurrency,"CAD");
  assert.ok(s.documents().every(d=>d.path.startsWith("accounting/chargerent-inc")));
});
test("Canadian Stripe setup is separate, requires enablement, creates its own customer and requests CA transactions", async () => {
  const s=setup("chargerent-inc"), requests=[];
  const stripe={accounts:{retrieve:async()=>({id:"acct_expected",country:"US"})},customers:{create:async(data,options)=>{requests.push({customer:data,options});return {id:"cus_canada"};}},financialConnections:{sessions:{create:async(data,options)=>{requests.push({session:data,options});return {id:"fcsess_canada",livemode:true,client_secret:"session-only"};}}}};
  const provider=createStripeBankProvider({db:s.db,getStripeClient:()=>({stripe,mode:"live"}),expectedPlatformAccountId:"acct_expected",companyId:"chargerent-inc"});
  assert.equal((await provider.status()).ready,false);
  await assert.rejects(provider.configure({publishableKey:"pk_live_123456789012345",confirmedActivation:true},wade),/enable Canadian/);
  await provider.configure({publishableKey:"pk_live_123456789012345",confirmedActivation:true,confirmedCanadianAccess:true},wade);
  await provider.createSession("canadian_session_1");
  assert.equal(requests[0].customer.name,"Chargerent Inc.");
  assert.deepEqual(requests[1].session.filters.countries,["CA"]);
  assert.deepEqual(requests[1].session.permissions,["transactions"]);
  assert.match(requests[1].session.return_url,/company=chargerent-inc/);
  assert.ok(s.documents().some(d=>d.path==="systemConfig/accountingBankFeed_chargerent-inc"));
  assert.ok(!s.documents().some(d=>d.path==="systemConfig/accountingBankFeed"));
  assert.equal(normalizedTransaction({amountCents:-1250,iso_currency_code:"CAD",date:"2026-11-02",name:"Fee"},{bankAccountId:"bank_rbc"},"CAD").amountCents,-1250);
  assert.throws(()=>normalizedTransaction({amountCents:10,iso_currency_code:"USD",date:"2026-11-02"},{},"CAD"),/currency/);
});
test("Canadian recurring email names Chargerent Inc. and CAD and keeps company message IDs separate", async () => {
  const messages=[]; const transport=()=>({verify:async()=>{},sendMail:async message=>{messages.push(message);return {accepted:["billing@example.com"]};}});
  const opts={getPassword:()=>"test-password",createTransport:transport,createPdf:async()=>Buffer.from("%PDF-"+"x".repeat(200))};
  const invoice={...draft("unused","CAD"),id:"same_invoice_id",invoiceNumber:"1000",totalCents:11300,leasePeriodStart:"2026-12-01",leasePeriodEnd:"2026-12-31"};
  const ca=await createInvoiceMailer({...opts,company:COMPANIES["chargerent-inc"]}).prepare(invoice);
  const us=await createInvoiceMailer(opts).prepare({...invoice,currency:"USD"});
  assert.notEqual(ca.messageId,us.messageId); await ca.send();
  assert.match(messages[0].text,/from Chargerent Inc\./); assert.match(messages[0].text,/CAD/); assert.ok(!messages[0].text.includes("Ocharge LLC"));
});
