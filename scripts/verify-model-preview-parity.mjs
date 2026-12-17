import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {previewFingerprint} from './profile-parity-fingerprint.mjs';

const matrix = [
  {station:'FR8015', model:'CK24', fixture:'sbm-8'},
  {station:'US8010', model:'CK40', fixture:'iaapa-45'},
  {station:'US8007', model:'CK40', fixture:'wynn-campaign-297985704'},
  {station:'US6000', model:'CTS12', fixture:'lita-2'},
];
const evidencePath=process.argv[2];
assert(evidencePath,'Provide the exact-profile comparison evidence directory.');
const root=path.resolve(evidencePath);
const json=async file=>JSON.parse(await readFile(file,'utf8'));
const signed=await json(path.join(root,'build-info.json'));
const sourceFingerprint=await previewFingerprint(process.cwd());
const checks=[];

for (const test of matrix) {
  const directory=path.join(root,test.station);
  const same=spawnSync(process.execPath,['scripts/compare-profile-parity.mjs',directory],{encoding:'utf8'});
  assert.equal(same.status,0,`${test.station}: ${same.stdout || same.stderr}`);
  const fixturePath=path.join(directory,'exact-fixture.json');
  const fixture=await json(fixturePath);
  const native=await json(path.join(directory,'native.json'));
  const browser=await json(path.join(directory,'browser.json'));
  const result=await json(path.join(directory,'comparison.json'));
  assert.equal(fixture.stationId,test.station);
  assert.equal(fixture.screen.kioskModel,test.model);
  assert.equal(result.fixtureRelease,test.fixture);
  assert.equal(native.appVersionCode,signed.versionCode,'Native evidence used a different build.');
  assert.equal(native.sourceFingerprint,signed.rendererSourceFingerprint,'Native evidence does not match the signed app.');
  assert.equal(native.renderingContract,signed.renderingContract,'Renderer contract differs from the signed app.');
  assert.equal(browser.sourceFingerprint,sourceFingerprint,'Dashboard source changed after screenshots.');
  assert.equal(result.cards,69);
  assert.equal(result.matchingCards,result.cards);
  checks.push({
    ...test,
    viewport:[fixture.screen.width,fixture.screen.height],
    fontScale:fixture.screen.fontScale,
    checkoutHeight:fixture.profile.checkout.height,
    languages:fixture.languages,
    fixtureSha256:createHash('sha256').update(await readFile(fixturePath)).digest('hex'),
    cards:result.cards,
    maxDelta:result.maxDelta,
  });
}

const isolation=await json(path.join(root,'profile-isolation.json'));
for (const key of ['passed','editWasDraftOnly','crossClientPublishRejectedAtomically',
  'unselectedSameClientKioskKeptOriginalRelease','reverseEditPreservedIaapa','priorReleasesUnchanged']) {
  assert.equal(isolation[key],true,`Profile isolation is unverified: ${key}`);
}
const totalCases=checks.reduce((total,check)=>total+check.cards,0);
await writeFile(path.join(root,'matrix-verification.json'),JSON.stringify({
  passed:true, appVersion:signed.versionCode, appSha256:signed.sha256,
  browserSourceFingerprint:sourceFingerprint, totalCases, checks, profileIsolation:isolation,
},null,2)+'\n');
console.log(`Verified ${totalCases} local card comparisons on build ${signed.versionCode} and profile isolation.`);
