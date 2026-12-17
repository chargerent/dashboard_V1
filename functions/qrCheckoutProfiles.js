'use strict';
const {createHash} = require('node:crypto');
const {mobileOffer} = require('./mobileCheckout');
const {pricingDetails} = require('./mobileRentalInfo');
const COLLECTION = 'qrCheckoutProfiles';
const clean = value => String(value || '').trim().toUpperCase();
const clientId = kiosk => clean(kiosk.info?.client || kiosk.info?.clientId);
const isCanada = kiosk => /^CA\d{3,5}$/.test(kiosk?.stationid || '') && clean(kiosk.info?.country) === 'CA';
const matchesCountry = (kiosk, country) => country === 'CA' ? isCanada(kiosk) : isUs(kiosk);
const isUs = kiosk => /^US\d{3,5}$/.test(kiosk?.stationid || '') && (!kiosk.info?.country || ['US', 'USA', 'UNITED STATES'].includes(clean(kiosk.info.country)));
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const binding = (id, kiosk) => [id, kiosk.stationid, clientId(kiosk), Number(kiosk.clientAssignment?.version || 0)];
const documentId = (scope, targetId, country = 'US') => `${scope}-${country === 'US' ? '' : country + '-'}${hash(targetId)}`;

// Preview prices come from the same immutable-offer resolver as checkout.
// Project only public display fields; never expose controller/payment settings.
function previewStation(kiosk, country) {
  let pricing = null;
  try {
    const offer = mobileOffer(kiosk, {mode: 'live', country});
    if (offer.currency === (country === 'CA' ? 'cad' : 'usd')) pricing = pricingDetails(offer);
  } catch { /* Invalid pricing stays unavailable instead of showing sample rates. */ }
  return {stationId: kiosk.stationid, clientId: clientId(kiosk), venueName: '',
    place: typeof kiosk.info?.place === 'string' ? kiosk.info.place.trim().slice(0, 200) : '',
    location: typeof kiosk.info?.location === 'string' ? kiosk.info.location.trim().slice(0, 200) : '',
    pricing, cables: (Array.isArray(kiosk.mobileCheckout?.cables) ? kiosk.mobileCheckout.cables : []).filter(value => ['usb_c', 'lightning', 'micro_usb'].includes(value))};
}

function createQrCheckoutProfiles({db, HttpsError, now = () => new Date().toISOString()}) {
  const fail = (code, message) => {throw new HttpsError(code, message);};
  async function authorize(auth) {
    const {canCustomizeQrCheckout} = await import('./qrCheckoutProfile.mjs');
    if (!auth?.uid) fail('unauthenticated', 'Sign in to customize checkout.');
    if (!canCustomizeQrCheckout({...auth.profile, isAdmin: auth.isAdmin}) || auth.profile.active === false || auth.profile.disabled === true) fail('permission-denied', 'Only the Chargerent account can customize QR landing pages.');
  }
  function target(data) {
    const scope = data.scope, targetId = clean(data.targetId), country = scope === 'station' ? (targetId.startsWith('CA') ? 'CA' : 'US') : (data.country || 'US');
    if (!['US','CA'].includes(country) || !['station', 'client'].includes(scope) || !targetId || targetId.length > 120 || targetId.includes('/') || [...targetId].some(character => character.charCodeAt(0) < 32) || scope === 'station' && !/^(US|CA)\d{3,5}$/.test(targetId)) fail('invalid-argument', 'Choose a US or Canadian station or client.');
    return {scope, targetId, country};
  }
  async function findStation(tx, stationId, country) {
    const snapshot = await tx.get(db.collection('kiosks').where('stationid', '==', stationId).limit(2));
    if (snapshot.docs.length !== 1) fail('not-found', 'This station is missing or duplicated.');
    const doc = snapshot.docs[0], kiosk = doc.data();
    if (!matchesCountry(kiosk, country) || kiosk.provisionid && kiosk.provisionid !== doc.id) fail('failed-precondition', 'The station identity needs review.');
    return {doc, kiosk};
  }
  async function state(tx, selection) {
    const {scope, targetId, country} = selection;
    let station = null, rows;
    if (scope === 'station') {
      station = await findStation(tx, targetId, country); rows = [station];
    } else {
      const primary = await tx.get(db.collection('kiosks').where('info.client', '==', targetId));
      const legacy = await tx.get(db.collection('kiosks').where('info.clientId', '==', targetId));
      rows = [...new Map([...primary.docs, ...legacy.docs].map(doc => [doc.id, {doc, kiosk: doc.data()}])).values()]
        .filter(({kiosk}) => matchesCountry(kiosk, country) && clientId(kiosk) === targetId).sort((a, b) => a.doc.id.localeCompare(b.doc.id));
      if (!rows.length) fail('failed-precondition', 'This client has no stations in the selected country to customize.');
    }
    const bindingHash = hash(rows.map(({doc, kiosk}) => binding(doc.id, kiosk)));
    const ref = db.collection(COLLECTION).doc(documentId(scope, targetId, country));
    const own = (await tx.get(ref)).data() || {};
    const parentId = station ? clientId(station.kiosk) : '';
    const parent = parentId ? (await tx.get(db.collection(COLLECTION).doc(documentId('client', parentId, country)))).data() : null;
    const {defaultQrProfile, normalizeQrProfile} = await import('./qrCheckoutProfile.mjs');
    const parentProfile = parent?.profile ? normalizeQrProfile(parent.profile) : defaultQrProfile();
    // An individual station's override belongs to its reviewed ownership. A
    // transfer must not show the former client's welcome copy or logo.
    const ownProfile = own.profile && (scope === 'client' || own.bindingHash === bindingHash) ? normalizeQrProfile(own.profile) : null;
    return {...selection, station, ref, own, bindingHash, parentProfile, ownProfile,
      defaultsHash: hash(parentProfile), stationIds: rows.map(({kiosk}) => kiosk.stationid),
      previewStations: rows.map(({kiosk}) => previewStation(kiosk, country))};
  }
  function describe(value) {
    return {scope: value.scope, targetId: value.targetId, country: value.country, version: Number(value.own.version || 0), bindingHash: value.bindingHash,
      defaultsHash: value.defaultsHash, inherited: !value.ownProfile, profile: value.ownProfile || value.parentProfile,
      defaultProfile: value.parentProfile, source: value.ownProfile ? value.scope : value.scope === 'station' ? 'client/default' : 'chargerent/default',
      stationIds: value.stationIds, previewStations: value.previewStations, pricingReadAt: now(), updatedAt: value.own.updatedAt || null};
  }
  async function read(data, auth) {
    await authorize(auth); const selection = target(data);
    return db.runTransaction(async tx => describe(await state(tx, selection)));
  }
  async function save(data, auth) {
    await authorize(auth); const selection = target(data);
    if (typeof data.useDefaults !== 'boolean') fail('invalid-argument', 'Choose inherited or custom landing-page settings.');
    const {normalizeQrProfile, QR_PROFILE_SCHEMA} = await import('./qrCheckoutProfile.mjs');
    let profile = null;
    try {if (!data.useDefaults) profile = normalizeQrProfile(data.profile);} catch (error) {fail('invalid-argument', error.message);}
    return db.runTransaction(async tx => {
      const current = await state(tx, selection);
      if (data.expectedVersion !== Number(current.own.version || 0) || data.expectedBindingHash !== current.bindingHash || data.expectedDefaultsHash !== current.defaultsHash) fail('aborted', 'The landing page or station assignment changed. Reload before saving; your draft has been kept.');
      const next = {scope: selection.scope, targetId: selection.targetId, country: selection.country, schemaVersion: QR_PROFILE_SCHEMA, profile,
        bindingHash: current.bindingHash, version: Number(current.own.version || 0) + 1, updatedAt: now(), updatedBy: auth.uid};
      tx.set(current.ref, next);
      return describe({...current, own: next, ownProfile: profile});
    });
  }
  async function publicPage(stationId) {
    const selection = target({scope: 'station', targetId: stationId});
    return db.runTransaction(async tx => {
      const current = await state(tx, selection), kiosk = current.station.kiosk;
      const station = previewStation(kiosk, selection.country), pricing = station.pricing;
      const {defaultQrProfile, resolveQrHelpUrl, resolveQrTermsUrl} = await import('./qrCheckoutProfile.mjs');
      const profile = kiosk.active === false || kiosk.enabled === false || kiosk.disabled === true ? defaultQrProfile() : current.ownProfile || current.parentProfile;
      const configuration = (await tx.get(db.collection('accounting').doc('usQrCheckout'))).data() || {};
      const selected = configuration.profiles?.[kiosk.pricing?.profile];
      const checkoutEnabled = Boolean(selection.country === 'US' && pricing && configuration.enabled === true && configuration.stationIds?.includes(selection.targetId) &&
        kiosk.active === true && kiosk.enabled !== false && kiosk.disabled !== true && kiosk.mobileCheckout?.enabled === true && selected?.country === 'US' &&
        ['live','test'].includes(selected.mode) && Object.values(profile.paymentMethods).some(Boolean));
      return {schemaVersion: 1, stationId: selection.targetId,
        profile,
        supportUrl: resolveQrHelpUrl(profile.helpUrl, selection.targetId, profile.defaultLanguage, clientId(kiosk)),
        termsUrl: resolveQrTermsUrl(selection.targetId, profile.defaultLanguage, clientId(kiosk)),
        station,
        // Actual stock is confirmed by the US rental adapter, never this projection.
        checkoutEnabled, availability: checkoutEnabled ? 'checking' : 'unavailable', generatedAt: now()};
    });
  }
  // Internal service reader: permits payment admission to read the policy in
  // the same transaction as the station/reservation, without a nested transaction.
  async function effective(stationId, transaction = null) {
    const selection = target({scope:'station',targetId:stationId});
    const project = async tx => {const current=await state(tx,selection);return current.ownProfile || current.parentProfile;};
    return transaction ? project(transaction) : db.runTransaction(project);
  }
  return {read, save, publicPage, effective};
}

function createPublicQrPageHandler(service) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff');
    if (req.method !== 'GET') {res.set('Allow', 'GET'); return res.status(405).json({message: 'GET required.'});}
    try {return res.status(200).json(await service.publicPage(req.query.stationId));}
    catch (error) {return res.status(error.code === 'not-found' ? 404 : error.code === 'invalid-argument' ? 400 : 503).json({message: 'This station’s online page is temporarily unavailable.'});}
  };
}
module.exports = {COLLECTION, documentId, createQrCheckoutProfiles, createPublicQrPageHandler};
