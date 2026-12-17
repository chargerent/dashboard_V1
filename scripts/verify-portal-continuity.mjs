import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';

const archive = readFileSync('releases/portal-1.122/portal.tar.gz');
assert.equal(createHash('sha256').update(archive).digest('hex'),
  '18a744235d9828a6c3b0c168b5337421048af1d2dd7feace537ca6e02f00315d',
  'The verified production recovery archive is missing or changed');
const root = 'dist/portal/';
const files = readdirSync(root + 'assets').filter(x => x.endsWith('.js'));
const js = files.map(x => readFileSync(root + 'assets/' + x, 'utf8')).join('\n');
for (const marker of ['partnerCommission_summary', 'commissionPolicyVersion', 'partnerRentalSince',
  'previousPartnerShares', 'Save station Wi-Fi', 'Save station pricing override',
  'No verified remote connections.', 'stationModel', 'missingChargerCost', 'chargerCostDeduction',
  '$18 per confirmed missing charger']) {
  assert.ok(js.includes(marker), 'Release missing dashboard capability: ' + marker);
}
for (const page of ['index.html', 'partner-password.html', 'sales-lead.html']) {
  const html = readFileSync(root + page, 'utf8');
  for (const [, asset] of html.matchAll(/(?:src|href)="\/portal\/(assets\/[^"]+)"/g)) {
    readFileSync(root + asset);
  }
}
console.log('Portal recovery archive, feature markers and entry points verified');
