'use strict';

const crypto = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {HttpsError} = require('firebase-functions/v2/https');
const {enrollDeviceFromGrant} = require('./phoneControl');
const {returnCharge} = require('./ctf7Rental');
const {normalizeKioskCurrency} = require('./kioskTerminal');
const {OWNER, localHardware, localTopology} = require('./localStationBackend');
const {moduleMatches} = require('./kioskAppSetup');
const {readHardwareSettings,normalizeHardwareSettings,stationHardwareSettings,normalizeCodePricing,numeric} = require('./kioskEnrollmentConfiguration');

const CONTROLLERS = Object.freeze({
  CT8: {vendor:'besiter',boardCount:2,slotsPerBoard:4,screen:'16IN'},
  CTS6: {vendor:'lita',boardCount:1,slotsPerBoard:6},
  CTS12: {vendor:'lita',boardCount:1,slotsPerBoard:12},
  CTS18: {vendor:'lita',boardCount:1,slotsPerBoard:18},
  CK24: {vendor:'besiter',boardCount:6,slotsPerBoard:4,screen:'24IN'},
  CK40: {vendor:'besiter',boardCount:10,slotsPerBoard:4},
  CK48: {vendor:'besiter',boardCount:12,slotsPerBoard:4},
});
const MARKET_CURRENCIES = {US:'usd',CA:'cad',FR:'eur'};
const VENDORS = ['besiter','lita'];
const EXECUTION = ['local','backend'];
const CANADIAN_BROKER = 'ssl://mqtt.chargerent.ca:8883';
const YYZ_QR_STATIONS = new Set(['CA8000','CA8001','CA8003','CA8004','CA8005','CA8006','CA8007','CA8008']);
const INFO_FIELDS = ['location','place','locationtype','address','address2','city','state','zip','account','group','rep'];
const INFO_NUMBERS = [
  {name:'accountpercent',label:'Account percentage',min:0,max:100,step:0.01},
  {name:'reppercent',label:'Rep percentage',min:0,max:100,step:0.01},
  {name:'lat',label:'Latitude',min:-90,max:90,step:'any'},
  {name:'lon',label:'Longitude',min:-180,max:180,step:'any'},
];
const PRICING_FIELDS = ['text','kioskmode','currency','symbol','profile','authamount','buyprice','dailyprice',
  'hourlyprice','leaseamount','initialperiod','overdue','taxrate','rate'];
const STATION = /^(US|CA|FR)\d{4}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const MINUTE = 60_000;
const SESSION_MS = 60 * MINUTE;
const fail = (code, message) => { throw new HttpsError(code, message); };
const clean = (value, limit = 100) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const owner = station => clean(station?.info?.client || station?.info?.clientId).toUpperCase();
const stationIdOf = station => clean(station?.stationid).toUpperCase();
const moduleIdOf = module => String(module?.id || module?.moduleid || module?.moduleId || '').trim();
const backendModuleId = id => /^[A-Za-z0-9_-]{4,100}$/.test(id) && !id.startsWith('local-');
const codeRevision = value => value.settingsRevision||1;
const pricingFields = pricing => Object.fromEntries(PRICING_FIELDS.filter(key=>Object.hasOwn(pricing||{},key)).map(key=>[key,pricing[key]]));
const infoNumbers = (input,normalize=false)=>Object.fromEntries(INFO_NUMBERS.filter(({name})=>input?.[name]!=null&&input[name]!=='')
  .map(field=>[field.name,normalize?numeric(input[field.name],field):input[field.name]]));

function defaultHardware(template, defaults) {
  const vendor=defaults?.vendor ?? template?.sections?.hardware?.vendor;
  return {vendor:VENDORS.includes(vendor)?vendor:'',checkoutExecution:defaults?.checkoutExecution==='backend'?'backend':'local'};
}

function defaultCodeSettings(profile, template, pricingCurrency) {
  const saved=profile.enrollmentStationDefaults||{};
  const info=template?.sections?.info||{};
  const byCurrency=Object.keys(MARKET_CURRENCIES).find(market=>MARKET_CURRENCIES[market]===pricingCurrency?.toLowerCase());
  const {boardCount:_boardCount,slotsPerBoard:_slotsPerBoard,serialPort:_serialPort,...sharedHardware}=readHardwareSettings({
    ...template?.sections?.hardware,gatewayoptions:template?.sections?.pricing?.hardware?.gatewayoptions,
  });
  return {
    ...Object.fromEntries(INFO_FIELDS.map(key=>[key,clean(saved[key]??info[key],160)])),
    ...infoNumbers({...info,...saved}),
    address:clean(saved.address??info.address??info.stationaddress,160),
    account:clean(saved.account??info.account??profile.clientId,160),
    rep:clean(saved.rep??info.rep??profile.clientId,160),
    location:clean(saved.location||info.location||profile.name||profile.clientId,160),
    market:clean(saved.market||info.country,2).toUpperCase()||byCurrency||'',
    ...defaultHardware(template,saved),
    hardware:{...sharedHardware,...saved.hardware},
  };
}

function sharedDefaults(input) {
  const market=clean(input?.market,2).toUpperCase();
  if (!Object.hasOwn(MARKET_CURRENCIES,market)) fail('invalid-argument','Choose the country for this profile.');
  const info=Object.fromEntries(INFO_FIELDS.map(key=>[key,clean(input?.[key],160)]));
  if (!info.account||!info.group||!info.rep) fail('invalid-argument','Enter the shared account name, group and rep.');
  const vendor=clean(input?.vendor);
  if (vendor&&!VENDORS.includes(vendor)) fail('invalid-argument','Choose a supported station vendor.');
  const checkoutExecution=input?.checkoutExecution??'local';
  if (!EXECUTION.includes(checkoutExecution)) fail('invalid-argument','Choose Local or Remote for the rental controller.');
  if (vendor==='lita'&&checkoutExecution==='backend') fail('invalid-argument','Lita requires the Local rental controller.');
  return {...info,...infoNumbers(input,true),market,vendor,checkoutExecution};
}

function pricingDetails(saved, market) {
  if (!saved || !Object.keys(saved).length) {
    return {pricing:null,pricingIssue:'Save the client’s default pricing in Station settings → Pricing.'};
  }
  const pricing=pricingFields(saved);
  let currency;
  try {
    if (!clean(pricing.profile)||!clean(pricing.text)||!Array.isArray(pricing.rate)) throw Error('Incomplete pricing');
    currency=normalizeKioskCurrency(pricing.currency);
    returnCharge(pricing,1);
  } catch {
    return {pricing:null,pricingIssue:'Review the client’s pricing structure, currency and rate tiers in Station settings → Pricing.'};
  }
  const pricingIssue=market&&currency!==MARKET_CURRENCIES[market]
    ? 'The client’s pricing currency must match the enrollment country.' : null;
  return {pricing,pricingCurrency:currency.toUpperCase(),pricingIssue};
}

const defaultPricing = (template,market)=>pricingDetails(template?.sections?.pricing?.pricing,market);
const checkoutPricing = pricing=>({...pricing,webapp:true,mobileapp:true,checkoutMethods:['qr'],qrCheckout:true,cardCheckout:false});

function modelFits(controller, defaults) {
  return (!defaults?.vendor||controller.vendor===defaults.vendor)&&
    (defaults?.checkoutExecution!=='backend'||controller.vendor==='besiter');
}

const kioskTypes = Object.entries(CONTROLLERS).map(([model,controller])=>({model,...controller,available:true}));
const unconfiguredKioskType = {model:'CK100',available:false};

function hardwareFor(model, defaults, settings={}) {
  const controller=Object.hasOwn(CONTROLLERS,model)?CONTROLLERS[model]:null;
  if(!controller) fail('invalid-argument','Choose a kiosk type with a configured controller.');
  if(!modelFits(controller,defaults)) fail('invalid-argument','Choose a kiosk type for this profile’s station vendor and controller.');
  const checkoutExecution=defaults?.checkoutExecution||'local';
  return {...controller,type:model,checkoutExecution,gateway:'STRIPE',gatewayoptions:'FULLPRICE',mode:'LIVE',audio:'on',power:80,quarantine:{time:0,unit:'min'},
    ...(checkoutExecution==='local'?{billingOwner:OWNER,serialPort:controller.vendor==='besiter'?'/dev/ttySMT7':'/dev/ttyS1'}:{}),
    ...stationHardwareSettings(settings)};
}

function codeStationSettings(input,clientId) {
  const defaults=sharedDefaults(input);
  const model=clean(input.model,12).toUpperCase();
  const machine=hardwareFor(model,defaults);
  const hardwareSettings=normalizeHardwareSettings(input.hardware,machine.vendor,machine.checkoutExecution);
  if(!defaults.location) fail('invalid-argument','Enter the location name for new kiosks.');
  if(!defaults.address||!defaults.city||!defaults.zip||(defaults.market!=='FR'&&!defaults.state))
    fail('invalid-argument','Enter the full address for new kiosks, including the street, city and postal code. A state or province is required for the US and Canada.');
  if((defaults.lat===undefined)!==(defaults.lon===undefined)) fail('invalid-argument','Enter both latitude and longitude or leave both blank.');
  const {market,address,vendor,checkoutExecution,...stationInfo}=defaults;
  return {market,model,info:{...stationInfo,locationtype:stationInfo.locationtype||'event',
    ...(stationInfo.lat===undefined?{}:{autoGeocode:false}),country:market,client:clientId,address,stationaddress:[address,stationInfo.address2].filter(Boolean).join(', ')},
    hardwareDefaults:{vendor,checkoutExecution},hardwareSettings};
}

function stationController(station) {
  const hardware=station.hardware;
  if (hardware.checkoutExecution==='local') {
    const {vendor,boardCount,slotsPerBoard}=localHardware(station);
    const {moduleIds}=localTopology(station,{moduleId:''});
    if(!moduleIds.every(Boolean)) fail('failed-precondition','The local module layout is missing its module ID.');
    return {connectionMode:'direct',vendor,boardCount,slotsPerBoard,moduleIds};
  }
  const vendor=hardware.vendor||'besiter';
  const modules=station.modules||[],moduleIds=modules.map(moduleIdOf);
  if ((hardware.checkoutExecution||'backend')!=='backend'||vendor!=='besiter'||!moduleIds.length||!moduleIds.every(backendModuleId))
    fail('failed-precondition','Choose a Besiter station with a saved backend module binding.');
  const slotsPerBoard=Number(hardware.slotsPerBoard||4);
  const slots=modules.reduce((total,module)=>total+(module.slots?.length||0),0);
  const boardCount=Number(hardware.boardCount||Math.ceil(slots/slotsPerBoard)||CONTROLLERS[hardware.type]?.boardCount||0);
  return {connectionMode:'remote',vendor,boardCount,slotsPerBoard,moduleIds};
}

/** Apply the profile to compatible hardware without transferring a cabinet's module or billing ownership. */
function existingProfileConfiguration(station, plan) {
  const saved=stationController(station);
  const model=station.hardware.type;
  if(!Object.hasOwn(CONTROLLERS,model)||!modelFits(CONTROLLERS[model],plan.hardwareDefaults))
    fail('failed-precondition','This profile does not match the installed vendor or module layout. Choose a compatible profile.');
  const configured=hardwareFor(model,plan.hardwareDefaults,plan.hardwareSettings);
  if(configured.vendor!==saved.vendor||configured.boardCount!==saved.boardCount||configured.slotsPerBoard!==saved.slotsPerBoard)
    fail('failed-precondition','This profile does not match the installed vendor or module layout. Choose a compatible profile.');
  const direct=configured.checkoutExecution==='local';
  // The Canadian QR service owns checkout. Serial module ownership is independent.
  const directQr=direct&&saved.connectionMode==='remote'&&model==='CK48'&&
    YYZ_QR_STATIONS.has(stationIdOf(station))&&saved.moduleIds.length===1&&/^\d{15}$/.test(saved.moduleIds[0]);
  if(!directQr&&direct!==(saved.connectionMode==='direct'))
    fail('failed-precondition','This profile requires a different controller mode. Verify the station’s controller and checkout service first.');
  const {serialPort,...hardwareSettings}=stationHardwareSettings(plan.hardwareSettings||{});
  const hardware={...station.hardware,...hardwareSettings,type:model,vendor:configured.vendor,
    boardCount:configured.boardCount,slotsPerBoard:configured.slotsPerBoard,
    ...(serialPort&&saved.connectionMode==='direct'?{serialPort}:{})};
  return {model,hardware,saved,controller:{...saved,...(directQr?{connectionMode:'direct',directQr:true}:{})}};
}

function enrollmentCommandKey(value) {
  if(typeof value!=='string'||value.length>1024) fail('invalid-argument','This screen did not supply an enrollment encryption key.');
  const key=Buffer.from(value,'base64');
  let parsed;
  try {parsed=crypto.createPublicKey({key,format:'der',type:'spki'});}
  catch {fail('invalid-argument','The enrollment encryption key was not accepted.');}
  if(parsed.asymmetricKeyType!=='rsa'||parsed.asymmetricKeyDetails?.modulusLength!==3072||key.toString('base64')!==value)
    fail('invalid-argument','The enrollment encryption key was not accepted.');
  return value;
}

function controllerGrant(grant, prepared, identity, key, now) {
  const {stationId,provisionId,moduleIds}=prepared;
  if(!key||!grant||grant.revokedAt||grant.deviceId!==identity.deviceId||grant.stationId!==stationId||
    grant.provisionId!==provisionId||grant.moduleId!==moduleIds?.[0]||grant.boardCount!==12||
    !Number.isSafeInteger(grant.expiresAt)||grant.expiresAt<=now||grant.brokerUri!==CANADIAN_BROKER||
    grant.commandKeyHash!==crypto.createHash('sha256').update(key).digest('hex')||
    grant.encryptedCredentials?.algorithm!=='RSA-OAEP-256-MGF1-SHA1'||
    !/^[A-Za-z0-9+/]{512}$/.test(grant.encryptedCredentials?.ciphertext||''))
    fail('failed-precondition','Waiting for the automatic controller settings for this kiosk. Try again when they are ready.');
  return grant;
}

function existingProfileInfo(info, source) {
  const settings=Object.fromEntries(INFO_FIELDS.filter(key=>typeof source?.[key]==='string').map(key=>[key,clean(source[key],160)]));
  return {...info,...settings,...infoNumbers(source||{}),
    ...(settings.address?{stationaddress:source.stationaddress||[settings.address,settings.address2].filter(Boolean).join(', ')}:{}),
    ...(source?.lat!==undefined?{autoGeocode:false}:{})};
}

function createProfileEnrollment({db, admin, privateKeyPem, verifyCampaign, now = Date.now,
  createStationBase = () => ({}), issueControllerSettings}) {
  const records = db.collection('kioskProfileEnrollmentCodes');
  const codes = db.collection('kioskProfileEnrollmentLookup');
  const sessions = db.collection('kioskProfileEnrollmentSessions');
  const kiosks = db.collection('kiosks');
  const assignments = db.collection('phoneKioskAssignments');
  const devices = db.collection('phoneDevices');
  const reservations = db.collection('stationIdReservations');
  const grants = db.collection('kioskSetupGrants');
  const controllerGrants = db.collection('kioskSetupControllerGrants');
  const releases = db.collection('uiProfileAppReleases');
  const mac = (...parts) => crypto.createHmac('sha256', privateKeyPem).update(JSON.stringify(parts)).digest('hex');
  // Authorised admins can retrieve the same code without storing plaintext.
  const codeFor = (id,nonce) => (BigInt('0x' + mac('profile-code-v2',id,nonce)) % 1_000_000n).toString().padStart(6,'0');
  const legacyCodeFor = id => (BigInt('0x' + mac('profile-code',id)) % 10_000_000_000n).toString().padStart(10,'0');
  const lookup = code => codes.doc(mac('profile-code-index', code));
  const savedCode = (id,value)=>value.codeNonce===undefined?legacyCodeFor(id):codeFor(id,value.codeNonce);

  async function availableCode(tx,id) {
    for(let codeNonce=0;codeNonce<16;codeNonce++) {
      const code=codeFor(id,codeNonce),index=lookup(code);
      const existing=await tx.get(index);
      if(!existing.exists||existing.data().id===id)return {code,codeNonce,index};
    }
    fail('resource-exhausted','Could not allocate a six-digit code. Try again.');
  }

  async function withSixDigitCode(id,value) {
    if(!value.profileBased||value.codeNonce!==undefined)return value;
    const ref=records.doc(id);
    return db.runTransaction(async tx=>{
      const latest=(await tx.get(ref)).data();
      if(!latest||latest.profileId!==value.profileId||latest.clientId!==value.clientId)fail('not-found','The enrolment profile changed.');
      if(latest.codeNonce!==undefined)return latest;
      const {codeNonce,index}=await availableCode(tx,id);
      tx.set(index,{id});
      tx.update(ref,{codeNonce});
      return {...latest,codeNonce};
    });
  }
  const visible = (id, value) => ({
    id, name: value.name, active: value.active, market: value.market,
    campaign: value.campaign, profileVersion: value.profileVersion,
    ...(value.model?{model:value.model,location:clean(value.info?.location)}:{}),
    connectionMode: value.hardwareDefaults?.checkoutExecution==='backend'?'remote':'direct',
    profileBased: value.profileBased === true,
  });
  const adminRecord = (id, value) => ({...visible(id,value),
    ...(value.profileBased===true?{code:savedCode(id,value)}:{}),
    settings:{...Object.fromEntries(INFO_FIELDS.map(key=>[key,clean(value.info?.[key],160)])),...infoNumbers(value.info),
      vendor:value.hardwareDefaults?.vendor||'',hardware:value.hardwareSettings||{}},
    hardware:value.model&&Object.hasOwn(CONTROLLERS,value.model)?readHardwareSettings(hardwareFor(value.model,value.hardwareDefaults,value.hardwareSettings)):{},
    pricing:pricingFields(value.pricing),
    pricingCurrency:pricingDetails(value.pricing).pricingCurrency||'',
    settingsRevision:codeRevision(value),
  });

  async function publishedCampaign(data, actor, clientId) {
    const campaign=await verifyCampaign(data.campaignId,actor);
    if(campaign?.clientId!==clientId||campaign.id!==data.campaignId)
      fail('permission-denied','Choose a campaign that belongs to this client.');
    if(!Number.isSafeInteger(campaign.revision)||campaign.revision<1||!campaign.publishedAt)
      fail('failed-precondition','Choose a published campaign.');
    if(data.campaignRevision!==undefined&&data.campaignRevision!==campaign.revision)
      fail('aborted','The campaign revision changed. Reload before saving the code.');
    return {id:campaign.id,name:clean(campaign.name),revision:campaign.revision};
  }

  async function manage(data, actor) {
    if (!actor?.isAdmin || !actor.uid) fail('permission-denied', 'An administrator must manage enrollment codes.');
    const profileId = clean(data.profileId, 160);
    if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(profileId)) fail('invalid-argument', 'Choose a saved client profile.');
    const profileRef=db.collection('uiProfiles').doc(profileId);
    const profile=(await profileRef.get()).data();
    if (!profile?.clientId) fail('not-found', 'Save the client profile before creating a code.');
    const pricingRef=db.collection('clientStationSettings').doc(profile.clientId);
    if (data.action === 'list') {
      const [saved,snapshot]=await Promise.all([records.where('profileId', '==', profileId).get(),pricingRef.get()]);
      const template=snapshot.data();
      const defaults=defaultCodeSettings(profile,template,defaultPricing(template).pricingCurrency);
      const savedCodes=await Promise.all(saved.docs.filter(doc=>doc.data().clientId===profile.clientId)
        .map(async doc=>adminRecord(doc.id,await withSixDigitCode(doc.id,doc.data()))));
      return {defaults,kioskTypes:[...kioskTypes,unconfiguredKioskType],hardware:defaultHardware(template,defaults),...defaultPricing(template,defaults.market),
        codes:savedCodes};
    }
    if(data.action==='saveDefaults'){
      const defaults=sharedDefaults(data.defaults);
      return db.runTransaction(async tx=>{
        const [fresh,template]=await Promise.all([tx.get(profileRef),tx.get(pricingRef)]);
        if(fresh.data()?.clientId!==profile.clientId) fail('aborted','The client profile changed. Reopen enrollment codes.');
        tx.update(profileRef,{enrollmentStationDefaults:defaults});
        return {defaults,...defaultPricing(template.data(),defaults.market)};
      });
    }
    if (data.action === 'create') {
      const name=clean(data.name,64);
      if(!name||!UUID.test(data.campaignId||'')) fail('invalid-argument','Name the code and select a published campaign.');
      if(data.settings!==undefined&&(!data.settings||typeof data.settings!=='object'||Array.isArray(data.settings)))
        fail('invalid-argument','Enter the station settings for this enrollment code.');
      const template=(await pricingRef.get()).data();
      const initialSettings=defaultCodeSettings(profile,template,defaultPricing(template).pricingCurrency);
      const settings={...initialSettings,...data.settings,hardware:{...initialSettings.hardware,...data.settings?.hardware}};
      const pricingDefaults=defaultPricing(template,clean(settings.market,2).toUpperCase());
      const station=codeStationSettings(settings,profile.clientId);
      if(data.pricing===undefined&&pricingDefaults.pricingIssue) fail('failed-precondition',pricingDefaults.pricingIssue);
      const pricing=checkoutPricing(data.pricing===undefined?pricingDefaults.pricing:
        normalizeCodePricing(data.pricing,station.market,station.hardwareSettings.gatewayoptions));
      const campaign=await publishedCampaign(data,actor,profile.clientId);
      const {getChargerentAppProfile,mergeProfileSection}=await import('./uiProfileSections.mjs');
      try { mergeProfileSection(profile,profile,'chargerentApp'); }
      catch { fail('failed-precondition','Save valid Chargerent app settings before creating the code.'); }
      const appSettings=getChargerentAppProfile(profile);
      const profileVersion=Number(profile.sectionVersions?.chargerentApp||profile.version);
      if(!Number.isSafeInteger(profileVersion)||profileVersion<1) fail('failed-precondition','Save the Chargerent app profile first.');
      const releaseId = profileId + '-' + profileVersion;
      const id = crypto.randomUUID();
      const value = {
        ...station,name,active:true,profileBased:true,profileId,clientId:profile.clientId,pricing,
        profileVersion,releaseId,campaign,settingsRevision:1,
        createdBy:actor.uid, createdAt:now(),
      };
      return db.runTransaction(async tx => {
        const [pinned,fresh,template]=await Promise.all([tx.get(releases.doc(releaseId)),tx.get(profileRef),tx.get(pricingRef)]);
        const latest=fresh.data();
        if(latest?.clientId!==profile.clientId||latest.version!==profile.version||
          !isDeepStrictEqual(latest.enrollmentStationDefaults,profile.enrollmentStationDefaults))
          fail('aborted','The profile changed. Reload before creating a code.');
        if(data.pricing===undefined&&!isDeepStrictEqual(defaultPricing(template.data(),station.market),pricingDefaults))
          fail('aborted','Client pricing changed. Reload before creating a code.');
        if(!isDeepStrictEqual(defaultCodeSettings(latest,template.data(),pricingDefaults.pricingCurrency),initialSettings))
          fail('aborted','The default station settings changed. Reload before creating a code.');
        if(pinned.exists&&(pinned.data().profileId!==profileId||pinned.data().clientId!==profile.clientId||
          !isDeepStrictEqual(pinned.data().value,appSettings))) fail('failed-precondition','Save a new app profile version before creating the code.');
        const {code,codeNonce,index}=await availableCode(tx,id);
        if (!pinned.exists) tx.create(releases.doc(releaseId), {
          profileId,clientId:profile.clientId,profileVersion,publishedAt:new Date(now()).toISOString(),value:appSettings,
        });
        tx.create(records.doc(id),{...value,codeNonce});
        tx.create(index,{id});
        return {code,record:adminRecord(id,{...value,codeNonce})};
      });
    }
    const id=clean(data.id);
    if (!UUID.test(id)) fail('invalid-argument', 'Choose an enrollment code.');
    const ref=records.doc(id);
    const existing=(await ref.get()).data();
    if(existing?.profileId!==profileId||existing.clientId!==profile.clientId)
      fail('not-found','This code does not belong to the selected profile.');
    const current=await withSixDigitCode(id,existing);
    if(data.action==='update') {
      if(!current.profileBased) fail('failed-precondition','Create a replacement for this legacy enrollment code.');
      if(data.expectedRevision!==codeRevision(current)) fail('aborted','The enrollment code changed. Reload before editing it again.');
      const name=clean(data.name,64);
      if(!name||!UUID.test(data.campaignId||'')||!Number.isSafeInteger(data.campaignRevision)||
        !data.settings||typeof data.settings!=='object'||Array.isArray(data.settings))
        fail('invalid-argument','Complete the enrollment code name, campaign and station settings.');
      const station=codeStationSettings(data.settings,profile.clientId);
      const useClientPricing=data.pricing===undefined&&data.useClientPricing===true;
      const pricingSnapshot=useClientPricing?defaultPricing((await pricingRef.get()).data(),station.market):pricingDetails(current.pricing,station.market);
      if(data.pricing===undefined&&pricingSnapshot.pricingIssue) fail('failed-precondition',pricingSnapshot.pricingIssue);
      const pricing=data.pricing===undefined?pricingSnapshot.pricing:normalizeCodePricing(data.pricing,station.market,station.hardwareSettings.gatewayoptions);
      const campaign=data.campaignId===current.campaign.id&&data.campaignRevision===current.campaign.revision
        ? current.campaign : await publishedCampaign(data,actor,profile.clientId);
      const updates={...station,name,campaign,settingsRevision:codeRevision(current)+1,editedAt:now(),editedBy:actor.uid,
        ...(useClientPricing||data.pricing!==undefined?{pricing:checkoutPricing(pricing)}:{})};
      return db.runTransaction(async tx=>{
        const [fresh,client,template]=await Promise.all([tx.get(ref),tx.get(profileRef),useClientPricing?tx.get(pricingRef):null]);
        const latest=fresh.data();
        if(latest?.profileId!==profileId||latest.clientId!==profile.clientId||client.data()?.clientId!==profile.clientId||
          codeRevision(latest)!==data.expectedRevision) fail('aborted','The enrollment code changed. Reload before editing it again.');
        if(useClientPricing&&!isDeepStrictEqual(defaultPricing(template.data(),station.market),pricingSnapshot))
          fail('aborted','Client pricing changed. Reload before saving the code.');
        tx.update(ref,updates);
        return {record:adminRecord(id,{...latest,...updates})};
      });
    }
    return db.runTransaction(async tx => {
      const value=(await tx.get(ref)).data();
      if (value?.profileId!==profileId || value.clientId!==profile.clientId)
        fail('not-found', 'This code does not belong to the selected profile.');
      if (data.action==='reveal') return {code:savedCode(id,value)};
      if (data.action!=='setActive' || typeof data.active!=='boolean') fail('invalid-argument','Choose a code action.');
      tx.update(ref,{active:data.active});
      return {record:adminRecord(id,{...value,active:data.active})};
    });
  }

  async function checkCode(data, identity, request) {
    const code=clean(data.code).replace(/\s/g,'');
    if (!/^(?:\d{6}|\d{10})$/.test(code)) fail('invalid-argument','Enter the six-digit profile enrollment code.');
    const bucket=Math.floor(now()/(15*MINUTE));
    const attempts=db.collection('kioskProfileEnrollmentAttempts');
    const refs=[
      attempts.doc(mac('short-code-address-attempts',request.ip||'unknown',bucket)),
      attempts.doc(mac('short-code-device-attempts',identity.deviceId,bucket)),
    ];
    const sessionId=crypto.randomUUID();
    const result=await db.runTransaction(async tx=>{
      const counters=await Promise.all(refs.map(ref=>tx.get(ref)));
      if(counters.some(counter=>(counter.data()?.count||0)>=5)) fail('resource-exhausted','Too many code attempts. Try again later.');
      const id=(await tx.get(lookup(code))).data()?.id;
      const plan=id?(await tx.get(records.doc(id))).data():null;
      if(!plan?.active) {
        counters.forEach(counter=>tx.set(counter.ref,{count:(counter.data()?.count||0)+1,deleteAfter:new Date(now()+30*MINUTE)}));
        return null;
      }
      if(!plan.profileBased) fail('failed-precondition','Create a new code using the profile’s shared station settings.');
      tx.create(sessions.doc(sessionId),{id,plan,deviceId:identity.deviceId,expiresAt:now()+SESSION_MS});
      return {id,plan};
    });
    if(!result)fail('permission-denied','This code is invalid or disabled.');
    const {id,plan}=result;
    const types=kioskTypes.filter(type=>plan.model?type.model===plan.model:modelFits(type,plan.hardwareDefaults));
    if(plan.model&&types.length) {
      const {boardCount,slotsPerBoard}=hardwareFor(plan.model,plan.hardwareDefaults,plan.hardwareSettings);
      types[0]={...types[0],boardCount,slotsPerBoard};
    } else if(!plan.model) types.push(unconfiguredKioskType);
    return {sessionId,profile:visible(id,plan),nextStationId:await nextStationId(plan.market,ref=>ref.get()),kioskTypes:types};
  }

  async function nextStationId(market,read) {
    const snapshot=await read(kiosks.where('stationid','>=',market+'8000').where('stationid','<=',market+'8999'));
    const used=new Set(snapshot.docs.map(doc=>stationIdOf(doc.data())));
    for(let number=8000;number<=8999;number++){
      const candidate=market+number;
      if(used.has(candidate))continue;
      const reserved=await read(reservations.doc(candidate));
      if(!reserved.exists||reserved.data().active===false)return candidate;
    }
    return '';
  }

  function checkSession(session,plan,identity,allowCompleted=false) {
    if(!session || session.deviceId!==identity.deviceId || (session.expiresAt<=now()&&!(allowCompleted&&session.completedAt)))
      fail('unauthenticated','Check the enrollment code again.');
    if(!plan?.active) fail('permission-denied','This code has been disabled.');
    if(!plan.profileBased) fail('failed-precondition','Create a new code using the profile’s shared station settings.');
    if(!session.plan&&plan.editedAt>session.expiresAt-SESSION_MS) fail('aborted','This code was edited. Check it again.');
  }

  function compatible(target,plan) {
    if(!target||owner(target)!==plan.clientId||!stationIdOf(target).startsWith(plan.market)||
      !clean(target.hardware?.type)||target.active===false||target.enabled===false)return false;
    try {
      stationController(target);
      return true;
    } catch {
      return false;
    }
  }

  function availableGrant(session, manualGrant, identity) {
    for(const grant of [session.automaticControllerGrant,manualGrant]) {
      if(!grant) continue;
      try {
        return controllerGrant(grant,session.prepared,identity,session.commandEncryptionPublicKey,now());
      } catch(error) {
        if(error.code!=='failed-precondition') throw error;
      }
    }
    return null;
  }

  async function prepareAutomaticController(sessionRef, codeRef, identity, allowCompleted=false) {
    if(!issueControllerSettings)return;
    const [sessionSnapshot,codeSnapshot]=await Promise.all([sessionRef.get(),codeRef.get()]);
    const session=sessionSnapshot.data();
    checkSession(session,codeSnapshot.data(),identity,allowCompleted);
    if(!session.prepared?.directQr||availableGrant(session,null,identity))return;
    const {stationId,provisionId,moduleIds}=session.prepared;
    const manualGrant=(await controllerGrants.doc(stationId).get()).data();
    if(availableGrant(session,manualGrant,identity))return;
    const key=session.commandEncryptionPublicKey;
    const grant=await issueControllerSettings({stationId,provisionId,moduleId:moduleIds[0],
      deviceId:identity.deviceId,encryptionKey:key});
    controllerGrant(grant,session.prepared,identity,key,now());
    await db.runTransaction(async tx=>{
      const [fresh,code]=await Promise.all([tx.get(sessionRef),tx.get(codeRef)]);
      const current=fresh.data();
      checkSession(current,code.data(),identity,allowCompleted);
      if(!isDeepStrictEqual(current.prepared,session.prepared)||current.commandEncryptionPublicKey!==key)
        fail('aborted','The selected kiosk changed. Continue with the current station.');
      tx.update(sessionRef,{automaticControllerGrant:grant});
    });
  }

  async function kiosk(data,identity,request) {
    if(data.action==='profileCheckCode') return checkCode(data,identity,request);
    if(!UUID.test(data.sessionId||'')) fail('unauthenticated','Check the enrollment code again.');
    const sessionRef=sessions.doc(data.sessionId);
    const session=(await sessionRef.get()).data();
    if(session?.deviceId!==identity.deviceId) fail('unauthenticated','Check the enrollment code again.');
    const ref=records.doc(session.id), record=(await ref.get()).data();
    checkSession(session,record,identity,data.action==='profileControllerConnection');
    const plan=session.plan||record;
    if(data.action==='profileControllerConnection') {
      const prepared=session.prepared||{};
      const {stationId,provisionId,moduleIds}=prepared;
      if(!prepared.directQr||!YYZ_QR_STATIONS.has(stationId)||!session.completedAt)
        fail('failed-precondition','Apply the Direct enrollment profile on this screen first.');
      const connection=()=>db.runTransaction(async tx=>{
        const read=(collection,id)=>tx.get(db.collection(collection).doc(id)).then(snap=>snap.data());
        const [fresh,livePlan,device,binding,station,grant]=await Promise.all([
          tx.get(sessionRef).then(snap=>snap.data()),
          tx.get(ref).then(snap=>snap.data()),
          read('phoneDevices',identity.deviceId),read('phoneKioskAssignments',stationId),
          read('kiosks',provisionId),read('kioskSetupControllerGrants',stationId),
        ]);
        checkSession(fresh,livePlan,identity,true);
        const inventory=device?.inventory, terminal=inventory?.stripeTerminal||inventory?.m2Terminal;
        const inventoryAt=device?.inventoryAt?.toMillis?.()||new Date(device?.inventoryAt||0).getTime();
        const key=fresh.commandEncryptionPublicKey;
        if(!fresh.completedAt||fresh.prepared?.provisionId!==provisionId||device?.enrollmentId!==sessionRef.id||
          device.publicKey!==identity.publicKey||device.stationId!==stationId||device.deviceKind!=='integrated_kiosk'||
          device.enrollmentState!=='enrolled'||device.disabled===true||device.enabled===false||device.pendingAssignment||
          device.terminal?.enabled===true||device.terminal?.installationId||inventory?.agentStationId!==stationId||
          inventoryAt<=now()-90_000||inventory?.commandEncryptionPublicKey!==key||terminal?.configured!==false||inventory?.media?.checkoutBusy===true||
          binding?.deviceId!==identity.deviceId||binding.stationId!==stationId||binding.pendingDeviceId||
          !compatible(station,plan)||!existingProfileConfiguration(station,plan).controller.directQr)
          fail('failed-precondition','Wait for this screen’s assigned station and no-terminal status to be confirmed.');
        const moduleId=moduleIds[0];
        if(!station.modules.some(module=>moduleIdOf(module)===moduleId&&module.slots?.length===48))
          fail('failed-precondition','The kiosk’s module binding changed. Check the cabinet before continuing.');
        const settings=availableGrant(fresh,grant,identity);
        return settings ? {stationId,deviceId:identity.deviceId,moduleId,boardCount:12,
          brokerUri:settings.brokerUri,expiresAt:settings.expiresAt,encryptedCredentials:settings.encryptedCredentials} : null;
      });
      const cached=await connection();
      if(cached)return cached;
      await prepareAutomaticController(sessionRef,ref,identity,true);
      const settings=await connection();
      if(!settings)fail('failed-precondition','Waiting for the automatic controller settings for this kiosk. Try again when they are ready.');
      return settings;
    }
    if(data.action==='profileOptions') {
      const matches=await Promise.all(['info.client','info.clientId'].map(field=>kiosks.where(field,'==',plan.clientId).get()));
      const candidates=new Map(matches.flatMap(result=>result.docs.map(doc=>[doc.id,doc])));
      const stations=await Promise.all([...candidates.values()].filter(doc=>compatible(doc.data(),plan)).map(async doc=>{
        const target=doc.data(),stationId=stationIdOf(target),match=(await assignments.doc(stationId).get()).data();
        if(match?.deviceId||match?.pendingDeviceId)return null;
        const saved=stationController(target);
        try {
          const {model,controller}=existingProfileConfiguration(target,plan);
          const {connectionMode,vendor,boardCount,slotsPerBoard}=controller;
          return {stationId,name:clean(target.info?.location),model,connectionMode,vendor,boardCount,slotsPerBoard};
        } catch(error) {
          const {connectionMode,vendor,boardCount,slotsPerBoard}=saved;
          return {stationId,name:clean(target.info?.location),model:target.hardware.type,connectionMode,vendor,
            boardCount,slotsPerBoard,unavailableReason:clean(error.message,180)};
        }
      }));
      return {stations:stations.filter(Boolean).sort((a,b)=>a.stationId.localeCompare(b.stationId))};
    }
    if(data.action==='profileSelect') {
      const newStation=data.kind==='new',requested=clean(data.stationId).toUpperCase();
      const requestedModel=clean(data.model,12).toUpperCase();
      const model=plan.model||requestedModel;
      const location=plan.model?clean(plan.info?.location,160):clean(data.location);
      if(newStation&&plan.model&&requestedModel&&requestedModel!==plan.model)
        fail('invalid-argument','This enrollment code already specifies the kiosk type.');
      const remote=newStation&&plan.hardwareDefaults?.checkoutExecution==='backend';
      const remoteModuleId=remote&&typeof data.moduleId==='string'?data.moduleId.trim():'';
      if(remote&&!backendModuleId(remoteModuleId)) fail('invalid-argument','Enter the discovered backend module ID.');
      if(newStation?!location:data.kind!=='existing'||!STATION.test(requested))
        fail('invalid-argument','Choose an existing station or enter a new station location.');
      const newProvision='id-'+crypto.randomInt(1000000000,9999999999);
      const preparedStation=await db.runTransaction(async tx=>{
        const [fresh, code, assignedDevice]=await Promise.all([tx.get(sessionRef),tx.get(ref),tx.get(devices.doc(identity.deviceId))]);
        const current=fresh.data();
        checkSession(current,code.data(),identity);
        if(current.prepared) {
          const prior=current.prepared;
          if(prior.newStation!==newStation || (newStation?(prior.location!==location||prior.model!==model||remote&&prior.moduleIds?.[0]!==remoteModuleId):prior.stationId!==requested))
            fail('failed-precondition','This attempt already has a station. Continue setup on that station.');
          return prior;
        }
        if(assignedDevice.data()?.stationId) fail('failed-precondition','This screen already has a station assignment.');
        let stationId=requested,provisionId=newProvision,stationLocation=location,station;
        if(newStation) {
          const hardware=hardwareFor(model,plan.hardwareDefaults,plan.hardwareSettings);
          const pendingRef=remote?db.collection('pending').doc(remoteModuleId):null;
          if(pendingRef) {
            const [pending,stations]=await Promise.all([tx.get(pendingRef),tx.get(kiosks)]);
            if(!pending.exists||stations.docs.some(doc=>(doc.data().modules||[]).some(module=>moduleMatches(moduleIdOf(module),remoteModuleId))))
              fail('failed-precondition','This module is not in the discovered, unassigned module list. Check its backend connection.');
          }
          stationId=await nextStationId(plan.market,ref=>tx.get(ref));
          if(!stationId) fail('resource-exhausted','No station IDs are available in this country’s 8000 range.');
          const kioskRef=kiosks.doc(provisionId);
          if((await tx.get(kioskRef)).exists) fail('aborted','Retry station allocation.');
          const size=hardware.boardCount*hardware.slotsPerBoard,moduleId=remoteModuleId||'local-'+provisionId;
          const base=createStationBase({provisionid:provisionId,stationid:stationId,country:plan.market,moduleId,actorUid:plan.createdBy,kioskType:hardware.type});
          station={...base,
            stationid:stationId,provisionid:provisionId,info:{...base.info,...plan.info,location,address:plan.info.stationaddress||plan.info.address},
            hardware:{...base.hardware,...hardware},pricing:plan.pricing,
            modules:[{id:moduleId,moduleid:moduleId,online:false,slots:Array.from({length:size},(_,i)=>({position:i+1,sn:'',present:false,status:0,lock:false,locked:false}))}],
            slotscount:size,slot:size,count:0,active:true,enabled:true,status:'provisioned'};
          if(remote) {
            delete station.hardware.billingOwner;
            delete station.hardware.serialPort;
          }
          stationController(station);
          tx.create(kioskRef,station);
          // The deterministic reservation serializes concurrent ID allocation.
          tx.set(reservations.doc(stationId),{stationid:stationId,country:plan.market,active:true,provisionid:provisionId,source:'profile-enrollment'});
          if(pendingRef)tx.delete(pendingRef);
        } else {
          const [found, assigned, installations]=await Promise.all([
            tx.get(kiosks.where('stationid','==',stationId)),tx.get(assignments.doc(stationId)),
            tx.get(db.collection('kioskInstallations').where('stationId','==',stationId)),
          ]);
          station=found.docs[0]?.data();
          if(found.docs.length!==1||!compatible(station,plan)||assigned.data()?.deviceId||assigned.data()?.pendingDeviceId||
            installations.docs.some(doc=>doc.data().active===true))
            fail('failed-precondition','Choose an available station with a configured controller in this client and country.');
          provisionId=found.docs[0].id;
          stationLocation=clean(plan.info?.location)||clean(station.info?.location)||stationId;
        }
        const configuration=newStation?null:existingProfileConfiguration(station,plan);
        const controller=configuration?.controller||stationController(station);
        if(controller.directQr&&data.directQrSetup!==true)
          fail('failed-precondition','Install the updated kiosk app to apply this profile’s Direct controller setting.');
        const setup={connectionMode:configuration?.saved.connectionMode||controller.connectionMode,
          hardwareVendor:controller.vendor,paymentTerminal:'none',stripeMode:'live'};
        const prepared={newStation,stationId,provisionId,location:stationLocation,
          model:configuration?.model||station.hardware.type,...controller};
        tx.create(grants.doc(sessionRef.id),{state:'pending',stationId,market:plan.market,deviceKind:'integrated_kiosk',setup,
          setupProvisionId:provisionId,boundPublicKey:identity.publicKey,expiresAt:current.expiresAt,deleteAfter:new Date(now()+86400000)});
        tx.update(sessionRef,{prepared,...(controller.directQr?{commandEncryptionPublicKey:enrollmentCommandKey(data.commandEncryptionPublicKey)}:{})});
        return prepared;
      });
      if(preparedStation.directQr)await prepareAutomaticController(sessionRef,ref,identity);
      return preparedStation;
    }
    if(data.action!=='profileFinish'||!session.prepared) fail('failed-precondition','Prepare a station before finishing.');
    const {stationId,provisionId}=session.prepared;
    if(session.prepared.directQr&&!session.completedAt)await prepareAutomaticController(sessionRef,ref,identity);
    return enrollDeviceFromGrant({publicKey:identity.publicKey,inventory:data.inventory},{db,admin,privateKeyPem},grants.doc(sessionRef.id),
      async (tx,target)=>{
        const [fresh,code]=await Promise.all([tx.get(sessionRef),tx.get(ref)]);
        checkSession(fresh.data(),code.data(),identity);
        if(target.stationId!==stationId||target.deviceId!==identity.deviceId||!compatible(target.kiosk,plan))
          fail('failed-precondition','The station changed before setup finished.');
        const previous=session.prepared;
        const configuration=previous.newStation?null:existingProfileConfiguration(target.kiosk,plan);
        const controller=configuration?.controller||stationController(target.kiosk);
        if((configuration?.model||target.kiosk.hardware.type)!==previous.model||
          controller.vendor!==previous.vendor||controller.connectionMode!==(previous.connectionMode||'direct')||
          controller.boardCount!==previous.boardCount||controller.slotsPerBoard!==previous.slotsPerBoard||
          previous.moduleIds&&!isDeepStrictEqual(controller.moduleIds,previous.moduleIds))
          fail('failed-precondition','The profile’s controller settings changed. Check the enrollment code again.');
        if(fresh.data().completedAt) return null;
        if(previous.directQr) {
          const grant=(await tx.get(controllerGrants.doc(stationId))).data();
          if(!availableGrant(fresh.data(),grant,identity))controllerGrant(grant,previous,identity,fresh.data().commandEncryptionPublicKey,now());
        }
        const appProfile={profileId:plan.profileId,profileVersion:plan.profileVersion,releaseId:plan.releaseId,source:'profile-enrollment',
          appliedAt:new Date(now()).toISOString()};
        return ()=>{
          const ui=target.kiosk.ui;
          tx.update(kiosks.doc(provisionId),{
            ...(configuration?{hardware:configuration.hardware,info:existingProfileInfo(target.kiosk.info,plan.info)}:{}),
            pricing:plan.pricing,
            ui:{...ui,profileSections:{...ui?.profileSections,chargerentApp:appProfile}},
            enrollmentCampaign:{...plan.campaign,clientId:plan.clientId,deviceId:identity.deviceId},
          });
          tx.update(sessionRef,{completedAt:now()});
        };
      });
  }
  return {manage,kiosk};
}

module.exports={createProfileEnrollment};
