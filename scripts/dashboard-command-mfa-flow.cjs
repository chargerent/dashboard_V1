/* eslint-env node */
// Apply this to a fresh authenticated Node-RED v2 flow export and deploy with its revision.
const fs = require('node:fs');
const assert = require('node:assert/strict');

function updateCommandAuth(exported) {
  const nodes = new Map(exported.flows.map(node => [node.id, node]));
  const prepare = nodes.get('8c967d6618dcf719');
  const verify = nodes.get('ce9fe4de19d0183c');
  const extract = nodes.get('668de8e307b62a7d');
  assert.equal(prepare?.name, 'Prepare Firebase Verify Request');
  assert.equal(verify?.name, 'Verify with Firebase');
  assert.equal(extract?.name, 'Extract Firebase Claims');
  assert.match(prepare.func, /flow.get\('tokenCache'\)/);
  assert.equal(verify.method, 'POST');
  assert.equal(verify.ret, 'obj');
  assert.deepEqual(verify.wires, [[extract.id]]);
  assert.equal(prepare.wires[1][0], verify.id);

  prepare.name = 'Prepare dashboard session check';
  prepare.wires[1] = [verify.id];
  prepare.func = `// Check the active policy on each command, including sessions issued before a policy change.
if (!msg.command) msg.command = msg.payload;
const token = msg.token || (msg.req?.headers?.authorization || '').replace(/^Bearer /, '');
if (!token) return null;
msg.headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
msg.payload = {};
return [null, msg];`;
  verify.name = 'Verify dashboard session';
  verify.url = 'https://us-central1-node-red-alerts.cloudfunctions.net/auth_httpDashboardCommandSession';
  extract.name = 'Extract dashboard session';
  extract.func = `const user = msg.payload?.result?.user;
if (msg.statusCode !== 200 || !user?.uid) {
    return [null, { _session: msg._session, req: msg.req, res: msg.res, statusCode: 401, payload: { error: 'invalid_session' } }];
}
msg.payload = user;
return [msg, null];`;
  return exported;
}

if (require.main === module) {
  const [, , input, output] = process.argv;
  if (!input || !output) {
    process.stderr.write('Usage: node dashboard-command-mfa-flow.cjs <live-v2-export> <patched-v2-export>\n');
    process.exitCode = 1;
  } else {
    const updated = updateCommandAuth(JSON.parse(fs.readFileSync(input, 'utf8')));
    fs.writeFileSync(output, JSON.stringify(updated), {flag: 'wx', mode: 0o600});
    process.stdout.write('Prepared three dashboard command authorization nodes.\n');
  }
}

module.exports = {updateCommandAuth};
