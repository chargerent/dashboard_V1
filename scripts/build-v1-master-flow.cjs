'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const {patchKioskFlows} = require('./v1-kiosk-bootstrap.cjs');
function buildMaster(input, newVersion) {
  if (!/^\d+ \d{2}\/\d{2}\/\d{2}$/.test(String(newVersion))) throw Error('Use the standard version format, for example 536 12/08/26');
  const wrapped = !Array.isArray(input);
  const original = wrapped ? (typeof input.data === 'string' ? JSON.parse(input.data) : input.data) : input;
  if (!Array.isArray(original)) throw Error('The server master must contain a flow array');
  const versions = original.filter(n => n.label === 'lfversion');
  if (versions.length !== 1) throw Error('The master must have exactly one LIVE version marker');
  if (wrapped && input.fversion && input.fversion !== versions[0].info) throw Error('Server wrapper and LIVE version marker disagree');
  if (Number(newVersion.split(' ')[0]) <= Number(String(versions[0].info).split(' ')[0])) throw Error('The new LIVE version must advance the current version');
  if (original.some(n => /^codex_v1_recovery_/.test(n.id))) throw Error('Temporary recovery-test nodes cannot be published');
  const flows = patchKioskFlows(original);
  flows.find(n => n.id === versions[0].id).info = newVersion;
  const before = new Map(original.map(n => [n.id, n]));
  const changed = flows.filter(n => before.has(n.id) && JSON.stringify(n) !== JSON.stringify(before.get(n.id))).map(n => n.id);
  const allowed = new Set([versions[0].id, '1be654ec.c9af3b', 'c8a13f129b44d006', '79d98e4bec5870ef']);
  if (changed.some(id => !allowed.has(id) && !id.startsWith('v1_profile_bootstrap_'))) throw Error('An unrelated master-flow node changed');
  const support = flows.filter(n => n.id.startsWith('v1_profile_bootstrap_'));
  if (support.length !== 9 || support.some(n => /FR1011|US0943|id-3780864185|codexV1Recovery/.test(JSON.stringify(n)))) throw Error('Master bootstrap support contains station-specific or test data');
  const output = {fversion: newVersion, data: flows};
  const audit = {previousVersion: versions[0].info, newVersion, beforeNodeCount: original.length, afterNodeCount: flows.length,
    changedExistingNodeIds: changed, addedNodeIds: flows.filter(n => !before.has(n.id)).map(n => n.id), bootstrapNodeCount: support.length,
    unrelatedNodesPreserved: true, stationSpecificBootstrapData: false,
    sourceSha256: crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex'),
    outputSha256: crypto.createHash('sha256').update(JSON.stringify(output)).digest('hex')};
  return {output, audit};
}
if (require.main === module) {
  const [source, target, version] = process.argv.slice(2);
  if (!source || !target || !version) throw Error('Usage: node scripts/build-v1-master-flow.cjs SOURCE TARGET "VERSION DATE"');
  const {output, audit} = buildMaster(JSON.parse(fs.readFileSync(source, 'utf8')), version);
  fs.writeFileSync(target, JSON.stringify(output), {mode: 0o600});
  fs.writeFileSync(target + '.audit.json', JSON.stringify(audit, null, 2), {mode: 0o600});
  console.log(JSON.stringify(audit));
}
module.exports = {buildMaster};
