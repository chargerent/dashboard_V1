/* eslint-env node */
const {parseArgs} = require('node:util');
const {readFile} = require('node:fs/promises');
const {createLibraryItemBarcodes, validBarcode, MAX_BATCH} = require('../libraryItemBarcodes');
async function main() {
  const {values} = parseArgs({options: {
    action: {type: 'string', default: 'status'}, client: {type: 'string'}, project: {type: 'string'},
    file: {type: 'string'}, actor: {type: 'string'}, stations: {type: 'string'},
    'catalog-ready': {type: 'boolean', default: false}, apply: {type: 'boolean', default: false}, help: {type: 'boolean', default: false},
  }});
  if (values.help) {
    console.log('Usage: node functions/scripts/library-barcode-pool.js --action status|import|enable|disable --client SMCL --project PROJECT');
    console.log('import: --file barcodes.json --actor NAME [--catalog-ready] [--apply]');
    console.log('enable/disable: --stations US6001,US6002 --actor NAME [--apply]');
    console.log('Imports contain a JSON array of exact barcode strings. Test-only is the default. Mutations require --apply.');
    return;
  }
  const clientId = values.client?.trim().toUpperCase();
  if (!clientId || !/^[A-Z0-9_-]{1,100}$/.test(clientId) || !values.project ||
      !['status', 'import', 'enable', 'disable'].includes(values.action)) throw new Error('Specify a valid --client, --project and --action.');
  if (values.action !== 'status' && (!values.actor?.trim() || values.actor.length > 120)) throw new Error('Mutations require --actor NAME.');
  let barcodes, stationIds;
  if (values.action === 'import') {
    if (!values.file) throw new Error('Import requires --file barcodes.json.');
    barcodes = JSON.parse(await readFile(values.file, 'utf8'));
    if (!Array.isArray(barcodes) || !barcodes.length || barcodes.length > MAX_BATCH || barcodes.some(code => !validBarcode(code)) ||
        new Set(barcodes).size !== barcodes.length) throw new Error('Import 1–200 distinct barcode strings per file.');
  }
  if (['enable', 'disable'].includes(values.action)) {
    stationIds = values.stations?.split(',').map(id => id.trim().toUpperCase());
    if (!stationIds?.length || stationIds.some(id => !/^[A-Z0-9_-]{1,100}$/.test(id))) throw new Error('Specify --stations US6001,US6002.');
  }
  const plan = {action: values.action, project: values.project, clientId, actorId: values.actor || null,
    ...(barcodes ? {inputCount: barcodes.length, catalogState: values['catalog-ready'] ? 'ready' : 'test'} : {}),
    ...(stationIds ? {stationIds} : {})};
  if (values.action !== 'status' && !values.apply) {console.log(JSON.stringify({...plan, dryRun: true}, null, 2)); return;}
  const admin = require('firebase-admin');
  const app = admin.initializeApp({projectId: values.project});
  try {
    const db = app.firestore(), service = createLibraryItemBarcodes({db});
    let result;
    if (values.action === 'status') {
      const pool = (await db.collection('libraryBarcodePools').doc(clientId).get()).data();
      result = pool ? {enabled: pool.enabled, stationIds: pool.stationIds, availableCount: pool.availableBarcodes?.length,
        assignedCount: pool.assignedCount, importedCount: pool.importedCount, lowPool: pool.availableBarcodes?.length < 20} : {configured: false};
    } else if (values.action === 'import') result = await service.importPool({clientId, barcodes, actorId: values.actor,
      catalogState: values['catalog-ready'] ? 'ready' : 'test'});
    else result = await service.configurePool({clientId, enabled: values.action === 'enable', stationIds, actorId: values.actor});
    console.log(JSON.stringify({...plan, result}, null, 2));
  } finally {await app.delete();}
}
main().catch(error => {console.error(error.message); process.exitCode = 1;});
