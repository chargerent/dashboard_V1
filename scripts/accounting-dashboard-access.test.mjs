import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readSource = (path) => readFile(new URL(path, import.meta.url), 'utf8');

test('Accounting navigation and the direct route require the chargerent account', async () => {
  const [app, adminPage] = await Promise.all([
    readSource('../src/App.jsx'),
    readSource('../src/pages/AdminPage.jsx'),
  ]);

  assert.match(app, /const hasAccountingAccess = canAccessAccounting\(clientInfo\);/);
  assert.match(app, /case 'accounting':\s+if \(!hasAccountingAccess\)/);
  assert.match(app, /onNavigateToAccounting=\{\(\) => \{ if \(hasAccountingAccess\) setPage\('accounting'\); \}\}/);
  assert.match(adminPage, /\{canAccessAccounting\(currentUser\) && \(\s+<button onClick=\{onNavigateToAccounting\}/);
});

test('Accounting Firestore data is server-only despite the signed-in fallback rule', async () => {
  const rules = await readSource('../firestore.rules');

  assert.match(rules, /match \/accounting\/\{document=\*\*\} \{\s+allow read, write: if false;/);
  assert.match(rules, /collection != 'accounting'/);
});

test('Accounting endpoints resolve authorized company access', async () => {
  const functionsIndex = await readSource('../functions/index.js');

  assert.match(functionsIndex, /exports\.accounting_getOverview/);
  assert.match(functionsIndex, /accounting\.getOverview\(\{authState\}\)/);
  assert.match(functionsIndex, /exports\.accounting_getOverview[\s\S]*?getAuthorizedProfileFromContext\(context\)/);
  assert.match(functionsIndex, /exports\.accounting_httpGetOverview/);
  assert.match(functionsIndex, /exports\.accounting_httpGetOverview[\s\S]*?getAuthorizedProfileFromRequest\(req, data\)/);
  assert.match(functionsIndex, /exports\.accounting_createDraftInvoice/);
  assert.match(functionsIndex, /accounting\.createDraftInvoice\(data, authState\)/);
  assert.match(functionsIndex, /exports\.accounting_httpCreateDraftInvoice/);
});

test('Invoice UI supports per-invoice sales tax and the configured company defaults', async () => {
  const [page, accounting, workspace] = await Promise.all([
    readSource('../src/pages/AccountingPage.jsx'),
    readSource('../functions/accounting.js'),
    readSource('../src/pages/AccountingWorkspace.jsx'),
  ]);

  assert.match(workspace, /workspace\.company\.legalName/);
  assert.match(workspace, /baseCurrency: 'USD'/);
  assert.match(workspace, /nextInvoiceNumber: 1000/);
  assert.match(page, /Apply sales tax to this invoice/);
  assert.match(page, /taxEnabled: draft\.taxEnabled/);
  assert.match(accounting, /startingInvoiceNumber: 1000/);
  assert.match(accounting, /invoiceTaxMode: "per_invoice"/);
});

test('The workspace endpoint checks company authorization before executing accounting actions', async () => {
  const index = await readSource('../functions/index.js');
  assert.match(index, /exports\.accounting_httpWorkspace = handleHttpFunction\(async \(data, req\) => \{\s+const authState = await getAuthorizedProfileFromRequest\(req, data\);\s+try \{\s+return await accountingFor\(data, authState\)\.workspace\.execute\(data, authState\);/);
});
