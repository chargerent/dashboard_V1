/* eslint-env node */
const {createHash} = require('node:crypto');
const {buildCurrentKioskAccessRecord} = require('./kioskAccessScope');
const SECTIONS = ['info', 'wifi', 'hardware', 'pricing', 'formoptions', 'marketingoptions', 'analyticsoptions'];
const clean = value => String(value || '').trim().toUpperCase();
const owner = kiosk => clean(kiosk?.info?.client || kiosk?.info?.clientId);
const version = kiosk => Number(kiosk?.clientAssignment?.version || 0);
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const sectionHash = value => createHash('sha256').update(JSON.stringify(canonical(value || {}))).digest('hex');

// Retain the rental's original presentation/ownership even for legacy records
// that predate explicit clientId snapshots. Payment and billing fields are untouched.
function stationAtRentalTime(kiosk, rental) {
  const rawTime = rental?.rentalTime ?? rental?.failedAt;
  const time = rawTime?.toMillis?.() ?? (rawTime instanceof Date ? rawTime.getTime() : typeof rawTime === 'number' ? rawTime : Date.parse(String(rawTime || '')));
  if (!Number.isFinite(time)) return kiosk?.clientAssignment?.history?.length ? null : kiosk;
  const prior = (kiosk?.clientAssignment?.history || []).find(item => time < Date.parse(item.changedAt));
  return prior ? {...kiosk, info: prior.info, ui: prior.ui, uiProfileId: prior.uiProfileId, clientAssignment: prior.clientAssignment || null} : kiosk;
}

function createClientStationWorkspace({db, HttpsError, isV2, canEdit, prepareShared = async kiosk => kiosk, now = () => new Date().toISOString()}) {
  const fail = (code, message) => {throw new HttpsError(code, message);};
  const admin = auth => auth?.isAdmin === true;
  async function find(tx, stationid) {
    const snap = await tx.get(db.collection('kiosks').where('stationid', '==', clean(stationid)).limit(2));
    if (snap.docs.length !== 1) fail('failed-precondition', 'Station missing or duplicated. Reload before editing.');
    const doc = snap.docs[0];
    if (doc.data()?.provisionid && doc.data().provisionid !== doc.id) fail('failed-precondition', 'Station provisioning identity changed. Reload before editing.');
    return doc;
  }
  async function eligible(tx, kiosk) {
    if (isV2(kiosk)) return true;
    const {getProfileAppAssignments} = await import('./profileDeviceAssignments.mjs');
    return (await getProfileAppAssignments({db, stationIds: [kiosk.stationid], read: ref => tx.get(ref)})).has(clean(kiosk.stationid));
  }
  const describe = kiosk => ({kiosk, sectionHashes: Object.fromEntries(SECTIONS.map(key => [key, sectionHash(kiosk[key])])), assignmentVersion: version(kiosk)});
  const pricingOverrideHash = kiosk => sectionHash({pricing: kiosk.pricing, override: kiosk.clientSettingsOverrides?.pricing || null, gateway: kiosk.hardware?.gateway || '', cardTerminal: kiosk.hardware?.cardTerminal || ''});
  const locationOverrideHash = kiosk => sectionHash({info: kiosk.info, override: kiosk.clientSettingsOverrides?.location});
  function assertAssignment(kiosk, data) {
    if (!Object.hasOwn(data, 'expectedClientId') || clean(data.expectedClientId) !== owner(kiosk) ||
        Number(data.expectedAssignmentVersion) !== version(kiosk)) {
      fail('aborted', 'This station’s client assignment changed. Reload it before saving.');
    }
  }
  async function read(data, auth) {
    return db.runTransaction(async tx => {
      const doc = await find(tx, data.stationid), kiosk = doc.data();
      if (!canEdit(auth, kiosk)) fail('permission-denied', 'Not allowed to edit this station.');
      if (!await eligible(tx, kiosk)) fail('failed-precondition', 'Only V2 and app-controlled kiosks can be edited here.');
      const template = (await tx.get(db.collection('clientStationSettings').doc(owner(kiosk)))).data();
      const defaults = template?.sections?.pricing?.pricing || null;
      const {readAddress} = await import('./clientStationSettings.mjs');
      const location = template?.locationDefaultsVersion === 1 ? readAddress(template.sections?.info) : null;
      return {...describe(kiosk), clientPricing: {defaults, defaultsHash: sectionHash(defaults),
        overridden: Boolean(kiosk.clientSettingsOverrides?.pricing), overrideHash: pricingOverrideHash(kiosk)},
      clientLocation: {defaults: location, defaultsHash: sectionHash(location), overridden: Boolean(kiosk.clientSettingsOverrides?.location), overrideHash: locationOverrideHash(kiosk)}};
    });
  }
  async function validateSave(tx, kiosk, data, auth) {
    const section = String(data.section || '').toLowerCase();
    if (section === 'pricing' && data.kiosk?.pricing?.checkoutMethods !== undefined) {
      const {normalizeCheckoutPricing} = await import('./checkoutMethods.mjs');
      try {
        const normalized = normalizeCheckoutPricing(data.kiosk.pricing);
        if (['cardCheckout', 'barcodeCheckout', 'rfidCheckout', 'phoneCheckout', 'qrCheckout', 'offline'].some(key => normalized[key] !== (key === 'rfidCheckout' && data.kiosk.pricing[key] === undefined ? false : data.kiosk.pricing[key])))
          fail('invalid-argument', 'Checkout cards and checkout flags must agree.');
      } catch (error) {fail('invalid-argument', error.message);}
    }
    if (data.placeOnly === true && (section !== 'info' || typeof data.kiosk?.info?.place !== 'string' || data.kiosk.info.place.length > 200)) fail('invalid-argument', 'Place must be text up to 200 characters.');
    if (data.locationOnly === true) {
      const {LOCATION_FIELDS} = await import('./clientStationSettings.mjs');
      if (section !== 'info' || !data.kiosk?.info || Object.keys(data.kiosk.info).some(key => !LOCATION_FIELDS.includes(key))) fail('invalid-argument', 'Location changes may contain only station location fields.');
      for (const [key, value] of Object.entries(data.kiosk.info)) {
        if (key === 'autoGeocode' ? typeof value !== 'boolean' : ['lat', 'lon'].includes(key) ? value !== '' && (!Number.isFinite(Number(value)) || Math.abs(Number(value)) > (key === 'lat' ? 90 : 180)) : typeof value !== 'string' || value.length > 300)
          fail('invalid-argument', 'A station location field is invalid.');
      }
    }
    if (section === 'info' && (!data.kiosk?.info || typeof data.kiosk.info !== 'object' || Array.isArray(data.kiosk.info))) fail('invalid-argument', 'Station info must be an object.');
    if (section === 'info' && data.locationOnly !== true && (owner({info: data.kiosk.info}) !== owner(kiosk) ||
        (data.kiosk.info.clientId && clean(data.kiosk.info.clientId) !== owner(kiosk)))) {
      fail('failed-precondition', 'Use Change client on the station card in Client profiles to change a station’s client.');
    }
    if (section === 'info' && data.locationOnly !== true && !admin(auth) && clean(data.kiosk.info?.rep) !== clean(kiosk.info?.rep)) fail('permission-denied', 'Only administrators can change the managing partner.');
    if (data.expectedSectionHash === undefined) return;
    if (!SECTIONS.includes(section)) fail('invalid-argument', 'Unknown station settings section.');
    assertAssignment(kiosk, data);
    if (data.expectedSectionHash !== sectionHash(kiosk[section])) fail('aborted', 'These station settings changed. Reload before saving; your draft has been kept.');
    if (!await eligible(tx, kiosk)) fail('failed-precondition', 'The app-controlled station assignment changed.');
  }
  const clientId = data => {
    const id = clean(data.clientId);
    if (!id || id.length > 120 || id.includes('/') || [...id].some(character => character.charCodeAt(0) < 32)) fail('invalid-argument', 'Choose an existing client.');
    return id;
  };
  async function clientState(tx, id, auth) {
    const contract = await import('./clientStationSettings.mjs');
    const primary = await tx.get(db.collection('kiosks').where('info.client', '==', id));
    const legacy = await tx.get(db.collection('kiosks').where('info.clientId', '==', id));
    const docs = [...new Map([...primary.docs, ...legacy.docs].map(doc => [doc.id, doc])).values()];
    const stations = [], ids = new Set();
    for (const doc of docs.sort((a, b) => clean(a.data().stationid).localeCompare(clean(b.data().stationid)))) {
      const kiosk = doc.data();
      if (owner(kiosk) !== id || !await eligible(tx, kiosk)) continue;
      if (!canEdit(auth, kiosk)) fail('permission-denied', 'Shared settings require permission to edit every eligible station for this client.');
      if (!clean(kiosk.stationid) || ids.has(clean(kiosk.stationid)) || kiosk.provisionid && kiosk.provisionid !== doc.id) fail('failed-precondition', 'Station missing or duplicated. Reload before editing.');
      ids.add(clean(kiosk.stationid)); stations.push({doc, kiosk});
    }
    if (!stations.length && !admin(auth)) fail('permission-denied', 'No editable stations for this client.');
    // One atomic settings write plus one write per station (and access projection
    // for Info); never silently apply only part of a client's fleet.
    if (stations.length > 240) fail('failed-precondition', 'This client exceeds the atomic settings limit. Contact support before editing.');
    const ref = db.collection('clientStationSettings').doc(id);
    const template = (await tx.get(ref)).data() || {sections: {}};
    return {id, contract, stations, ref, template};
  }
  function describeClient(state) {
    const {id, stations, template, contract} = state;
    const sections = Object.fromEntries(contract.SHARED_SECTIONS.map(section => [section,
      section === 'info' ? contract.readSharedSection({info: {...stations[0]?.kiosk.info, ...template.sections?.info, ...(template.locationDefaultsVersion === 1 ? {} : contract.readAddress(stations[0]?.kiosk.info))}}, section) : template.sections?.[section] ?? contract.readSharedSection(stations.find(item => !item.kiosk.clientSettingsOverrides?.pricing)?.kiosk || stations[0]?.kiosk, section)]));
    const membershipHash = sectionHash(stations.map(({doc, kiosk}) => [doc.id, clean(kiosk.stationid), version(kiosk)]));
    const sectionHashes = Object.fromEntries(contract.SHARED_SECTIONS.map(section => [section, sectionHash({
      template: template.sections?.[section] || null,
      stations: stations.map(({doc, kiosk}) => [doc.id, contract.readSharedSection(kiosk, section)]),
    })]));
    const differences = Object.fromEntries(contract.SHARED_SECTIONS.map(section => [section, stations.filter(({kiosk}) => !(section === 'pricing' && kiosk.clientSettingsOverrides?.pricing) && sectionHash(contract.readSharedSection(kiosk, section)) !== sectionHash(sections[section])).length]));
    const preview = stations.length ? contract.applySharedSections({...stations[0].kiosk, clientSettingsOverrides: {location: null}}, sections, {locationDefaults: true}) : null;
    if (preview) preview.clientSettingsOverrides = {};
    return {clientId: id, locationDefaults: 1, kiosk: preview,
      stationIds: stations.map(({kiosk}) => kiosk.stationid), membershipHash, sectionHashes, differences,
      pricingOverrideStationIds: stations.filter(({kiosk}) => kiosk.clientSettingsOverrides?.pricing).map(({kiosk}) => kiosk.stationid),
      locationOverrideStationIds: stations.filter(({kiosk}) => kiosk.clientSettingsOverrides?.location).map(({kiosk}) => kiosk.stationid)};
  }
  async function readClient(data, auth) {
    return db.runTransaction(async tx => describeClient(await clientState(tx, clientId(data), auth)));
  }
  async function saveClient(data, auth) {
    const id = clientId(data), section = String(data.section || '').toLowerCase();
    const {SHARED_SECTIONS} = await import('./clientStationSettings.mjs');
    if (!SHARED_SECTIONS.includes(section)) fail('invalid-argument', 'This setting belongs to an individual station. Edit it on the station card.');
    if (!data.kiosk?.[section] || typeof data.kiosk[section] !== 'object' || Array.isArray(data.kiosk[section])) fail('invalid-argument', 'Client settings must be an object.');
    return db.runTransaction(async tx => {
      const state = await clientState(tx, id, auth), snapshot = describeClient(state);
      if (!state.stations.length) fail('failed-precondition', 'Add a station before saving shared settings.');
      if (snapshot.membershipHash !== data.expectedMembershipHash) fail('aborted', 'The client’s stations changed. Reload shared settings before saving; your draft has been kept.');
      if (snapshot.sectionHashes[section] !== data.expectedSectionHash) fail('aborted', 'These client settings changed. Reload before saving; your draft has been kept.');
      if (section === 'info' && (data.kiosk.info.client && owner(data.kiosk) !== id || data.kiosk.info.clientId && clean(data.kiosk.info.clientId) !== id)) fail('invalid-argument', 'Use Change client on the station card to change a client assignment.');
      if (section === 'info' && !admin(auth) && state.stations.some(({kiosk}) => clean(kiosk.info?.rep) !== clean(data.kiosk.info.rep))) fail('permission-denied', 'Only administrators can change the managing partner.');
      let value = state.contract.readSharedSection(data.kiosk, section);
      if (section === 'info') {
        await validateSave(tx, state.stations[0].kiosk, {section: 'info', locationOnly: true, kiosk: {info: state.contract.readAddress(value)}}, auth);
        const first = state.stations[0].kiosk;
        const prepared = await prepareShared(state.contract.applySharedSections({...first, clientSettingsOverrides: {location: null}}, {info: value}, {locationDefaults: true}), ['info'], value.autoGeocode !== false, first);
        value = state.contract.readSharedSection(prepared, 'info');
      }
      if (section === 'pricing') {
        const {normalizeCheckoutPricing} = await import('./checkoutMethods.mjs');
        try {value.pricing = normalizeCheckoutPricing(value.pricing);} catch (error) {fail('invalid-argument', error.message);}
      }
      const updated = [];
      // Finish every validation before issuing any writes.
      for (const item of state.stations) {
        const baseline = section === 'pricing' ? {...item.kiosk, clientSettingsOverrides: {}} : item.kiosk;
        let next = await prepareShared(state.contract.applySharedSections(baseline, {[section]: value}, {locationDefaults: section === 'info', previousInfo: snapshot.kiosk.info}), [section], false, item.kiosk);
        if (!updated.length && section !== 'info') value = state.contract.readSharedSection(next, section);
        if (section === 'pricing') {
          next.clientSettingsOverrides = item.kiosk.clientSettingsOverrides || {};
          if (next.clientSettingsOverrides.pricing) next = await prepareShared(state.contract.applySharedSections(next, {pricing: value}), [section], false, item.kiosk);
        }
        const access = section === 'info' ? await buildCurrentKioskAccessRecord(tx, db, item.doc.id, next) : null;
        updated.push({...item, kiosk: next, access});
      }
      const normalized = value;
      const template = {...state.template, clientId: id, ...(section === 'info' ? {locationDefaultsVersion: 1} : {}), sections: {...state.template.sections, [section]: normalized}, updatedAt: now(), updatedBy: auth.uid || ''};
      for (const {doc, kiosk, access} of updated) {
        const patch = {[section]: kiosk[section]};
        if (section === 'pricing') patch.hardware = kiosk.hardware;
        if (section === 'info') patch.clientSettingsOverrides = kiosk.clientSettingsOverrides;
        for (const field of ['count', 'slotscount', 'lockcount', 'zerocount', 'chargers', 'total', 'full', 'empty', 'slot', 'charging', 'moduleIds']) {
          if (kiosk[field] !== undefined) patch[field] = kiosk[field];
        }
        tx.update(doc.ref, patch);
        if (section === 'info') tx.set(db.collection('kioskAccess').doc(clean(kiosk.stationid)), access);
      }
      tx.set(state.ref, template);
      return {...describeClient({...state, stations: updated, template}), kiosks: updated.map(item => item.kiosk)};
    });
  }
  async function saveStationPricing(data, auth) {
    return db.runTransaction(async tx => {
      const doc = await find(tx, data.stationid), kiosk = doc.data();
      if (!canEdit(auth, kiosk)) fail('permission-denied', 'Not allowed to edit this station.');
      assertAssignment(kiosk, data);
      if (!await eligible(tx, kiosk)) fail('failed-precondition', 'Only V2 and app-controlled stations support pricing overrides.');
      if (data.expectedOverrideHash !== pricingOverrideHash(kiosk)) fail('aborted', 'This station’s pricing changed. Reload before saving; your draft has been kept.');
      const template = (await tx.get(db.collection('clientStationSettings').doc(owner(kiosk)))).data();
      const defaults = template?.sections?.pricing?.pricing;
      if (!defaults) fail('failed-precondition', 'Save the client’s default Pricing before adding a location override.');
      if (data.expectedDefaultsHash !== sectionHash(defaults)) fail('aborted', 'Client pricing defaults changed. Reload before saving; your draft has been kept.');
      if (typeof data.useClientDefaults !== 'boolean') fail('invalid-argument', 'Choose client defaults or a station pricing override.');
      const {normalizeCheckoutPricing} = await import('./checkoutMethods.mjs');
      const {hardwareForCardTerminal} = await import('./cardTerminals.mjs');
      const {GATEWAY_FIELDS} = await import('./clientStationSettings.mjs');
      let pricing;
      try {pricing = normalizeCheckoutPricing(data.useClientDefaults ? defaults : data.pricing);} catch (error) {fail('invalid-argument', error.message);}
      if (!data.useClientDefaults && (!data.pricing || typeof data.pricing !== 'object' || Array.isArray(data.pricing))) fail('invalid-argument', 'Specify the station pricing.');
      const overrides = {...kiosk.clientSettingsOverrides, pricing: data.useClientDefaults ? null : pricing};
      const baseHardware = data.useClientDefaults ? {...kiosk.hardware, ...Object.fromEntries(GATEWAY_FIELDS.filter(key => Object.hasOwn(template.sections.pricing.hardware || {}, key)).map(key => [key, template.sections.pricing.hardware[key]]))} : kiosk.hardware;
      const next = await prepareShared({...kiosk, pricing, hardware: hardwareForCardTerminal(baseHardware, pricing), clientSettingsOverrides: overrides}, ['pricing'], false, kiosk);
      tx.update(doc.ref, {pricing: next.pricing, hardware: next.hardware, clientSettingsOverrides: overrides});
      return {...describe(next), clientPricing: {defaults, defaultsHash: sectionHash(defaults), overridden: !data.useClientDefaults, overrideHash: pricingOverrideHash(next)}};
    });
  }
  async function saveLocation(data, auth) {
    return db.runTransaction(async tx => {
      const doc = await find(tx, data.stationid), kiosk = doc.data();
      if (!canEdit(auth, kiosk)) fail('permission-denied', 'Not allowed to edit this station.');
      assertAssignment(kiosk, data);
      if (data.expectedSectionHash !== sectionHash(kiosk.info)) fail('aborted', 'These station settings changed. Reload before saving; your draft has been kept.');
      if (data.expectedLocationHash !== undefined && data.expectedLocationHash !== locationOverrideHash(kiosk)) fail('aborted', 'This station’s address override changed. Reload before saving; your draft has been kept.');
      await validateSave(tx, kiosk, {...data, section: 'info', locationOnly: true}, auth);
      const contract = await import('./clientStationSettings.mjs');
      const template = (await tx.get(db.collection('clientStationSettings').doc(owner(kiosk)))).data();
      const defaults = template?.locationDefaultsVersion === 1 ? contract.readAddress(template.sections?.info) : null;
      if ((data.useClientDefaults === true || data.expectedDefaultsHash !== undefined) && data.expectedDefaultsHash !== sectionHash(defaults)) fail('aborted', 'Client address defaults changed. Reload before saving; your draft has been kept.');
      if (data.useClientDefaults === true && !defaults) fail('failed-precondition', 'Save the client’s address in Info before restoring address defaults.');
      const info = {...kiosk.info, ...(data.useClientDefaults === true ? defaults : data.kiosk.info)};
      if (Object.hasOwn(info, 'stationaddress')) info.stationaddress = info.address ?? info.stationaddress;
      const next = await prepareShared({...kiosk, info}, ['info'], info.autoGeocode !== false, kiosk);
      next.clientSettingsOverrides = {...kiosk.clientSettingsOverrides, location: data.useClientDefaults === true ? null : contract.readAddress(next.info)};
      const access = await buildCurrentKioskAccessRecord(tx, db, doc.id, next);
      tx.update(doc.ref, {info: next.info, clientSettingsOverrides: next.clientSettingsOverrides});
      tx.set(db.collection('kioskAccess').doc(clean(kiosk.stationid)), access);
      return {...describe(next), clientLocation: {defaults, defaultsHash: sectionHash(defaults), overridden: data.useClientDefaults !== true, overrideHash: locationOverrideHash(next)}};
    });
  }
  async function assign(data, auth) {
    if (!admin(auth)) fail('permission-denied', 'Only administrators can assign or transfer stations.');
    const target = clean(data.clientId);
    if (!target || target.length > 120 || (target.includes('/') || [...target].some(character => character.charCodeAt(0) < 32))) fail('invalid-argument', 'Choose an existing client.');
    return db.runTransaction(async tx => {
      const doc = await find(tx, data.stationid), kiosk = doc.data();
      assertAssignment(kiosk, data);
      if (!await eligible(tx, kiosk)) fail('failed-precondition', 'Only V2 and app-controlled kiosks can be assigned here.');
      if (owner(kiosk) === target) return {...describe(kiosk), unchanged: true};
      const readiness = (await tx.get(db.collection('server').doc('clientStationWorkspace'))).data();
      if (readiness?.mediaClientTransfers !== 1 || readiness?.rentalOwnershipRules !== 1) fail('failed-precondition', 'Station transfers are unavailable until the matching media service and rental ownership rules are ready.');
      if (owner(kiosk) && data.confirmed !== true) fail('failed-precondition', 'Confirm the switch from the station’s current client first.');
      const users = await tx.get(db.collection('users').where('clientId', '==', target).limit(1));
      const profiles = await tx.get(db.collection('uiProfiles').where('clientId', '==', target).limit(1));
      const clients = await tx.get(db.collection('kiosks').where('info.client', '==', target).limit(1));
      if (!users.docs.length && !profiles.docs.length && !clients.docs.length) fail('not-found', 'The destination client no longer exists.');
      const historyRef = db.collection('kioskClientAssignments').doc(doc.id);
      const historyDoc = await tx.get(historyRef);
      const history = historyDoc.data()?.history || [];
      if (history.length >= 100) fail('failed-precondition', 'This station’s assignment history needs archiving before another transfer.');
      const template = (await tx.get(db.collection('clientStationSettings').doc(target))).data();
      const changedAt = now();
      const info = {...kiosk.info, client: target};
      if (Object.hasOwn(info, 'clientId')) info.clientId = target;
      delete info.clientUid;
      const ui = {...kiosk.ui};
      for (const key of ['profileSections', 'profileId', 'profileName', 'profileVersion', 'profileAppliedAt']) delete ui[key];
      let next = {...kiosk, info, ui, uiProfileId: '', clientAssignment: {
        version: version(kiosk) + 1, assignedAt: changedAt, previousClientId: owner(kiosk),
        changedBy: auth.uid || auth.profile?.username || '', contentReviewRequired: true,
      }};
      if (kiosk.clientSettingsOverrides) next.clientSettingsOverrides = {};
      if (template?.sections && Object.keys(template.sections).length) {
        const contract = await import('./clientStationSettings.mjs');
        next = await prepareShared(contract.applySharedSections(next, template.sections, {locationDefaults: template.locationDefaultsVersion === 1}), Object.keys(template.sections), false, kiosk);
      }
      // The owner projection changes in the same transaction, without waiting
      // for a trigger. No old-client access window and no device reassignment.
      const access = await buildCurrentKioskAccessRecord(tx, db, doc.id, next);
      tx.set(historyRef, {stationid: clean(kiosk.stationid), history: [...history, {
        changedAt, info: kiosk.info || {},
        ui: kiosk.ui?.profileSections?.chargerentApp ? {profileSections: {chargerentApp: kiosk.ui.profileSections.chargerentApp}} : {},
        uiProfileId: kiosk.uiProfileId || '', clientAssignment: kiosk.clientAssignment || null,
      }]});
      tx.update(doc.ref, {info: next.info, ui, uiProfileId: '', clientAssignment: next.clientAssignment,
        ...(next.clientSettingsOverrides ? {clientSettingsOverrides: next.clientSettingsOverrides} : {}),
        ...Object.fromEntries(SECTIONS.filter(key => key !== 'info' && next[key] !== undefined).map(key => [key, next[key]]))});
      tx.set(db.collection('kioskAccess').doc(clean(kiosk.stationid)), access);
      return {...describe(next), previousClientId: owner(kiosk)};
    });
  }
  return {read, readClient, saveClient, saveStationPricing, saveLocation, assign, validateSave, eligible, describe};
}
module.exports = {SECTIONS, owner, version, sectionHash, stationAtRentalTime, createClientStationWorkspace};
