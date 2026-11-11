/* eslint-env node */
const {HttpsError} = require('firebase-functions/v2/https');
const fail = message => {throw new HttpsError('invalid-argument', message);};
const PLANS = ['PURCHASE - SIMPLE DAILY', 'PURCHASE - MIXED DAILY', 'PURCHASE SIMPLE 24 HRS', 'PURCHASE - MIXED DAY',
  'LEASE - SIMPLE DAILY', 'LEASE - MIXED DAILY', 'EVENT - SIMPLE', 'EVENT - COMP'];
function setupRate(pricing) {
  const rate = [], day = 1440, count = pricing.overdue;
  switch (pricing.text) {
  case 'PURCHASE - SIMPLE DAILY': for (let n=1;n<=count;n++) rate.push({time:n*day,price:n*pricing.dailyprice}); break;
  case 'PURCHASE - MIXED DAILY': rate.push({time:pricing.initialperiod*60,price:pricing.authamount}); for(let n=1;n<=count;n++) rate.push({time:n*day,price:n*pricing.dailyprice}); break;
  case 'PURCHASE SIMPLE 24 HRS': rate.push({time:day,price:pricing.dailyprice}); break;
  case 'PURCHASE - MIXED DAY': rate.push({time:pricing.initialperiod*60,price:pricing.authamount},{time:day,price:pricing.dailyprice}); break;
  case 'LEASE - MIXED DAILY': rate.push({time:pricing.initialperiod*60,price:0}); for(let n=1;n<=count;n++) rate.push({time:n*day,price:n*pricing.dailyprice}); break;
  default: rate.push({time:day,price:0}); for(let n=1;n<count;n++) rate.push({time:(n+1)*day,price:n*pricing.dailyprice});
  }
  return rate;
}
function normalizeSetupPricing(input, setup) {
  const p=input.pricing;
  if (p?.schemaVersion !== 2) return null;
  const methods=p.checkoutMethods;
  if(!Array.isArray(methods)||!methods.length||methods.some(m=>!['card','phone','barcode','button'].includes(m))||new Set(methods).size!==methods.length||
      methods.includes('button')&&methods.length!==1) fail('Choose supported checkout methods. Button must be selected by itself. QR checkout is not available in this app yet.');
  if(setup.connectionMode!=='direct' && (methods.includes('phone')||methods.includes('barcode')||methods.includes('button'))) fail('Phone, Barcode and Button checkout require direct module control.');
  const numeric=(key,max=10000,integer=false)=>{
    const raw=p[key],value=Number(raw);
    if(raw===undefined||raw===null||String(raw).trim()===''||!Number.isFinite(value)||value<0||value>max||integer&&(!Number.isInteger(value)||value<1)||
        !integer&&key!=='taxrate'&&Math.abs(value*100-Math.round(value*100))>.00001) fail(`Enter a valid ${key}.`);
    return value;
  };
  const plan=String(p.text||'').trim().toUpperCase();
  if(!PLANS.includes(plan)) fail('Choose a supported rental plan.');
  const mode=plan.startsWith('PURCHASE')?'PURCHASE':'LEASE';
  if(p.kioskmode!==mode) fail('The kiosk mode must match the rental plan.');
  const country=String(input.info?.country||'').trim().toUpperCase();
  const currency={US:'US',CA:'CAN',FR:'EUR'}[country];
  if(p.currency!==currency) fail('Pricing currency must match the station country.');
  const pricing={text:plan,kioskmode:mode,currency,symbol:country==='FR'?'€':'$',profile:String(p.profile||'').trim().slice(0,100),
    authamount:numeric('authamount'),dailyprice:numeric('dailyprice'),buyprice:numeric('buyprice'),leaseamount:numeric('leaseamount'),
    initialperiod:numeric('initialperiod',720,true),overdue:numeric('overdue',365,true),taxrate:numeric('taxrate',100),
    touch:p.touch!==false,webapp:p.webapp===true,mobileapp:p.mobileapp===true,online:p.online!==false,
    startpage:{active:p.startpage?.active===true},checkoutMethods:['card','phone','barcode','button'].filter(m=>methods.includes(m)),
    phoneCheckout:methods.includes('phone'),barcodeCheckout:methods.includes('barcode'),cardCheckout:methods.includes('card'),offline:methods.includes('button')};
  if(!pricing.profile) fail('Enter the pricing profile.');
  if(!pricing.touch && (pricing.phoneCheckout||pricing.barcodeCheckout||pricing.offline)) fail('Phone, Barcode and Button checkout require touchscreen checkout.');
  const gatewayOption=String(input.gatewayOption||'FULLPRICE');
  if(!['FULLPRICE','INITIALPRICE'].includes(gatewayOption)) fail('Choose Full price or Initial price authorization.');
  if(plan==='EVENT - COMP' && (setup.connectionMode!=='direct'||methods.length!==1||methods[0]!=='card')) fail('Event Comp requires direct credit card checkout.');
  if(methods.includes('card')) {
    const amount=gatewayOption==='FULLPRICE'?pricing.buyprice:pricing.authamount;
    if(amount<.5||amount>100) fail('The selected card authorization must be between 0.50 and 100.00.');
  }
  pricing.rate=setupRate(pricing);
  return {pricing,gatewayOption};
}
module.exports={normalizeSetupPricing,setupRate,PLANS};
