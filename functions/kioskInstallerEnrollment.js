/* eslint-env node */
// Bootstrap authority is deliberately separate from Firebase admin sign-in.
// An approved SMS session may prepare ONE station for the key that requested it.
const crypto = require('node:crypto');
const {HttpsError} = require('firebase-functions/v2/https');
const {normalizeAppSetup, assertAppSetupMatchesKiosk, moduleMatches} = require('./kioskAppSetup');
const {deviceIdFromPublicKey, enrollDeviceFromGrant, assignDevice} = require('./phoneControl');
const {localHardware, localTopology, OWNER} = require('./localStationBackend');
const directory = require('./config/kioskSetupInstallers.json');
const {normalizeSetupPricing} = require('./kioskSetupPricing');
const {normalizeCheckoutMethods, pricingWithCheckoutMethods} = require('./checkoutMethods.mjs');
const {createProfileEnrollment} = require('./kioskProfileEnrollment');
const fail = (code, message) => {throw new HttpsError(code, message);};
const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const text = (value, max = 160) => String(value || '').trim().slice(0, max);
const equal = (a, b) => {const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y);};
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ?
  Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
// Configuration changes invalidate a review; live inventory/online updates do not.
const configurationVersion = k => hash(JSON.stringify(canonical({stationid: k.stationid, info: k.info || {},
  hardware: k.hardware || {}, pricing: k.pricing || {}, active: k.active !== false, enabled: k.enabled !== false,
  modules: (k.modules || []).map(m => ({id: m.id || m.moduleid || m.moduleId || '', positions: (m.slots || []).map(s => s.position)}))})));
const SESSION_MS = 60 * 60 * 1000;
const CODE_MS = 10 * 60 * 1000;
function signedIdentity(data, req, now) {
  const publicKey = text(data.publicKey, 512);
  let key;
  try {
    key = crypto.createPublicKey({key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der'});
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw Error();
  } catch {fail('unauthenticated', 'The app must generate a valid device identity.');}
  const timestamp = Number(req.get('X-Setup-Timestamp'));
  const nonce = text(req.get('X-Setup-Nonce'), 120);
  const signature = text(req.get('X-Setup-Signature'), 256);
  if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > 120000 || !/^[a-zA-Z0-9_-]{20,100}$/.test(nonce)) {
    fail('unauthenticated', 'Check the kiosk clock and retry setup.');
  }
  const body = req.rawBody;
  if (!Buffer.isBuffer(body) || body.length > 96 * 1024 || !crypto.verify('sha256',
      Buffer.concat([Buffer.from(`${timestamp}\n${nonce}\n`), body]), key, Buffer.from(signature, 'base64'))) {
    fail('unauthenticated', 'The setup request signature is invalid.');
  }
  return {publicKey, deviceId: deviceIdFromPublicKey(publicKey), nonce};
}
function stationDraft(input, setup, existingModel = '') {
  const info = {};
  for (const field of ['location', 'address', 'city', 'state', 'zip', 'client', 'account', 'group', 'rep']) info[field] = text(input?.info?.[field]);
  info.country = text(input?.info?.country, 2).toUpperCase();
  info.place = text(input?.info?.place) || 'OFFICE';
  info.locationtype = text(input?.info?.locationtype) || 'event';
  info.stationaddress = info.address;
  if (!['US', 'CA', 'FR'].includes(info.country) || ['location', 'address', 'city', 'zip', 'client', 'account', 'group', 'rep'].some(field => !info[field])) {
    fail('invalid-argument', 'Complete the station address, client, account, group and rep.');
  }
  if (['US', 'CA'].includes(info.country) && !info.state) fail('invalid-argument', 'Enter the station state or province.');
  const stationid = text(input?.stationId, 20).toUpperCase();
  if (!new RegExp(`^${info.country}\\d{4}$`).test(stationid)) fail('invalid-argument', 'Enter a station ID matching the address country, such as US8014.');
  const numeric = (field, min, max) => {
    const value = Number(input?.pricing?.[field]);
    if (!Number.isFinite(value) || value < min || value > max) fail('invalid-argument', `Enter a valid ${field}.`);
    return value;
  };
  const extended = normalizeSetupPricing(input, setup);
  const dailyprice = extended ? extended.pricing.dailyprice : numeric('dailyprice', 0, 10000), buyprice = extended ? extended.pricing.buyprice : numeric('buyprice', 0.01, 10000);
  const pricing = extended?.pricing || {text: 'LEASE - SIMPLE DAILY', profile: 'DEFAULT', kioskmode: 'LEASE', touch: true, webapp: true, mobileapp: true,
    dailyprice, buyprice, authamount: numeric('authamount', 0.01, 10000), initialperiod: numeric('initialperiod', 1, 720),
    overdue: numeric('overdue', 1, 365), taxrate: numeric('taxrate', 0, 100),
    currency: {US: 'US', CA: 'CAN', FR: 'EUR'}[info.country], symbol: info.country === 'FR' ? '€' : '$',
    rate: [1, 2, 3].map(day => ({time: day * 1440, price: Math.min(day * dailyprice, buyprice)}))};
  const boardCount = Number(input?.boardCount), slotsPerBoard = Number(input?.slotsPerBoard);
  if (!Number.isInteger(boardCount) || boardCount < 1 || boardCount > 12 || !Number.isInteger(slotsPerBoard) || slotsPerBoard < 1 || slotsPerBoard > 48 ||
      (setup.hardwareVendor === 'besiter' && slotsPerBoard !== 4)) fail('invalid-argument', 'Check the cabinet board and slot counts. Besiter boards have four slots.');
  const model = text(input?.model, 20).toUpperCase();
  if (!['CT3', 'CT4', 'CT8', 'CT10', 'CT12', 'CTS6', 'CTS12', 'CTS18', 'CK24', 'CK40', 'CK48'].includes(model) && (!existingModel || model !== text(existingModel, 20).toUpperCase())) fail('invalid-argument', 'Choose the machine model.');
  const hardware = {type: model, vendor: setup.hardwareVendor,
    checkoutExecution: setup.connectionMode === 'direct' ? 'local' : 'backend', gateway: 'STRIPE', gatewayoptions: extended?.gatewayOption || 'FULLPRICE',
    screen: '10', audio: 'on', mode: 'LIVE', power: 80, modules: 1, boardCount, slotsPerBoard,
    serialPort: text(input?.serialPort, 30) || (setup.hardwareVendor === 'lita' ? '/dev/ttyS1' : '/dev/ttySMT7'),
    ...(setup.connectionMode === 'direct' ? {billingOwner: OWNER} : {})};
  const kiosk = {stationid, info, hardware, pricing};
  assertAppSetupMatchesKiosk(setup, kiosk, stationid);
  return kiosk;
}
function existingStationDraft(original, input, setup, provisionId) {
  const keep = input?.keepSavedPricing === true;
  if (keep && !original.pricing?.text) fail('invalid-argument', 'Complete the Rental pricing step.');
  if (text(input?.stationId, 20).toUpperCase() !== original.stationid || text(input?.info?.country, 2).toUpperCase() !==
      String(original.info?.country || original.stationid.slice(0, 2)).trim().toUpperCase()) {
    fail('invalid-argument', 'An existing station ID and country cannot be changed during app setup.');
  }
  const normalized = stationDraft({...input, pricing: keep ? {authamount: 30, dailyprice: 3, buyprice: 30,
    initialperiod: 24, overdue: 30, taxrate: 0} : input?.pricing}, setup, original.hardware?.type);
  const selected = {...original, info: {...original.info, ...normalized.info},
    hardware: {...original.hardware, vendor: setup.hardwareVendor, checkoutExecution: normalized.hardware.checkoutExecution,
      type: normalized.hardware.type, boardCount: normalized.hardware.boardCount, slotsPerBoard: normalized.hardware.slotsPerBoard,
      serialPort: normalized.hardware.serialPort, gateway: 'STRIPE',
      gatewayoptions: keep ? original.hardware?.gatewayoptions || original.hardware?.gatewayOptions || 'FULLPRICE' : 'FULLPRICE'},
    pricing: keep ? original.pricing : normalized.pricing};
  // Keep address metadata and location type as well as the entire saved pricing plan.
  selected.info.locationtype = original.info?.locationtype || normalized.info.locationtype;
  if (setup.connectionMode === 'direct') selected.hardware.billingOwner = OWNER;
  else delete selected.hardware.billingOwner;
  const modules = original.modules || [];
  const total = normalized.hardware.boardCount * normalized.hardware.slotsPerBoard;
  if (!modules.length) {
    const moduleId = setup.connectionMode === 'direct' ? `local-${provisionId}` : text(input.moduleId, 100);
    if (!moduleId) fail('invalid-argument', 'Enter the discovered backend module ID.');
    selected.modules = [{id: moduleId, moduleid: moduleId, online: false,
      slots: Array.from({length: total}, (_, i) => ({position: i + 1, sn: '', present: false, status: 0, lock: false, locked: false}))}];
    selected.slotscount = total; selected.slot = total; selected.count = 0;
  } else if (setup.connectionMode === 'remote' && !moduleMatches(String(modules[0].id || modules[0].moduleid || modules[0].moduleId || ''), text(input.moduleId, 100))) {
    fail('failed-precondition', 'This station already has a module binding. Keep its saved backend module ID.');
  }
  if (setup.connectionMode === 'direct') {
    try {localHardware(selected); localTopology(selected, {moduleId: selected.modules[0]?.id});}
    catch {fail('failed-precondition', 'The board and slot counts must match this station’s saved module layout. Review Module layout.');}
  }
  if (setup.paymentTerminal !== 'nayax') {
    try {require('./localStationBackend').resolveLocalOffer({stationId: original.stationid, stripeMode: setup.stripeMode,
      stripeAccountCountry: selected.info.country}, selected);}
    catch {fail('failed-precondition', 'The saved rental plan is not ready for this terminal. Choose Set daily prices in Rental pricing and complete the prices.');}
  }
  return selected;
}
// App setup for an existing station only changes the selected app/controller
// settings. Its business record and rental plan are authoritative as saved.
function existingStationAppSetup(original, setup, provisionId, checkoutSelection) {
  const h = original.hardware || {}, modules = original.modules || [];
  const selected = {...original, hardware: {...h, vendor: setup.hardwareVendor,
    checkoutExecution: setup.connectionMode === 'direct' ? 'local' : 'backend'}};
  if (setup.connectionMode === 'direct') {
    const total = modules.reduce((n, m) => n + (m.slots?.length || 0), 0);
    const capacity = {CT3: 3, CT4: 4, CT8: 8, CT10: 10, CT12: 12, CTS6: 6, CTS12: 12, CTS18: 18, CK24: 24, CK40: 40, CK48: 48}[h.type];
    const slotsPerBoard = Number(h.slotsPerBoard || (setup.hardwareVendor === 'besiter' ? 4 : modules[0]?.slots?.length || capacity));
    const boardCount = Number(h.boardCount || (total ? total / slotsPerBoard : capacity ? capacity / slotsPerBoard : 0));
    const ports = setup.hardwareVendor === 'lita' ? ['/dev/ttyS1', '/dev/ttyS0'] : ['/dev/ttySMT7', '/dev/ttyS7'];
    Object.assign(selected.hardware, {billingOwner: OWNER, slotsPerBoard, boardCount,
      serialPort: ports.includes(h.serialPort) ? h.serialPort : ports[0]});
    if (!modules.length && Number.isInteger(boardCount) && boardCount >= 1 && boardCount <= 12 &&
        Number.isInteger(slotsPerBoard) && slotsPerBoard >= 1 && slotsPerBoard <= 48) {
      selected.modules = [{id: `local-${provisionId}`, moduleid: `local-${provisionId}`, online: false,
        slots: Array.from({length: boardCount * slotsPerBoard}, (_, i) => ({position: i + 1, sn: '', present: false, status: 0, lock: false, locked: false}))}];
      selected.slotscount = boardCount * slotsPerBoard; selected.slot = selected.slotscount; selected.count = 0;
    }
    try {localHardware(selected); localTopology(selected, {moduleId: selected.modules?.[0]?.id});}
    catch {fail('failed-precondition', 'This station’s saved module layout is incomplete or incompatible with the selected machine. Check its station record.');}
  } else {
    delete selected.hardware.billingOwner;
    if (!modules.some(m => m.id || m.moduleid || m.moduleId)) fail('failed-precondition', 'This station has no saved module connection. Check its station record.');
  }
  if (checkoutSelection) {
    const pricing = {...selected.pricing,
      ...(checkoutSelection.touch === undefined ? {} : {touch: checkoutSelection.touch})};
    if (checkoutSelection.methods) {
      selected.pricing = pricingWithCheckoutMethods(pricing, checkoutSelection.methods);
    } else {
      if (pricing.touch === false && ['phoneCheckout', 'barcodeCheckout', 'rfidCheckout', 'offline'].some(key => pricing[key] === true)) {
        fail('invalid-argument', 'The saved checkout methods require touchscreen checkout.');
      }
      selected.pricing = pricing;
    }
  }
  if (!['nayax', 'none'].includes(setup.paymentTerminal)) {
    selected.hardware.gateway = 'STRIPE';
    selected.hardware.gatewayoptions = h.gatewayoptions || h.gatewayOptions || 'FULLPRICE';
    try {require('./localStationBackend').resolveLocalOffer({stationId: original.stationid, stripeMode: setup.stripeMode,
      stripeAccountCountry: original.info?.country}, selected);}
    catch {fail('failed-precondition', 'This station’s saved pricing is not ready for the selected terminal. Check its station record.');}
  }
  return selected;
}
function createInstallerEnrollment({db, admin, privateKeyPem, getStripeClient, verify, now = Date.now,
  installers = directory.contacts, createStationBase = () => ({}), issueControllerSettings}) {
  const sessions = db.collection('kioskSetupSessions');
  const profileEnrollment = createProfileEnrollment({db, admin, privateKeyPem, now, createStationBase, issueControllerSettings});
  const token = (id, deviceId) => crypto.createHmac('sha256', privateKeyPem).update(`kiosk-setup-v1:${id}:${deviceId}`).digest('base64url');
  const put = (ref, values) => db.runTransaction(async tx => {tx.set(ref, values, {merge: true});});
  async function installer(id) {
    const contact = installers.find(item => item.id === id);
    if (!contact) fail('permission-denied', 'Select an approved installer.');
    const profile = (await db.collection('users').doc(contact.uid).get()).data();
    if (!profile || profile.role !== (contact.requiredRole || 'admin') || profile.active === false || profile.disabled === true) fail('permission-denied', 'This installer is not active.');
    return {...contact, profile};
  }
  async function session(data, identity) {
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(data.challengeId || '')) fail('unauthenticated', 'Verify your installer phone to continue.');
    const ref = sessions.doc(data.challengeId), value = (await ref.get()).data();
    if (!value || value.state !== 'verified' || value.expiresAt <= now() || value.publicKey !== identity.publicKey ||
        !equal(data.sessionToken, token(ref.id, identity.deviceId))) fail('unauthenticated', 'Your setup session expired. Verify your phone again; your station selection is saved.');
    const contact = await installer(value.installerId);
    if (value.phoneHash !== hash(contact.phoneE164)) fail('unauthenticated', 'The installer phone changed. Request a new code.');
    return {ref, value, contact};
  }
  async function requestCode(data, identity, req) {
    const contact = await installer(data.installerId);
    if (!/^\+[1-9]\d{7,14}$/.test(contact.phoneE164 || '')) fail('failed-precondition', 'This installer does not have an enrollment phone yet. Choose another approved installer.');
    const id = text(data.challengeId, 80);
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(id)) fail('invalid-argument', 'Start a new verification request.');
    const ref = sessions.doc(id), at = now();
    const limits = [['device', identity.deviceId, 5], ['installer', contact.uid, 8], ['ip', text(req.ip || 'unknown'), 15]];
    const allowed = await db.runTransaction(async tx => {
      const old = (await tx.get(ref)).data();
      if (old) {
        if (old.publicKey !== identity.publicKey || old.installerId !== contact.id) fail('permission-denied', 'Verification request belongs to another device.');
        return false;
      }
      const reads = [];
      for (const [kind, key, max] of limits) {
        const limitRef = db.collection('kioskSetupSmsLimits').doc(hash(`${kind}:${key}`));
        const previous = (await tx.get(limitRef)).data();
        const fresh = previous && previous.windowAt > at - 3600000;
        if (fresh && (previous.count >= max || previous.lastAt > at - 60000)) fail('resource-exhausted', 'Please wait before requesting another SMS.');
        reads.push([limitRef, {windowAt: fresh ? previous.windowAt : at, count: fresh ? previous.count + 1 : 1, lastAt: at, deleteAfter: new Date(at + 86400000)}]);
      }
      for (const [limitRef, value] of reads) tx.set(limitRef, value);
      tx.create(ref, {publicKey: identity.publicKey, deviceId: identity.deviceId, installerId: contact.id, phoneHash: hash(contact.phoneE164),
        state: 'sending', createdAt: at, codeExpiresAt: at + CODE_MS, attempts: 0, deleteAfter: new Date(at + 86400000)});
      return true;
    });
    if (allowed) {
      try {
        const result = await verify.send(contact.phoneE164);
        if (result.status !== 'pending' || !/^VE[a-f0-9]{32}$/i.test(result.sid || '')) throw Error();
        await put(ref, {state: 'sent', verificationSid: result.sid});
      } catch {
        await put(ref, {state: 'send_failed'});
        fail('unavailable', 'SMS could not be sent. Wait one minute, then request a new code.');
      }
    }
    const value = (await ref.get()).data();
    if (value.state !== 'sent') fail('failed-precondition', 'This SMS request is no longer available. Request a new code after one minute.');
    return {challengeId: id, maskedPhone: `••• ${contact.phoneE164.slice(-4)}`, expiresAt: value.codeExpiresAt, resendAt: value.createdAt + 60000};
  }
  async function verifyCode(data, identity) {
    const ref = sessions.doc(text(data.challengeId, 80));
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(ref.id) || !/^\d{6}$/.test(data.code || '')) fail('invalid-argument', 'Enter the six-digit SMS code.');
    const value = await db.runTransaction(async tx => {
      const value = (await tx.get(ref)).data();
      if (!value || value.publicKey !== identity.publicKey) fail('permission-denied', 'Request a code from this kiosk first.');
      if (value.state === 'verified' && value.expiresAt > now()) return value;
      if (value.state !== 'sent' || value.codeExpiresAt <= now() || value.attempts >= 5) fail('failed-precondition', 'This code expired or reached its attempt limit. Request a new code.');
      tx.update(ref, {attempts: value.attempts + 1});
      return value;
    });
    const contact = await installer(value.installerId);
    if (value.phoneHash !== hash(contact.phoneE164)) fail('unauthenticated', 'The installer phone changed. Request a new code.');
    if (value.state !== 'verified') {
      let result;
      try {result = await verify.check(value.verificationSid, data.code);} catch {fail('failed-precondition', 'The code is unavailable. Request a new code.');}
      if (result.status !== 'approved' || result.sid !== value.verificationSid) fail('permission-denied', 'The code is incorrect. Try again.');
      await put(ref, {state: 'verified', verifiedAt: now(), expiresAt: now() + SESSION_MS});
    }
    const current = (await ref.get()).data();
    const device = (await db.collection('phoneDevices').doc(identity.deviceId).get()).data();
    let resume = null;
    if (device?.enrollmentState === 'enrolled' && device.deviceKind === 'integrated_kiosk' && device.publicKey === identity.publicKey && device.stationId && device.setup) {
      const kiosk = await db.collection('kiosks').where('stationid', '==', device.stationId).get();
      if (kiosk.docs.length === 1) {
        resume = {stationId: device.stationId, setup: device.setup};
        await put(ref, {...resume, provisionId: kiosk.docs[0].id, enrollmentId: device.enrollmentId});
      }
    }
    return {challengeId: ref.id, sessionToken: token(ref.id, identity.deviceId), expiresAt: current.expiresAt, installer: contact.accountName, resume};
  }
  async function options(s, identity) {
    const [kiosks, assignments, reserved] = await Promise.all([
      db.collection('kiosks').get(), db.collection('phoneKioskAssignments').get(), db.collection('stationIdReservations').get(),
    ]);
    const occupied = new Map(assignments.docs.map(doc => [doc.id, doc.data()]));
    const counts = new Map();
    kiosks.docs.forEach(doc => {const id = doc.data().stationid; counts.set(id, (counts.get(id) || 0) + 1);});
    // Visibility and enrollment eligibility are separate. Never hide stations
    // because of their configuration, country, disabled state or assignment.
    const stations = kiosks.docs.filter(doc => typeof doc.data().stationid === 'string' && doc.data().stationid.trim()).map(doc => {
      const k = doc.data(), a = occupied.get(k.stationid);
      const unavailableReason = counts.get(k.stationid) > 1 ? 'Duplicate station ID. Resolve it in dashboard provisioning.' :
        !/^(US|CA|FR)\d{4}$/.test(k.stationid) ? 'This station ID is not supported by app enrollment.' :
        k.active === false || k.enabled === false ? 'This station is disabled. Enable it in the dashboard first.' :
        k.setupConfiguration?.deviceId && k.setupConfiguration.deviceId !== identity.deviceId && k.setupConfiguration.expiresAt > now() ? 'Setup is in progress on another screen.' :
        a?.pendingDeviceId ? 'A screen assignment is pending. Complete or cancel it in the dashboard.' :
        a?.deviceId && a.deviceId !== identity.deviceId ? 'Already assigned to another screen. Manage its assignment in the dashboard.' : '';
      return {stationId: k.stationid, name: k.info?.location || '', country: k.info?.country || k.stationid.slice(0, 2),
        hardwareVendor: k.hardware?.vendor || 'besiter', connectionMode: k.hardware?.checkoutExecution === 'local' ? 'direct' : 'remote',
        hardwareConfigured: Boolean(k.hardware?.vendor), connectionConfigured: Boolean(k.hardware?.checkoutExecution), available: !unavailableReason, unavailableReason};
    }).sort((a, b) => a.stationId.localeCompare(b.stationId, 'en', {numeric: true}));
    const reservedStationIds = reserved.docs.filter(doc => doc.data().active !== false && /^(US|CA|FR)8\d{3}$/.test(doc.id)).map(doc => doc.id);
    return {stations, reservedStationIds, saved: s.value.stationId ? {stationId: s.value.stationId, setup: s.value.setup} : null};
  }
  async function stationDetails(data, identity) {
    const stationId = text(data.stationId, 20).toUpperCase();
    if (!/^(US|CA|FR)\d{4}$/.test(stationId)) fail('invalid-argument', 'Select a station.');
    const [found, assignment] = await Promise.all([db.collection('kiosks').where('stationid', '==', stationId).get(),
      db.collection('phoneKioskAssignments').doc(stationId).get()]);
    if (found.docs.length !== 1) fail('failed-precondition', 'Select a station with a unique station ID.');
    const k = found.docs[0].data(), a = assignment.data();
    if (k.active === false || k.enabled === false) fail('failed-precondition', 'This station is disabled.');
    if (k.setupConfiguration?.deviceId && k.setupConfiguration.deviceId !== identity.deviceId && k.setupConfiguration.expiresAt > now()) fail('already-exists', 'Setup is in progress on another screen.');
    if (a?.pendingDeviceId || (a?.deviceId && a.deviceId !== identity.deviceId)) fail('already-exists', 'Another screen is assigned to this station.');
    const vendor = data.hardwareVendor === 'lita' ? 'lita' : 'besiter', h = k.hardware || {};
    const total = (k.modules || []).reduce((n, m) => n + (m.slots?.length || 0), 0);
    const slotsPerBoard = h.slotsPerBoard || (vendor === 'besiter' ? 4 : k.modules?.[0]?.slots?.length || 12);
    const info = Object.fromEntries(['country', 'location', 'address', 'city', 'state', 'zip', 'client', 'account', 'group', 'rep'].map(field => [field, k.info?.[field] || (field === 'country' ? stationId.slice(0, 2) : '')]));
    const pricing = Object.fromEntries(['authamount', 'dailyprice', 'buyprice', 'initialperiod', 'overdue', 'taxrate'].map(field => [field, k.pricing?.[field] ?? '']));
    let checkoutMethods;
    try {checkoutMethods = normalizeCheckoutMethods(k.pricing?.checkoutMethods);} catch { /* Infer legacy methods below. */ }
    checkoutMethods ||= k.pricing?.offline === true ? ['button'] :
      [k.pricing?.cardCheckout !== false ? 'card' : null, k.pricing?.qrCheckout === true ? 'qr' : null,
        k.pricing?.phoneCheckout === true ? 'phone' : null, k.pricing?.barcodeCheckout === true ? 'barcode' : null,
        k.pricing?.rfidCheckout === true ? 'rfid' : null].filter(Boolean);
    return {configurationVersion: configurationVersion(k), station: {stationId, info, pricing,
      checkoutMethods, touch: k.pricing?.touch !== false,
      keepSavedPricing: Boolean(k.pricing?.text), pricingPlan: text(k.pricing?.text), model: h.type || '',
      boardCount: h.boardCount || (total ? Math.ceil(total / slotsPerBoard) : 1), slotsPerBoard,
      serialPort: h.serialPort || (vendor === 'lita' ? '/dev/ttyS1' : '/dev/ttySMT7'),
      moduleId: text(k.modules?.[0]?.id || k.modules?.[0]?.moduleid || k.modules?.[0]?.moduleId, 100)}};
  }
  async function controllerConnection(s, identity) {
    const {stationId, provisionId, setup} = s.value;
    if (stationId !== 'CA8007' || !/^id-\d+$/.test(provisionId || '') ||
        setup?.paymentTerminal !== 'none' || setup?.hardwareVendor !== 'besiter') {
      fail('failed-precondition', 'Automatic controller settings are unavailable for this setup.');
    }
    return db.runTransaction(async tx => {
      const read = (collection, id) => tx.get(db.collection(collection).doc(id)).then(snapshot => snapshot.data());
      const [grant, device, assignment, station, currentSession] = await Promise.all([
        read('kioskSetupControllerGrants', stationId), read('phoneDevices', identity.deviceId),
        read('phoneKioskAssignments', stationId), read('kiosks', provisionId), tx.get(s.ref).then(snapshot => snapshot.data()),
      ]);
      const inventory = device?.inventory;
      const key = inventory?.commandEncryptionPublicKey;
      const terminal = inventory?.stripeTerminal || inventory?.m2Terminal;
      if (currentSession?.state !== 'verified' || currentSession.expiresAt <= now() ||
          currentSession.stationId !== stationId || currentSession.provisionId !== provisionId ||
          currentSession.setup?.paymentTerminal !== 'none' || currentSession.publicKey !== identity.publicKey ||
          device?.enrollmentState !== 'enrolled' || device.deviceKind !== 'integrated_kiosk' ||
          device.enrollmentId !== (currentSession.enrollmentId || s.ref.id) ||
          device.stationId !== stationId || device.publicKey !== identity.publicKey ||
          device.disabled === true || device.enabled === false || device.pendingAssignment ||
          device.terminal?.enabled === true || device.terminal?.installationId ||
          inventory?.agentStationId !== stationId || terminal?.configured !== false ||
          inventory?.media?.checkoutBusy === true ||
          assignment?.deviceId !== identity.deviceId || assignment.stationId !== stationId || assignment.pendingDeviceId) {
        fail('failed-precondition', 'Complete no-terminal registration for this screen first.');
      }
      if (!grant || grant.revokedAt || grant.deviceId !== identity.deviceId || grant.stationId !== stationId ||
          grant.provisionId !== provisionId || !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= now() ||
          typeof key !== 'string' || grant.commandKeyHash !== hash(key) ||
          station?.stationid !== stationId || station.info?.country !== 'CA' || station.hardware?.type !== 'CK48' ||
          station.active === false || station.enabled === false ||
          grant.brokerUri !== 'ssl://mqtt.chargerent.ca:8883' || grant.boardCount !== 12 ||
          !/^\d{15}$/.test(grant.moduleId || '') || !station.modules?.some(module =>
            String(module.id || module.moduleid) === grant.moduleId && module.slots?.length === 48) ||
          grant.encryptedCredentials?.algorithm !== 'RSA-OAEP-256-MGF1-SHA1' ||
          !/^[A-Za-z0-9+/]{512}$/.test(grant.encryptedCredentials?.ciphertext || '')) {
        fail('failed-precondition', 'Automatic controller settings are unavailable for this screen.');
      }
      return {stationId, deviceId: identity.deviceId, moduleId: grant.moduleId, boardCount: 12,
        brokerUri: grant.brokerUri, expiresAt: grant.expiresAt, encryptedCredentials: grant.encryptedCredentials};
    });
  }
  async function saveStation(data, s, identity) {
    const setup = normalizeAppSetup(data.setup);
    if (!setup) fail('invalid-argument', 'Complete the machine and payment choices.');
    if (setup.stripeMode === 'live' && !['nayax', 'none'].includes(setup.paymentTerminal) && data.liveConfirmed !== true) fail('failed-precondition', 'Confirm that this station will accept real payments.');
    const kiosk = data.createNew === true ? stationDraft(data.station, setup) : null;
    const configureExisting = !kiosk && data.configureExisting === true;
    if (configureExisting && (data.configurationConfirmed !== true || !/^[a-f0-9]{64}$/.test(data.configurationVersion || ''))) {
      fail('failed-precondition', 'Load the station details and review the setup before saving.');
    }
    const useSavedStationData = configureExisting && data.useSavedStationData === true;
    let checkoutSelection;
    if (useSavedStationData && data.checkoutSelection !== undefined) {
      const choice = data.checkoutSelection;
      if (!choice || typeof choice !== 'object' || (choice.touch !== undefined && typeof choice.touch !== 'boolean')) {
        fail('invalid-argument', 'Choose valid checkout settings.');
      }
      let methods;
      try {methods = normalizeCheckoutMethods(choice.methods);} catch (error) {fail('invalid-argument', error.message);}
      if (methods && (methods.some(method => ['qr', 'rfid'].includes(method)) ||
          methods.includes('card') !== (setup.paymentTerminal !== 'none') ||
          setup.connectionMode !== 'direct' && methods.some(method => method !== 'card'))) {
        fail('invalid-argument', 'Checkout methods must match the station controller and payment terminal.');
      }
      checkoutSelection = {methods, touch: choice.touch};
    }
    const draftHash = configureExisting ? hash(JSON.stringify(canonical(useSavedStationData ? {setup, useSavedStationData: true,
      ...(checkoutSelection ? {checkoutSelection} : {})} : {setup, station: data.station}))) : '';
    const stationId = kiosk?.stationid || text(data.stationId, 20).toUpperCase();
    if (!/^(US|CA|FR)\d{4}$/.test(stationId)) fail('invalid-argument', 'Select a station.');
    const provisionId = s.value.provisionId || `id-${crypto.randomInt(1000000000, 9999999999)}`;
    const remoteModuleId = (kiosk || (configureExisting && !useSavedStationData)) && setup.connectionMode === 'remote' ? text(data.station?.moduleId, 100) : '';
    if ((kiosk || (configureExisting && !useSavedStationData)) && setup.connectionMode === 'remote' && !/^[A-Za-z0-9_-]{4,100}$/.test(remoteModuleId)) fail('invalid-argument', 'Enter the discovered backend module ID.');
    await db.runTransaction(async tx => {
      const current = (await tx.get(s.ref)).data();
      const devices = (await tx.get(db.collection('phoneDevices').doc(identity.deviceId))).data();
      const assigned = (await tx.get(db.collection('phoneKioskAssignments').doc(stationId))).data();
      const found = await tx.get(db.collection('kiosks').where('stationid', '==', stationId));
      const reservation = (await tx.get(db.collection('stationIdReservations').doc(stationId))).data();
      const allKiosks = remoteModuleId ? await tx.get(db.collection('kiosks')) : null;
      const pendingModule = remoteModuleId ? (await tx.get(db.collection('pending').doc(remoteModuleId))).data() : null;
      const newRef = kiosk ? db.collection('kiosks').doc(provisionId) : null;
      const existingProvision = newRef ? (await tx.get(newRef)).data() : null;
      const grantRef = db.collection('kioskSetupGrants').doc(s.ref.id);
      const grant = (await tx.get(grantRef)).data();
      const installations = configureExisting ? await tx.get(db.collection('kioskInstallations').where('stationId', '==', stationId)) : null;
      const reservations = configureExisting ? await tx.get(db.collection('kioskTerminalReservations').where('stationId', '==', stationId)) : null;
      if (current.state !== 'verified' || current.expiresAt <= now()) fail('unauthenticated', 'Verify your phone again.');
      if (current.stationId && current.stationId !== stationId) fail('failed-precondition', `This session already prepared ${current.stationId}. You selected ${stationId}. Finish the prepared station, or start a new SMS session to change the selection.`);
      // Firestore map field order can differ from both the request and the
      // enrolled device record. Only changed values should reject a retry.
      if (current.stationId && JSON.stringify(canonical(current.setup)) !== JSON.stringify(canonical(setup))) fail('failed-precondition', `This session already prepared ${stationId} with different machine or payment choices. Restore those choices, or start a new SMS session to change them.`);
      if (devices?.stationId && devices.stationId !== stationId) fail('failed-precondition', `This app identity is already assigned to ${devices.stationId}. Use a new installation identity or move it from the dashboard.`);
      if ((assigned?.deviceId && assigned.deviceId !== identity.deviceId) || assigned?.pendingDeviceId) fail('already-exists', 'Another screen is assigned to this station.');
      let selected;
      if (kiosk) {
        if (found.docs.length && existingProvision?.setupSessionId !== s.ref.id) fail('already-exists', 'This station ID already exists. Choose the existing station or another ID.');
        if (reservation && reservation.active !== false && reservation.setupSessionId !== s.ref.id) fail('already-exists', 'This station ID is reserved.');
        if (existingProvision && existingProvision.setupSessionId !== s.ref.id) fail('already-exists', 'Provision identity collision. Restart setup.');
        if (!existingProvision && remoteModuleId && (!pendingModule || allKiosks.docs.some(doc => (doc.data().modules || []).some(m => moduleMatches(String(m.id || m.moduleid || ''), remoteModuleId)) && doc.id !== provisionId))) {
          fail('failed-precondition', 'This module is not in the discovered, unassigned module list. Check its backend connection.');
        }
        if (existingProvision?.setupDraftHash && existingProvision.setupDraftHash !== hash(JSON.stringify(kiosk))) {
          fail('failed-precondition', 'These station details were already saved. Select the existing station to continue with its saved address and prices.');
        }
        selected = existingProvision || {...createStationBase({provisionid: provisionId, stationid: stationId,
          country: kiosk.info.country, moduleId: remoteModuleId || `local-${provisionId}`, actorUid: s.contact.uid, kioskType: kiosk.hardware.type}), ...kiosk,
          provisionid: provisionId, active: true, enabled: true, status: 'provisioned', setupSessionId: s.ref.id,
          setupCreatedBy: s.contact.uid, setupCreatedAt: new Date(now()).toISOString(), setupDraftHash: hash(JSON.stringify(kiosk))};
        const slots = kiosk.hardware.boardCount * kiosk.hardware.slotsPerBoard;
        if (!existingProvision) {
          selected.modules = [{id: remoteModuleId || `local-${provisionId}`, moduleid: remoteModuleId || `local-${provisionId}`,
            online: false, slots: Array.from({length: slots}, (_, i) => ({position: i + 1, sn: '', present: false, status: 0, lock: false, locked: false}))}];
          selected.slotscount = slots; selected.slot = slots; selected.count = 0;
          if (setup.connectionMode === 'direct') {localHardware(selected); localTopology(selected, {moduleId: selected.modules[0].id});}
          tx.create(newRef, selected);
          // A shared deterministic document serializes concurrent allocations,
          // including attempts whose station query was initially empty.
          tx.set(db.collection('stationIdReservations').doc(stationId), {stationid: stationId, country: kiosk.info.country,
            active: true, provisionid: provisionId, setupSessionId: s.ref.id, source: 'native-kiosk-setup', createdBy: s.contact.uid});
          if (remoteModuleId) tx.delete(db.collection('pending').doc(remoteModuleId));
        }
      } else {
        if (found.docs.length !== 1) fail('not-found', 'The selected station was not found.');
        selected = found.docs[0].data();
        if (selected.active === false || selected.enabled === false) fail('failed-precondition', 'This station is disabled.');
        if (selected.setupConfiguration?.deviceId && selected.setupConfiguration.deviceId !== identity.deviceId && selected.setupConfiguration.expiresAt > now()) {
          fail('already-exists', 'Setup is in progress on another screen.');
        }
        if (configureExisting) {
          const version = configurationVersion(selected);
          const retry = current.configurationDraftHash === draftHash && current.configurationAppliedVersion === version;
          if (!retry) {
            if (current.configurationDraftHash) fail('failed-precondition', 'These reviewed details were already saved. Start a new setup session to change them.');
            if (version !== data.configurationVersion) fail('aborted', 'Station settings changed. Return to Station, refresh its details and review again.');
            if (devices?.terminal?.enabled === true || devices?.inventory?.media?.checkoutBusy === true || devices?.pendingAssignment ||
                installations.docs.some(doc => doc.data().active === true) || reservations.docs.some(doc => {
                  const expiresAt = doc.data().expiresAt;
                  return (expiresAt?.toMillis?.() || new Date(expiresAt || 0).getTime()) > now();
                })) fail('failed-precondition', 'This station has an active payment installation or checkout. Finish it and disable its terminal before changing setup.');
            if (!selected.modules?.length && remoteModuleId && (!pendingModule || allKiosks.docs.some(doc => doc.id !== found.docs[0].id &&
                (doc.data().modules || []).some(m => moduleMatches(String(m.id || m.moduleid || m.moduleId || ''), remoteModuleId))))) {
              fail('failed-precondition', 'This module is not in the discovered, unassigned module list. Check its backend connection.');
            }
            const hadModules = Boolean(selected.modules?.length);
            selected = useSavedStationData ? existingStationAppSetup(selected, setup, found.docs[0].id, checkoutSelection) :
              existingStationDraft(selected, data.station, setup, found.docs[0].id);
            tx.update(found.docs[0].ref, {...selected, setupConfiguration: {sessionId: s.ref.id, installerUid: s.contact.uid, deviceId: identity.deviceId, expiresAt: current.expiresAt,
              reviewedVersion: version, appliedVersion: configurationVersion(selected), updatedAt: new Date(now()).toISOString()}});
            if (!hadModules && remoteModuleId) tx.delete(db.collection('pending').doc(remoteModuleId));
          }
        }
      }
      assertAppSetupMatchesKiosk(setup, selected, stationId);
      const selectedProvision = kiosk ? provisionId : found.docs[0].id;
      tx.update(s.ref, {stationId, setup, provisionId: selectedProvision, enrollmentId: s.ref.id, liveConfirmed: data.liveConfirmed === true,
        ...(configureExisting ? {configurationDraftHash: draftHash, configurationAppliedVersion: configurationVersion(selected)} : {})});
      tx.set(grantRef, {state: grant?.state || 'pending', stationId, market: stationId.slice(0, 2), deviceKind: 'integrated_kiosk',
        setup, setupProvisionId: selectedProvision, boundPublicKey: identity.publicKey, expiresAt: current.expiresAt, createdBy: s.contact.uid,
        deleteAfter: new Date(now() + 86400000)}, {merge: true});
    });
    return {stationId, setup, paymentPending: setup.paymentTerminal === 'nayax'};
  }
  async function status(s, identity) {
    const device = (await db.collection('phoneDevices').doc(identity.deviceId).get()).data();
    if (!device || device.stationId !== s.value.stationId || device.enrollmentId !== (s.value.enrollmentId || s.ref.id)) return {enrolled: false};
    const inventory = device.inventory || {}, terminal = device.terminal || {}, setup = s.value.setup;
    const assignment = (await db.collection('phoneKioskAssignments').doc(s.value.stationId).get()).data();
    const installation = /^[a-f0-9]{64}$/.test(terminal.installationId || '') ?
      (await db.collection('kioskInstallations').doc(terminal.installationId).get()).data() : null;
    const kiosk = (await db.collection('kiosks').doc(s.value.provisionId).get()).data();
    let hardwareMatches = false;
    try {assertAppSetupMatchesKiosk(setup, kiosk, device.stationId); hardwareMatches = kiosk?.stationid === device.stationId && kiosk.active !== false && kiosk.enabled !== false;} catch { /* A changed station cannot be commissioned. */ }
    const assigned = assignment?.deviceId === identity.deviceId && !assignment?.pendingDeviceId && installation?.active === true &&
      installation.confirmationState === 'confirmed' && installation.deviceId === identity.deviceId && installation.stationId === device.stationId &&
      installation.stripeMode === setup.stripeMode && installation.stripeReaderType === setup.paymentTerminal &&
      installation.provisionId === s.value.provisionId && hardwareMatches;
    const inventoryAt = device.inventoryAt?.toMillis?.() || new Date(device.inventoryAt || 0).getTime();
    const fresh = inventoryAt > now() - 90000;
    const reported = inventory.stripeTerminal || inventory.m2Terminal || {}, modules = inventory.media?.moduleControl || {};
    const configurationApplied = assigned && inventory.agentStationId === device.stationId &&
      terminal.enabled === true && terminal.state === 'ready' && terminal.stationId === device.stationId && !device.pendingAssignment &&
      terminal.stripeMode === setup.stripeMode && terminal.stripeReaderType === setup.paymentTerminal &&
      !!terminal.installationId && reported.installationId === terminal.installationId && reported.stationId === device.stationId &&
      reported.stripeMode === setup.stripeMode && reported.readerType === setup.paymentTerminal && reported.hardwareVendor === setup.hardwareVendor &&
      reported.checkoutExecution === (setup.connectionMode === 'direct' ? 'local' : 'backend');
    const cardRequired = (kiosk?.pricing?.phoneCheckout === true || kiosk?.pricing?.barcodeCheckout === true) ? kiosk.pricing.cardCheckout !== false : kiosk?.pricing?.offline !== true;
    const paymentReady = configurationApplied && (!cardRequired || reported.readerReady === true);
    const moduleReady = configurationApplied && (setup.connectionMode === 'direct' ? modules.inventoryFresh === true && modules.state === 'ready' && modules.hardwareVendor === setup.hardwareVendor : inventory.media?.stationLinkConnected === true);
    return {enrolled: true, stationId: device.stationId, inventoryAt, installationId: terminal.installationId || '', fresh, paymentReady: fresh && paymentReady,
      moduleReady: fresh && moduleReady, configurationApplied,
      ready: fresh && paymentReady && moduleReady, paymentPending: setup.paymentTerminal === 'nayax', cardRequired,
      readerMessage: text(reported.connectionMessage || reported.connectionLastError, 300), moduleMessage: text(modules.message, 300),
      error: text(device.assignmentError?.message || terminal.message, 300),
      pending: !!device.pendingAssignment};
  }
  return async function handle(data, req) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail('invalid-argument', 'A kiosk setup request is required.');
    const identity = signedIdentity(data, req, now());
    // Persist nonces transactionally, even before SMS, so signatures cannot be replayed.
    await db.runTransaction(async tx => {
      const ref = db.collection('kioskSetupNonces').doc(hash(`${identity.deviceId}:${identity.nonce}`));
      if ((await tx.get(ref)).exists) fail('unauthenticated', 'Setup request was already received. Retry.');
      tx.create(ref, {deleteAfter: new Date(now() + 5 * 60000)});
    });
    if (data.action === 'installers') {
      const contacts = [];
      for (const entry of installers) {
        try {const c = await installer(entry.id); contacts.push({id: c.id, name: c.accountName, available: !!c.phoneE164, maskedPhone: c.phoneE164 ? `••• ${c.phoneE164.slice(-4)}` : 'Phone not configured'});} catch { /* An inactive account is never selectable. */ }
      }
      return {installers: contacts};
    }
    if (data.action === 'requestCode') return requestCode(data, identity, req);
    if (data.action === 'verifyCode') return verifyCode(data, identity);
    if (['profileCheckCode', 'profileOptions', 'profileSelect', 'profileFinish', 'profileControllerConnection'].includes(data.action))
      return profileEnrollment.kiosk(data, identity, req);
    const s = await session(data, identity);
    if (data.action === 'options') return options(s, identity);
    if (data.action === 'stationDetails') return stationDetails(data, identity);
    if (data.action === 'saveStation') return saveStation(data, s, identity);
    if (!s.value.stationId) fail('failed-precondition', 'Select and review the station first.');
    if (data.action === 'controllerConnection') return controllerConnection(s, identity);
    if (data.action === 'enroll') return enrollDeviceFromGrant({publicKey: identity.publicKey, inventory: data.inventory},
        {db, admin, privateKeyPem}, db.collection('kioskSetupGrants').doc(s.ref.id));
    if (data.action === 'configure') {
      const device = (await db.collection('phoneDevices').doc(identity.deviceId).get()).data();
      if (!device || device.stationId !== s.value.stationId || device.enrollmentId !== (s.value.enrollmentId || s.ref.id) || device.publicKey !== identity.publicKey) fail('permission-denied', 'Enroll this kiosk before provisioning its terminal.');
      if (s.value.setup.paymentTerminal === 'nayax') return {paymentPending: true, message: 'Nayax activation requires the provider integration. App enrollment is saved; payment setup remains pending.'};
      return assignDevice({deviceId: identity.deviceId, stationId: s.value.stationId,
        terminalEnabled: s.value.setup.paymentTerminal !== 'none', stripeMode: s.value.setup.stripeMode, setup: s.value.setup},
      {uid: s.contact.uid, profile: s.contact.profile, isAdmin: true}, {db, admin, privateKeyPem, getStripeClient});
    }
    if (data.action === 'status') return status(s, identity);
    if (data.action === 'finish') {
      const readiness = await status(s, identity);
      if (!readiness.ready || data.physicallyTested !== true) fail('failed-precondition', 'Wait for every ready check and confirm a physical rental and return test.');
      await db.runTransaction(async tx => {
        const deviceRef = db.collection('phoneDevices').doc(identity.deviceId);
        const device = (await tx.get(deviceRef)).data();
        const current = (await tx.get(s.ref)).data();
        const installation = (await tx.get(db.collection('kioskInstallations').doc(readiness.installationId))).data();
        const assignment = (await tx.get(db.collection('phoneKioskAssignments').doc(s.value.stationId))).data();
        const kioskRef = db.collection('kiosks').doc(s.value.provisionId);
        const kiosk = (await tx.get(kioskRef)).data();
        if (current.state !== 'verified' || current.expiresAt <= now() || device.stationId !== s.value.stationId ||
            device.terminal?.installationId !== readiness.installationId || device.pendingAssignment ||
            installation?.active !== true || installation.confirmationState !== 'confirmed' || installation.deviceId !== identity.deviceId ||
            assignment?.deviceId !== identity.deviceId || assignment.pendingDeviceId ||
            (device.inventoryAt?.toMillis?.() || new Date(device.inventoryAt || 0).getTime()) !== readiness.inventoryAt ||
            !kiosk || kiosk.stationid !== device.stationId || kiosk.active === false || kiosk.enabled === false) fail('failed-precondition', 'Station configuration changed. Refresh setup before finishing.');
        assertAppSetupMatchesKiosk(s.value.setup, kiosk, device.stationId);
        const attestation = {completedAt: new Date(now()).toISOString(), installerUid: s.contact.uid, deviceId: identity.deviceId,
          stationId: device.stationId, installationId: readiness.installationId, stripeMode: s.value.setup.stripeMode,
          inventoryAt: readiness.inventoryAt, rentalAndReturnTestAttested: true};
        tx.set(deviceRef, {setupStatus: 'complete', setupCompletion: attestation}, {merge: true});
        tx.set(kioskRef, {nativeSetup: attestation}, {merge: true});
        tx.update(s.ref, {completedAt: now()});
      });
      return {ok: true, stationId: s.value.stationId, complete: true};
    }
    fail('invalid-argument', 'Unknown kiosk setup action.');
  };
}
async function pruneInstallerSetup({db, now = Date.now}) {
  let deleted = 0;
  for (const name of ['kioskSetupNonces', 'kioskSetupSmsLimits', 'kioskSetupSessions', 'kioskSetupGrants']) {
    const expired = await db.collection(name).where('deleteAfter', '<=', new Date(now())).limit(400).get();
    if (!expired.docs.length) continue;
    const batch = db.batch();
    expired.docs.forEach(doc => batch.delete(doc.ref));
    await batch.commit(); deleted += expired.docs.length;
  }
  return {deleted};
}
module.exports = {createInstallerEnrollment, signedIdentity, stationDraft, pruneInstallerSetup};
