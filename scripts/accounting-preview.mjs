import {createRequire} from 'node:module';
import {createServer} from 'vite';
const require = createRequire(import.meta.url);
const {createAccountingTestStore} = require('../functions/accountingTestStore.js');
const {createAccountingService} = require('../functions/accounting.js');
const {createAccountingWorkspace} = require('../functions/accountingWorkspace.js');
const {seedApprovedCatalog} = require('../functions/accountingCatalogSeed.js');
const {products} = require('../functions/assets/accounting-catalog-20261126.json');
const {ACCOUNTING_ADMIN_UID} = require('../functions/accountingAccess.js');
const {createAccountingRecurring} = require('../functions/accountingRecurring.js');
const {createAccountingBankFeed} = require('../functions/accountingBankFeed.js');
const {db} = createAccountingTestStore();
const companyId = process.env.ACCOUNTING_PREVIEW_COMPANY || 'chargerent';
const canadian = companyId === 'chargerent-inc';
const admin = {firestore: {FieldValue: {serverTimestamp: () => new Date().toISOString()}}};
const auth = {uid: ACCOUNTING_ADMIN_UID, isAdmin: true, profile: {username: 'chargerent'}};
const drafts = createAccountingService({db, admin, companyId});
const workspace = createAccountingWorkspace({db, admin, companyId});
const bankFeed = createAccountingBankFeed({db, admin, companyId, provider: {status: async () => ({provider: 'stripe_financial_connections', ready: false, needsPublishableKey: true, needsActivation: true})}});
const recurring = createAccountingRecurring({db, admin, companyId, mailer: {verify: async () => ({ready: true, from: 'solutions@charge.rent', replyTo: 'info@charge.rent'}), prepare: async () => ({send: async () => ({messageId: 'local-preview-only'})})}});
await seedApprovedCatalog({db, admin, companyId, products, apply: true});
if (process.env.ACCOUNTING_PREVIEW_QBO_IMPORT === '1') {
  const {schedules} = require('../tmp/accounting-recurring-20261126/migration-plan.json');
  for (let index = 0; index < schedules.length; index++) {
    const schedule = schedules[index].schedule;
    const {client} = await workspace.execute({action: 'createClient', requestId: `preview_client_${index}`, client: {name: schedule.customerName, customerEmail: schedule.customerEmail, ccEmails: schedule.ccEmails, billingAddress: schedule.billingAddress, shippingAddress: schedule.shippingAddress, termsDays: schedule.termsDays}}, auth);
    await recurring.execute({action: 'createSchedule', requestId: `preview_import_${index}`, schedule: {...schedule, clientId: client.id}}, auth);
  }
}
const invoice = (await drafts.createDraftInvoice({requestId: 'sample_invoice', currency: canadian ? 'CAD' : 'USD', customerName: 'Sample Venue', customerEmail: 'billing@example.com', issueDate: '2026-11-01', dueDate: '2026-11-30', taxEnabled: true, taxRateMilliPercent: 8375, lineItems: [{description: 'Monthly kiosk lease', quantityMillis: 1000, unitPriceCents: 10000}]}, auth)).invoice;
const bank = await workspace.execute({action: 'createBankAccount', requestId: 'sample_bank', name: 'Sample checking', openingDate: '2026-10-31', openingBalanceCents: 100000}, auth);
await workspace.execute({action: 'issueInvoice', requestId: 'sample_issue', invoiceId: invoice.id}, auth);
await workspace.execute({action: 'importTransactions', requestId: 'sample_import', bankAccountId: bank.bankAccountId, rows: [{postedDate: '2026-11-02', description: 'Sample venue deposit', amountCents: 5000}, {postedDate: '2026-11-03', description: 'Sample bank fee', amountCents: -1250}]}, auth);
const server = await createServer({server: {host: '127.0.0.1', port: 5186, strictPort: true}, plugins: [{name: 'accounting-memory-preview', configureServer(server) {
  server.middlewares.use('/__accountingPreview', async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method !== 'POST' || !String(req.headers['content-type']).startsWith('application/json')) {res.statusCode = 405; res.end('{}'); return;}
    const origin = req.headers.origin;
    if (origin && origin !== 'http://127.0.0.1:5186') {res.statusCode = 403; res.end('{}'); return;}
    try {
      let body = '';
      for await (const chunk of req) {body += chunk; if (body.length > 1000000) throw new Error('Request too large');}
      const data = JSON.parse(body);
      const result = data.action.startsWith('bankFeed.') ? await bankFeed.execute({...data, action: data.action.slice('bankFeed.'.length)}, auth) : data.action.startsWith('recurring.') ? await recurring.execute({...data, action: data.action.slice('recurring.'.length)}, auth) : data.action === 'createDraftInvoice' ? await drafts.createDraftInvoice(data, auth) : await workspace.execute(data, auth);
      res.end(JSON.stringify(result));
    } catch (error) {res.statusCode = 400; res.end(JSON.stringify({error: error.message}));}
  });
}}]});
await server.listen();
server.printUrls();
