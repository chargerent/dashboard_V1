import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';

const archive = readFileSync('releases/portal-1.122/portal.tar.gz');
assert.equal(createHash('sha256').update(archive).digest('hex'),
  'ad61df68a2c746ee90f7db83eb66759df65aadedcd46481d57cc97e78578828f',
  'The verified production recovery archive is missing or changed');
const root = 'dist/portal/';
const files = readdirSync(root + 'assets').filter(x => x.endsWith('.js'));
const js = files.map(x => readFileSync(root + 'assets/' + x, 'utf8')).join('\n');
for (const marker of ['partnerCommission_summary', 'commissionPolicyVersion', 'partnerRentalSince',
  'previousPartnerShares', 'Save station Wi-Fi', 'Save station pricing override',
  'No verified remote connections.', 'stationModel']) {
  assert.ok(js.includes(marker), 'Release missing dashboard capability: ' + marker);
}
for (const page of ['index.html', 'partner-password.html', 'sales-lead.html']) {
  const html = readFileSync(root + page, 'utf8');
  for (const [, asset] of html.matchAll(/(?:src|href)="\/portal\/(assets\/[^"]+)"/g)) {
    readFileSync(root + asset);
  }
}
console.log('Portal recovery archive, feature markers and entry points verified');
