import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const admin = require('../functions/node_modules/firebase-admin');
const {migrateFlatEventPrices} = require('../functions/accountingCatalogSeed.js');
admin.initializeApp({credential: admin.credential.applicationDefault(), projectId: 'node-red-alerts'});
const apply = process.argv.includes('--apply');
const result = await migrateFlatEventPrices({db: admin.firestore(), admin, apply});
if (apply && result.before.length) {
  const directory = path.resolve('tmp/accounting-event-price-release-20261126-r3');
  await mkdir(directory, {recursive: true});
  const backup = path.join(directory, `products-before-${Date.now()}.json`);
  await writeFile(backup, JSON.stringify(result.before, null, 2) + '\n', {mode: 0o600});
  console.log(`Product backup: ${backup}`);
}
console.log(JSON.stringify({applied: result.applied, changes: result.changes}, null, 2));
