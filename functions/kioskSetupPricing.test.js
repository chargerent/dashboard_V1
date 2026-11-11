/* eslint-env node */
const test=require('node:test');
const assert=require('node:assert/strict');
const {normalizeSetupPricing,PLANS}=require('./kioskSetupPricing');
const {stationDraft}=require('./kioskInstallerEnrollment');
const {terminalConfigForKiosk}=require('./phoneControl');
const setup={connectionMode:'direct',hardwareVendor:'lita',paymentTerminal:'stripe_m2',stripeMode:'test'};
const input=()=>({stationId:'US8088',info:{country:'US',location:'HQ',place:'OFFICE',locationtype:'HQ',address:'4514 Conchita Way',city:'Tarzana',state:'CA',zip:'91356-4904',client:'BESITER',account:'OCHARGELLC',group:'OCHARGELLC',rep:'OCHARGELLC'},
  model:'CT12',boardCount:1,slotsPerBoard:12,gatewayOption:'INITIALPRICE',pricing:{schemaVersion:2,checkoutMethods:['card'],currency:'US',text:'PURCHASE - SIMPLE DAILY',kioskmode:'PURCHASE',profile:'OCHARGELLC',
    authamount:1,dailyprice:1,buyprice:1,leaseamount:0,initialperiod:24,overdue:1,taxrate:0,touch:true,online:true,webapp:true,mobileapp:true,startpage:{active:true}}});
test('HQ and full pricing survive station normalization without replacing the selected plan',()=>{
  const kiosk=stationDraft(input(),setup);
  assert.equal(kiosk.info.locationtype,'HQ');assert.equal(kiosk.info.stationaddress,'4514 Conchita Way');
  assert.equal(kiosk.pricing.text,'PURCHASE - SIMPLE DAILY');assert.equal(kiosk.pricing.profile,'OCHARGELLC');
  assert.equal(kiosk.pricing.leaseamount,0);assert.equal(kiosk.hardware.gatewayoptions,'INITIALPRICE');
  assert.deepEqual(kiosk.pricing.rate,[{time:1440,price:1}]);
});
test('CTS model names are stored exactly and use the reviewed board and slot counts',()=>{
  for (const model of ['CTS12','CTS18']) {
    const value=input();value.model=model;value.slotsPerBoard=18;
    const kiosk=stationDraft(value,setup);
    assert.equal(kiosk.hardware.type,model);assert.equal(kiosk.hardware.slotsPerBoard,18);
    kiosk.modules=[{id:'local-test',slots:Array.from({length:18},(_,i)=>({position:i+1}))}];
    const config=terminalConfigForKiosk('US8088',{id:'provision-test',data:()=>kiosk},{stripeMode:'test',readerType:'stripe_m2'});
    assert.equal(config.slotsPerBoard,18);assert.equal(config.checkoutExecution,'local');
  }
});
test('every supported pricing plan produces exactly the dashboard rate schedule',async()=>{
  const {calculateRateArray}=await import('../src/utils/kioskPricing.js');
  for(const plan of PLANS){const value=input();value.pricing.text=plan;value.pricing.kioskmode=plan.startsWith('PURCHASE')?'PURCHASE':'LEASE';value.pricing.overdue=4;
    const normalized=normalizeSetupPricing(value,setup).pricing;
    assert.deepEqual(normalized.rate,calculateRateArray(normalized),plan);
  }
});
test('card prices are validated before saving; missing, malformed and fractional periods are rejected',()=>{
  for(const [field,value] of [['buyprice',''],['dailyprice','bad'],['leaseamount',-1],['authamount',.001],['initialperiod',1.5],['overdue',0],['taxrate',101]]){
    const data=input();data.pricing[field]=value;assert.throws(()=>normalizeSetupPricing(data,setup),undefined,field);
  }
  const data=input();data.pricing.authamount=0;assert.throws(()=>normalizeSetupPricing(data,setup),/0.50/);
  data.pricing.authamount=1;data.pricing.currency='EUR';assert.throws(()=>normalizeSetupPricing(data,setup),/currency/);
});
test('methods are enforced server-side and map to actual rental flags',()=>{
  const data=input();data.pricing.checkoutMethods=['card','phone'];let p=normalizeSetupPricing(data,setup).pricing;
  assert.equal(p.phoneCheckout,true);assert.equal(p.cardCheckout,true);assert.equal(p.offline,false);
  data.pricing.checkoutMethods=['phone'];p=normalizeSetupPricing(data,setup).pricing;assert.equal(p.cardCheckout,false);
  data.pricing.checkoutMethods=['button'];p=normalizeSetupPricing(data,setup).pricing;assert.equal(p.offline,true);assert.equal(p.phoneCheckout,false);
  for(const methods of [[],['qr'],['card','button'],['card','card']]){data.pricing.checkoutMethods=methods;assert.throws(()=>normalizeSetupPricing(data,setup),/checkout methods/);}
});
test('phone and button can provision zero-price local configuration without a paid offer',()=>{
  for(const method of ['phone','barcode','button']){
    const data=input();data.pricing.checkoutMethods=[method];data.pricing.authamount=0;data.pricing.dailyprice=0;data.pricing.buyprice=0;
    const kiosk=stationDraft(data,setup);kiosk.modules=[{id:'local-test',slots:Array.from({length:12},(_,i)=>({position:i+1}))}];
    const config=terminalConfigForKiosk('US8088',{id:'provision-test',data:()=>kiosk},{stripeMode:'test',readerType:'stripe_m2'});
    assert.equal(config.checkoutExecution,'local');assert.equal(config.amountCents,50);
    assert.equal(kiosk.pricing.buyprice,0);
  }
});
test('unsupported combinations cannot bypass touchscreen, direct-control or Event Comp rules',()=>{
  const data=input();data.pricing.checkoutMethods=['phone'];data.pricing.touch=false;assert.throws(()=>normalizeSetupPricing(data,setup),/touchscreen/);
  data.pricing.touch=true;assert.throws(()=>normalizeSetupPricing(data,{...setup,connectionMode:'remote'}),/direct/);
  data.pricing.text='EVENT - COMP';data.pricing.kioskmode='LEASE';assert.throws(()=>normalizeSetupPricing(data,setup),/Event Comp/);
});
test('legacy clients keep their existing pricing contract',()=>{
  const data=input();delete data.pricing.schemaVersion;assert.equal(normalizeSetupPricing(data,setup),null);
  assert.equal(stationDraft(data,setup).pricing.text,'LEASE - SIMPLE DAILY');
});
