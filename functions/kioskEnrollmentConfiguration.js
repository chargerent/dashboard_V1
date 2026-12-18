'use strict';

const {HttpsError} = require('firebase-functions/v2/https');
const {hardwareNumbers, hardwareChoices, hardwareText, pricingFields, serialPorts} = require('./kioskEnrollmentFields.mjs');
const {calculateRateArray} = require('./kioskPricingRates.mjs');
const {PLANS} = require('./kioskSetupPricing');
const {resolveKioskOffer} = require('./kioskTerminal');
const {returnCharge} = require('./ctf7Rental');

const fail = message => {throw new HttpsError('invalid-argument',message);};
const present = value => value!==undefined&&value!==null&&String(value).trim()!=='';
const currencyByMarket = {US:'US',CA:'CAN',FR:'EUR'};
const codePlans = [...PLANS.filter(plan=>plan!=='EVENT - COMP'),'PURCHASE - HOURLY'];

function numeric(value,{label,min,max,step=1}) {
  const number=Number(value);
  if (!present(value)||!['number','string'].includes(typeof value)||!Number.isFinite(number)||number<min||number>max||
    (step!=='any'&&Math.abs(number/step-Math.round(number/step))>0.000001)) fail('Enter a valid '+label.toLowerCase()+'.');
  return number;
}

function readHardwareSettings(hardware={}) {
  const values={...hardware,screen:String(hardware.screen||'').toUpperCase().replace(/IN$/,''),
    quarantineTime:hardware.quarantine?.time,quarantineUnit:hardware.quarantine?.unit};
  const options=hardwareChoices.filter(({name,options})=>options.includes(String(values[name]))).map(({name})=>[name,String(values[name])]);
  const fields=[...hardwareNumbers,...hardwareText,{name:'serialPort'}].filter(({name})=>present(values[name])).map(({name})=>[name,values[name]]);
  return Object.fromEntries([...fields,...options]);
}

function normalizeHardwareSettings(input, vendor, checkoutExecution) {
  if(input==null)return {};
  if(typeof input!=='object'||Array.isArray(input))fail('Enter valid hardware settings.');
  const result=Object.fromEntries(hardwareNumbers.filter(({name})=>present(input[name])).map(field=>[field.name,numeric(input[field.name],field)]));
  for(const {name,label,options} of hardwareChoices) {
    if(!present(input[name]))continue;
    const value=String(input[name]).trim();
    if(!options.includes(value))fail('Choose a valid '+label.toLowerCase()+'.');
    result[name]=value;
  }
  for(const {name,label} of hardwareText) {
    if(!present(input[name]))continue;
    const value=String(input[name]).trim();
    if(value.length>160||/[\s@?#]/.test(value))fail('Enter a valid '+label.toLowerCase()+'.');
    result[name]=value;
  }
  if(vendor==='besiter'&&result.slotsPerBoard&&result.slotsPerBoard!==4)fail('Besiter boards have four slots.');
  if(checkoutExecution==='local'&&present(input.serialPort)) {
    if(!serialPorts[vendor]?.includes(input.serialPort))fail('Choose a serial port supported by this station vendor.');
    result.serialPort=input.serialPort;
  }
  return result;
}

function stationHardwareSettings(values) {
  const {quarantineTime,quarantineUnit,screen,hrate,...fields}=values;
  return {...fields,
    ...(present(quarantineTime)||quarantineUnit?{quarantine:{time:quarantineTime??0,unit:quarantineUnit||'min'}}:{}),
    ...(screen?{screen:screen==='NO SCREEN'?screen:screen+'IN'}:{}),
    ...(hrate?{hrate:Number(hrate)}:{}),
  };
}

function normalizeCodePricing(input, market, gatewayOption) {
  if(!input||typeof input!=='object'||Array.isArray(input))fail('Enter valid rental pricing.');
  const text=String(input.text||'').trim().toUpperCase();
  if(!codePlans.includes(text))fail('Choose a pricing structure supported by Stripe QR checkout.');
  const profile=String(input.profile||'').trim();
  if(!profile||profile.length>100)fail('Enter the pricing profile name.');
  if(!['PURCHASE','LEASE'].includes(input.kioskmode))fail('Choose Purchase or Lease for the kiosk mode.');
  const fields=pricingFields.filter(field=>field.name!=='hourlyprice'||text==='PURCHASE - HOURLY');
  const amounts=Object.fromEntries(fields.map(field=>[
    field.name,numeric(input[field.name]??(field.name==='leaseamount'?0:undefined),field),
  ]));
  const pricing={...amounts,text,profile,kioskmode:input.kioskmode,currency:currencyByMarket[market],symbol:market==='FR'?'€':'$'};
  pricing.rate=calculateRateArray(pricing);
  try {
    returnCharge(pricing,1);
    resolveKioskOffer({stationId:market+'8000',stripeMode:'live',stripeAccountCountry:market},
      {stationid:market+'8000',pricing,hardware:{gatewayoptions:gatewayOption||'FULLPRICE'}});
  } catch {
    fail('Review the authorization amount, rental limits and rate tiers for Stripe QR checkout.');
  }
  if(pricing.rate.some(tier=>tier.price>pricing.buyprice+0.000001))fail('A rate tier exceeds the non-return charge. Review the prices and rental limit.');
  return pricing;
}

module.exports={readHardwareSettings,normalizeHardwareSettings,stationHardwareSettings,normalizeCodePricing,numeric};
