import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const admin = require('../functions/node_modules/firebase-admin');
const {seedApprovedCatalog} = require('../functions/accountingCatalogSeed.js');
const {products} = require('../functions/assets/accounting-catalog-20261126.json');
admin.initializeApp({credential: admin.credential.applicationDefault(), projectId: 'node-red-alerts'});
const result = await seedApprovedCatalog({db: admin.firestore(), admin, products, apply: process.argv.includes('--apply')});
console.log(JSON.stringify({applied: result.applied, create: result.create, skippedExisting: result.skippedExisting}, null, 2));
