const test = require('node:test');
const assert = require('node:assert/strict');
const {buildDemoAccess, createDemosAccessHandler} = require('./demosAccess');
const users = [
  {uid: 'client-a', clientId: 'A', role: 'user', regionalPartnerUid: 'partner-a'},
  {uid: 'client-b', clientId: 'B', role: 'user', regionalPartnerUid: 'partner-b'},
  {uid: 'legacy-client', clientId: 'LEGACY', role: 'user'},
  {uid: 'wrong-partner', clientId: 'WRONG', role: 'user', regionalPartnerUid: 'partner-b'},
  {uid: 'partner-a', clientId: 'PA', role: 'partner'},
  {uid: 'admin', role: 'admin'},
];

test('Demos is an explicit boolean grant for clients and partners; disabled accounts are denied', () => {
  for (const role of ['user', 'partner']) {
    for (const demos of [undefined, false, 'true']) assert.equal(buildDemoAccess('client-a', {role, features: {demos}}, users), null);
    assert.equal(buildDemoAccess('client-a', {role, active: false, features: {demos: true}}, users), null);
  }
  assert.equal(buildDemoAccess('deleted', null, users), null);
  assert.equal(buildDemoAccess('admin', {role: 'admin'}, users).isAdmin, true);
});

test('clients get only their own account and partners get assigned clients', () => {
  assert.deepEqual(buildDemoAccess('client-a', {role: 'user', features: {demos: true}}, users).clients.map(x => x.uid), ['client-a']);
  const assignments = [{repId: 'pa', clientId: 'legacy'}, {repId: 'PA', clientId: 'WRONG'}, {repId: 'OTHER', clientId: 'B'}];
  const access = buildDemoAccess('partner-a', {role: 'partner', clientId: 'PA', features: {demos: true}}, users, assignments);
  assert.deepEqual(access.clients.map(x => x.uid), ['client-a', 'legacy-client', 'partner-a']);
  assert.equal(access.defaultClientId, 'partner-a');
  assert.deepEqual(Object.keys(access.clients[0]).sort(), ['clientId', 'name', 'uid']);
});

test('HTTP access checks token revocation and current profile on every request', async () => {
  let profile = {role: 'user', features: {demos: true}}, revoked = false, checks = 0;
  const handler = createDemosAccessHandler({
    auth: {async verifyIdToken(token, checkRevoked) { checks++; assert.equal(checkRevoked, true); if (revoked || token !== 'signed') throw new Error('unauthorized'); return {uid: 'client-a'}; }},
    db: {collection() { return {doc() { return {async get() { return {exists: true, data: () => profile}; }}; }}; }},
  });
  async function request() {
    let status = 200, body;
    const response = {set() {}, status(value) {status = value; return this;}, json(value) {body = value; return this;}};
    await handler({method: 'GET', get: () => 'Bearer signed'}, response);
    return {status, body};
  }
  assert.equal((await request()).status, 200);
  profile = {role: 'user', features: {demos: false}};
  assert.equal((await request()).status, 403);
  revoked = true;
  assert.equal((await request()).status, 401);
  assert.equal(checks, 3);
});
