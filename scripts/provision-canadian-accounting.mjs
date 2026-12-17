import {createRequire} from 'node:module';
const require = createRequire(new URL('../functions/package.json', import.meta.url));
const admin = require('firebase-admin');
const {COMPANIES, ACCOUNTING_ADMIN_UID, ACCOUNTING_WADE_UID} = require('../functions/accountingCompanies.js');
const {normalizeProduct} = require('../functions/accountingProducts.js');
admin.initializeApp({credential: admin.credential.applicationDefault(), projectId: 'node-red-alerts'});
const db=admin.firestore(), apply=process.argv.includes('--apply'), company=COMPANIES['chargerent-inc'];
const [user, profile]=await Promise.all([admin.auth().getUser(ACCOUNTING_WADE_UID),db.collection('users').doc(ACCOUNTING_WADE_UID).get()]);
if(user.disabled || profile.data()?.active === false || profile.data()?.username !== 'wade') throw Error('The verified Wade login is not active; provisioning stopped.');
const root=db.collection('accounting').doc(company.id);
const result=await db.runTransaction(async tx=>{
  const [current,catalog,existing,usBank,bank]=await Promise.all([
    tx.get(root),tx.get(db.collection('accounting').doc('chargerent').collection('products').limit(201)),
    tx.get(root.collection('products').limit(201)),tx.get(db.collection('systemConfig').doc('accountingBankFeed')),
    tx.get(db.collection('systemConfig').doc('accountingBankFeed_chargerent-inc')),
  ]);
  if(catalog.size>200 || existing.size>200) throw Error('Catalog requires review.');
  if(current.exists && (current.data().legalName!==company.legalName || current.data().baseCurrency!==company.baseCurrency)) throw Error('Canadian company already exists with different settings.');
  const ids=new Set(existing.docs.map(d=>d.id));
  const products=catalog.docs.filter(d=>!ids.has(d.id)).map(d=>({id:d.id,...normalizeProduct({...d.data(),oneTimeCents:null,monthlyLeaseCents:null,eventPriceCents:null,eventPricesCents:undefined})}));
  if(products.some(product=>[product.oneTimeCents,product.monthlyLeaseCents,product.eventPriceCents].some(value=>value!==null))) throw Error('Canadian prices must be unset.');
  const plan={company:company.legalName,id:company.id,currency:company.baseCurrency,timezone:company.timezone,access:['chargerent','wade'],createCompany:!current.exists,productsToCreate:products.length,existingProducts:existing.size,prices:'Unset; enter Canadian prices',bankConnection:'Awaiting Canadian enablement and bank authorization',applied:apply};
  if(!apply)return plan;
  const stamp=admin.firestore.FieldValue.serverTimestamp();
  if(!current.exists)tx.set(root,{...company,configured:true,nextInvoiceNumber:1000,nextQuoteNumber:1000,invoiceTaxMode:'per_invoice',createdAt:stamp,updatedAt:stamp,createdByUid:ACCOUNTING_ADMIN_UID});
  for(const {id,...product}of products)tx.set(root.collection('products').doc(id),{...product,version:1,pricingSource:'Canadian catalog; prices require entry in CAD',createdAt:stamp,updatedAt:stamp});
  if(!bank.exists)tx.set(bank.ref,{provider:'stripe_financial_connections',stripeAccountId:usBank.data()?.stripeAccountId || 'acct_1UEdKlFSE6OZbgkE',...(usBank.data()?.publishableKey?{publishableKey:usBank.data().publishableKey}:{}),activationConfirmed:false,canadianAccessConfirmed:false,updatedAt:stamp,updatedByUid:ACCOUNTING_ADMIN_UID});
  tx.set(root.collection('auditEvents').doc('company_provisioned_20261129'),{action:'company.provisioned',companyId:company.id,actorUid:ACCOUNTING_ADMIN_UID,createdAt:stamp});
  return plan;
});
console.log(JSON.stringify(result,null,2));
