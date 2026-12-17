import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {ACCOUNTING_ADMIN_UID, canAccessAccounting} from '../src/utils/accountingAccess.js';
import {enableAccountingDeepLink, restrictAccountingModule} from './accounting-access-release.mjs';

const require = createRequire(import.meta.url);
const backend = require('../functions/accountingAccess.js');
test('bank redirects recognize the Accounting page while preserving all other initial routes', () => {
  const source = 'function nav(t){return t==="admin"?"admin":t==="demos"?"demos":"dashboard"} function close(g){return g==="admin"?"admin":"dashboard"}';
  const result = enableAccountingDeepLink('App-live.js', source);
  const nav = vm.runInNewContext(result + ';nav');
  assert.equal(nav('accounting'), 'accounting');
  assert.equal(nav('admin'), 'admin');
  assert.equal(nav('demos'), 'demos');
  assert.equal(nav('unknown'), 'dashboard');
  assert.ok(result.includes('function close(g){return g==="admin"?"admin":"dashboard"}'));
  assert.equal(enableAccountingDeepLink('App-live.js', result), result);
  assert.throws(() => enableAccountingDeepLink('App-live.js', 'drift'), /selector/);
});
test('frontend policy matches the backend identity and excludes all other admins', () => {
  assert.equal(ACCOUNTING_ADMIN_UID, backend.ACCOUNTING_ADMIN_UID);
  const allowed = {uid: ACCOUNTING_ADMIN_UID, isAdmin: true, username: 'chargerent'};
  assert.equal(canAccessAccounting(allowed), true);
  for (const user of [null, {}, {...allowed, uid: 'another-admin'}, {...allowed, username: 'george'}, {...allowed, isAdmin: false}, {uid: 'george', username: 'chargerent', role: 'admin', isAdmin: true, features: {accounting: true}}]) assert.equal(canAccessAccounting(user), false);
});
test('isolated release guards both the live App route and the admin navigation button', () => {
  const appSource = 'function app(o,w,je){const props={onNavigateToAccounting:()=>w("accounting"),currentUser:o};switch("accounting"){case"accounting":return je?props:null;}}';
  const adminSource = 'function page({onNavigateToAccounting:x,currentUser:g}){const p=true;return p&&e.jsx("button",{onClick:x,className:"button",title:"Accounting"});}';
  const app = restrictAccountingModule('App-live.js', appSource);
  const admin = restrictAccountingModule('AdminPage-live.js', adminSource);
  assert.equal(restrictAccountingModule('App-live.js', app), app);
  assert.equal(restrictAccountingModule('AdminPage-live.js', admin), admin);
  const renderApp = vm.runInNewContext(app + ';app');
  const renderAdmin = vm.runInNewContext(admin + ';page', {e: {jsx: (_type, props) => props}});
  const owner = {uid: ACCOUNTING_ADMIN_UID, username: 'chargerent', isAdmin: true};
  const otherAdmin = {uid: 'another-admin', username: 'chargerent', isAdmin: true};
  const routes = [];
  assert.ok(renderApp(owner, (route) => routes.push(route), true));
  assert.equal(renderApp(otherAdmin, () => {}, true), null);
  const button = renderAdmin({currentUser: owner, onNavigateToAccounting: () => routes.push('accounting')});
  assert.equal(button.title, 'Accounting');
  assert.equal(renderAdmin({currentUser: otherAdmin, onNavigateToAccounting: () => {} }), false);
  button.onClick(); assert.deepEqual(routes, ['accounting']);
});
test('release restriction fails closed when observed bundle bindings drift', () => {
  assert.throws(() => restrictAccountingModule('App-live.js', 'changed code'), /Expected one/);
  assert.throws(() => restrictAccountingModule('AdminPage-live.js', 'changed code'), /Cannot identify/);
  assert.equal(restrictAccountingModule('Unrelated-live.js', 'unchanged code'), 'unchanged code');
});
test('all seven user-facing accounting APIs reject another admin with HTTP permission-denied errors', async () => {
  const source = await readFile(new URL('../functions/index.js', import.meta.url), 'utf8');
  const {createAccountingTestStore} = require('../functions/accountingTestStore.js');
  const {createAccountingService} = require('../functions/accounting.js');
  const {createAccountingWorkspace} = require('../functions/accountingWorkspace.js');
  const {createAccountingRecurring} = require('../functions/accountingRecurring.js');
  const {createAccountingBankFeed} = require('../functions/accountingBankFeed.js');
  const functionsRequire = createRequire(new URL('../functions/package.json', import.meta.url));
  const {HttpsError} = functionsRequire('firebase-functions/v2/https');
  const store = createAccountingTestStore();
  const admin = {firestore: {FieldValue: {serverTimestamp: () => 'server-time'}}};
  const names = ['accounting_getOverview', 'accounting_httpGetOverview', 'accounting_createDraftInvoice', 'accounting_httpCreateDraftInvoice', 'accounting_httpWorkspace', 'accounting_httpRecurring', 'accounting_httpBankFeed'];
  const handlers = names.map((name) => {
    const match = source.match(new RegExp(`exports\\.${name} = [\\s\\S]*?(?=\\nexports\\.|$)`));
    assert.ok(match, `Missing API: ${name}`); return match[0];
  }).join('\n');
  const mapper = source.match(/function accountingHttpsError\(error\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(mapper);
  const api = {};
  const context = {exports: api, functions: {https: {onCall: (fn) => fn, HttpsError}}, handleHttpFunction: (fn) => fn,
    assertAdmin: async (request) => request.state, assertAdminFromContext: async (request) => request.state,
    GMAIL_APP_PASSWORD: 'test-secret-reference', STRIPE_ACCOUNTING_BANK_SECRET_KEY: 'test-bank-stripe-reference', accountingBankFeed: createAccountingBankFeed({db: store.db, admin, provider: {status: async () => ({ready: false})}}), accounting: createAccountingService({db: store.db, admin}), accountingWorkspace: createAccountingWorkspace({db: store.db, admin}), accountingRecurring: createAccountingRecurring({db: store.db, admin, mailer: {}})};
  context.getAuthorizedProfileFromRequest = context.assertAdmin;
  context.getAuthorizedProfileFromContext = context.assertAdminFromContext;
  context.accountingFor = (data, authState) => {
    const {resolveAccountingCompany} = require('../functions/accountingCompanies.js');
    try { resolveAccountingCompany(data, authState); }
    catch (error) { throw new HttpsError(error.code, error.message); }
    return {accounting: context.accounting, workspace: context.accountingWorkspace, recurring: context.accountingRecurring, bank: context.accountingBankFeed};
  };
  vm.runInNewContext(mapper + '\n' + handlers, context);
  const denied = {uid: 'another-admin', isAdmin: true, profile: {username: 'chargerent', role: 'admin'}};
  for (const name of names) await assert.rejects(api[name]({action: 'getWorkspace'}, {state: denied}), (error) => error.code === 'permission-denied' && error.httpErrorCode.status === 403);
  assert.equal(store.documents().length, 0);
  const owner = {uid: ACCOUNTING_ADMIN_UID, isAdmin: true, profile: {username: 'chargerent'}};
  assert.equal((await api.accounting_httpGetOverview({}, {state: owner})).company.legalName, 'Ocharge LLC');
  assert.equal((await api.accounting_httpWorkspace({action: 'getWorkspace'}, {state: owner})).products.length, 0);
});

test('a fresh sign-in retains the accounting link while preserving support-case priority', async () => {
  const {preserveAccountingLogin} = await import('./accounting-access-release.mjs');
  const source='function target(n){return n.supportTicketId?"support-case":"dashboard"}';
  const target=vm.runInNewContext(preserveAccountingLogin('App-live.js',source)+';target');
  assert.equal(preserveAccountingLogin('App-live.js',preserveAccountingLogin('App-live.js',source)),preserveAccountingLogin('App-live.js',source));
  assert.equal(target({page:'accounting'}),'accounting');
  assert.equal(target({page:'accounting',supportTicketId:'123'}),'support-case');
  assert.equal(target({page:'admin'}),'dashboard');
  assert.throws(()=>preserveAccountingLogin('App-live.js','changed'),/post-login/);
});
