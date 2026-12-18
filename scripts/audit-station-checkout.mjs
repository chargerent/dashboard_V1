// Run from a developer checkout. Firestore is only read through read-only
// transactions. The checkout services below receive in-memory Firestore,
// fake inventory, and a payment client that throws if called.
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {execFileSync} from 'node:child_process';
import {checkoutMethodsForStation} from '../src/utils/checkoutMethods.js';
import {isV2Kiosk, normalizeKioskData} from '../src/utils/helpers.js';
import {normalizeCheckoutMethods} from '../functions/checkoutMethods.mjs';
import {applyKioskPricingOverride, applySharedSections, readSharedSection} from '../functions/clientStationSettings.mjs';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const {FakeDb} = require('./testsupport/ctf7FakeDb');
const {createUsQrCheckout} = require('./usQrCheckout');
const {createMobileCheckout} = require('./mobileCheckout');
const {createCtf7Checkout} = require('./ctf7Checkout');
const {createBarcodeCheckout} = require('./barcodeCheckout');
const {resolveLocalOffer, localTopology} = require('./localStationBackend');
const {returnCharge} = require('./ctf7Rental');
const {createFirestoreKioskTerminalStore, resolveKioskOffer, validateInstallation} = require('./kioskTerminal');
const {CONFIG_PATH: v2ConfigPath, selectV2AmazonRoute} = require('./v2AmazonGateway');
const {createQrCheckoutProfiles} = require('./qrCheckoutProfiles');
const {isV2Kiosk: operationsClassifiesV2} = require('./kioskOperationalEvents');

const kioskFields = ['stationid', 'active', 'enabled', 'disabled', 'isNewSchema', 'info.country', 'info.client', 'info.clientId',
  'info.place', 'info.location', 'pricing', 'hardware', 'paymentTerminal.readerType', 'mobileCheckout', 'ctf7Checkout',
  'modules', 'clientSettingsOverrides.pricing', 'clientAssignment.version'];
const regionalFields = ['enabled', 'profiles', 'browserKeys', 'stationIds', 'physicalTestApprovals', 'cutover'];
const noLivePayment = () => { throw new Error('No payments are allowed in the configuration audit'); };
const noLiveInventory = {availability: async () => ({state: 'offline', candidates: []})};
const active = station => station.active === true && station.enabled !== false && station.disabled !== true;
const byId = snapshot => new Map(snapshot.docs.map(doc => [doc.id, doc.data()]));
const byStation = snapshot => snapshot.docs.map(doc => ({...doc.data(), provisionid: doc.id}));
const owner = station => String(station.info?.client || station.info?.clientId || '').trim().toUpperCase();
const mobileMode = station => ['protocolVerified', 'returnPathVerified', 'exclusiveControlVerified']
  .every(key => station.mobileCheckout?.[key] === true) ? 'configured' : 'pilot';
const offerDetails = offer => ({
  authorizationOnly: offer.authorizationOnly ?? (offer.gatewayOption === 'FULLPRICE'),
  amount: offer.amountCents ?? offer.paymentAmountCents ?? 0,
  currency: offer.currency,
});
const errorCode = error => typeof error.code === 'string' && /^[a-z][a-z0-9-]+$/.test(error.code) ? error.code : 'configuration-check-failed';

async function readDashboard(db) {
  return db.runTransaction(async tx => {
    const [kiosks, installations, devices, templates, qrProfiles, barcode, messaging, configs, v2] =
      await Promise.all([
        tx.get(db.collection('kiosks').select(...kioskFields)),
        tx.get(db.collection('kioskInstallations').select('stationId', 'provisionId', 'active', 'checkoutExecution',
          'hardwareVendor', 'billingOwner', 'stripeMode', 'stripeAccountCountry', 'stripeLocationId', 'stripeReaderType',
          'moduleId', 'ctf7Validated', 'packageName', 'deviceId', 'slotNumbers', 'slotCount')),
        tx.get(db.collection('phoneDevices').select('stationId', 'pendingAssignment', 'assignmentTransitionOutcome',
          'terminal.enabled', 'terminal.installationId')),
        tx.get(db.collection('clientStationSettings').select('sections.pricing')),
        tx.get(db.collection('qrCheckoutProfiles').select('profile', 'version')),
        tx.get(db.collection('clientBarcodeIntegrations').select('enabled', 'selected', 'kind', 'stationIds', 'endpoint', 'mode')),
        tx.get(db.collection('clientRentalMessaging').select('phoneRemindersEnabled', 'phoneReminderMinutes')),
        tx.getAll(db.doc('accounting/usQrCheckout'), db.doc('accounting/mobileCheckout'), {fieldMask: regionalFields}),
        tx.getAll(db.doc(v2ConfigPath), {fieldMask: ['enabled', 'stationIds', 'stripeMode', 'stripeAccountId', 'paymentProfile', 'paymentProfileVerified']}),
      ]);
    return {stations: byStation(kiosks), time: kiosks.readTime.toDate(), installations: installations.docs.map(doc => ({...doc.data(), id: doc.id})),
      devices: byId(devices), templates: byId(templates), qrProfiles: byId(qrProfiles), barcode: byId(barcode), messaging: byId(messaging),
      us: configs[0].data(), chargeDrops: configs[1].data(), v2: v2[0].data()};
  }, {readOnly: true});
}

async function readCanada(db) {
  return db.runTransaction(async tx => {
    const [state, presentation, kiosks] = await Promise.all([
      tx.getAll(db.doc('accounting/caQrCheckout'), {fieldMask: regionalFields}).then(rows => rows[0]),
      tx.getAll(db.doc('accounting/canadaPresentation'), {fieldMask: ['profile']}).then(rows => rows[0]),
      tx.get(db.collection('kiosks').where('stationid', '>=', 'CA8000').where('stationid', '<=', 'CA8999').select(...kioskFields)),
    ]);
    return {config: state.data(), profile: presentation.data()?.profile, time: kiosks.readTime.toDate(), stations: byStation(kiosks)};
  }, {readOnly: true});
}

const route = (method, adapter, status, reason, details = null) => ({method, adapter, status, reason, details});

async function inspectOffer(service, stationId, adapter, config, selected, mode = 'configured') {
  try {
    const offer = await (adapter === 'CTF7 QR' ? service.offer(stationId) : service.station(stationId));
    return route('qr', adapter, mode, mode === 'pilot' ? 'Physical-test approval' : 'Offer passed configuration checks', {
      ...offerDetails(offer), paymentMode: config?.profiles?.[selected?.pricing?.profile]?.mode ?? selected?.ctf7Checkout?.stripeMode,
    });
  } catch (error) {
    const reason = config?.enabled === false ? 'Regional switch off'
      : !active(selected || {}) ? 'Station flags block new rentals'
      : selected?.mobileCheckout?.enabled === false && adapter !== 'CTF7 QR' ? 'Station QR switch off' : errorCode(error);
    return route('qr', adapter, 'blocked', reason);
  }
}

function fakeStationDb(station, fleet) {
  const db = new FakeDb();
  db.rows.set('kiosks/' + station.provisionid, station);
  for (const [id, profile] of fleet.qrProfiles) db.rows.set('qrCheckoutProfiles/' + id, profile);
  const client = owner(station);
  if (fleet.barcode.has(client)) db.rows.set('clientBarcodeIntegrations/' + client, fleet.barcode.get(client));
  return db;
}

async function terminalRoutes(station, fleet, db) {
  const hardware = station.hardware || {};
  const local = hardware.checkoutExecution === 'local' || hardware.billingOwner === 'local_station_v1';
  const installations = fleet.installations.filter(row => row.active === true && row.stationId === station.stationid &&
    row.provisionId === station.provisionid);
  if (!installations.length && !local) return [];
  const installer = createFirestoreKioskTerminalStore(db);
  let error = 'No matching active installation';
  const routes = [];
  for (const row of installations) {
    if (fleet.devices.has(row.deviceId)) db.rows.set('phoneDevices/' + row.deviceId, fleet.devices.get(row.deviceId));
    try {
      const installation = structuredClone(row);
      validateInstallation(installation);
      await installer.assertInstallationAuthority(installation);
      await installer.verifyKiosk(installation);
      if (!local && (installation.checkoutExecution === 'local' || installation.billingOwner === 'local_station_v1')) {
        throw Object.assign(new Error('Provisioning mismatch'), {code: 'execution-owner'});
      }
      if (!local) {
        const v2 = selectV2AmazonRoute(fleet.v2, installation);
        const adapter = v2 ? 'Amazon V2 reader' : 'Server Stripe reader';
        routes.push(route('card', adapter, active(station) ? 'configured' : 'blocked',
          active(station) ? 'Matched reader installation and offer' : 'Station flags block new rentals',
          {...offerDetails(resolveKioskOffer(installation, station)), paymentMode: installation.stripeMode}));
        continue;
      }
      if (installation.checkoutExecution !== 'local' || installation.billingOwner !== 'local_station_v1' ||
          installation.hardwareVendor !== hardware.vendor) {
        throw Object.assign(new Error('Provisioning mismatch'), {code: 'execution-owner'});
      }
      localTopology(station, installation);
      const pricing = station.pricing || {};
      const messaging = fleet.messaging.get(owner(station));
      const main = resolveLocalOffer(installation, station, messaging);
      if (main.paymentMode !== 'offline') returnCharge(main.pricingSnapshot, 1);
      const offers = [main];
      if (pricing.phoneCheckout === true && main.checkoutMethod !== 'phone' && main.billingPlanCode !== 'EVENT_COMP') {
        offers.push(resolveLocalOffer(installation, station, messaging, 'phone'));
      }
      if (pricing.barcodeCheckout === true && main.checkoutMethod !== 'barcode') {
        offers.push(resolveLocalOffer(installation, station, messaging, 'barcode'));
      }
      for (const offer of offers) {
        const method = offer.checkoutMethod === 'offline' ? 'button' : offer.checkoutMethod;
        const barcode = method === 'barcode' ? await createBarcodeCheckout({db}).policy(station) : null;
        const ready = active(station) && (!barcode || barcode.ready);
        routes.push(route(method, barcode?.config.kind === 'library_sierra' ? 'Sierra library' : 'Local station',
          ready ? 'configured' : 'blocked', !active(station) ? 'Station flags block new rentals' :
            !ready ? 'Barcode integration incomplete' : 'Matched installation and offer',
          {...offerDetails(offer), paymentMode: method === 'card' ? installation.stripeMode : 'No payment',
            barcodeMode: barcode?.config.mode}));
      }
    } catch (failure) {
      error = errorCode(failure);
    }
  }
  if (routes.length) return routes;
  const p = station.pricing || {};
  const selected = Array.isArray(p.checkoutMethods) ? p.checkoutMethods
    : p.offline === true ? ['button'] : p.barcodeCheckout === true ? ['barcode'] : p.phoneCheckout === true ? ['phone'] : ['card'];
  return selected.map(method => route(method, local ? 'Local station' : 'Server Stripe reader', 'blocked', error));
}

async function currentRoutes(station, fleet, canada) {
  const db = fakeStationDb(station, fleet);
  const routes = await terminalRoutes(station, fleet, db);
  const id = station.stationid;
  const qrContext = {db, gateway: noLiveInventory, getStripeClient: noLivePayment, now: () => +fleet.time};
  if (fleet.us?.stationIds?.includes(id)) {
    const getConfig = async () => fleet.us;
    const getQrProfile = stationId => createQrCheckoutProfiles({db}).effective(stationId);
    const service = createUsQrCheckout({...qrContext, getConfig, getQrProfile});
    routes.push(await inspectOffer(service, id, 'US mobile QR', fleet.us, station, mobileMode(station)));
  }
  if (/^CD\d{3,4}$/.test(id) && (station.mobileCheckout || fleet.chargeDrops?.physicalTestApprovals?.[id])) {
    const service = createMobileCheckout({...qrContext, getConfig: async () => fleet.chargeDrops});
    routes.push(await inspectOffer(service, id, 'ChargeDrops QR', fleet.chargeDrops, station, mobileMode(station)));
  }
  if (canada.config?.stationIds?.includes(id)) {
    const current = canada.stations.find(row => row.stationid === id);
    if (canada.admitted.admittedStationIds?.includes(id) ||
        canada.admitted.enabled && canada.config.cutover?.strategy !== 'station-pilot') {
      if (current) {
        const service = canada.create({...qrContext, db: fakeStationDb(current, fleet), getConfig: async () => canada.admitted,
          getQrProfile: async () => canada.profile, now: () => +canada.time});
        const mode = canada.config.cutover?.strategy === 'station-pilot' ? 'pilot' : 'configured';
        routes.push(await inspectOffer(service, id, 'Canada QR engine', canada.config, current, mode));
      } else {
        routes.push(route('qr', 'Canada QR engine', 'blocked', 'Regional station document missing'));
      }
    } else {
      routes.push(route('qr', 'Existing Canadian QR', 'legacy', 'Outside the new Canadian engine cutover'));
    }
  }
  if (station.ctf7Checkout?.channel === 'web-qr') {
    const service = createCtf7Checkout(qrContext);
    routes.push(await inspectOffer(service, id, 'CTF7 QR', null, station));
  }
  return routes;
}

function legacyDashboard(station) {
  try {
    return checkoutMethodsForStation(station.pricing, station.hardware);
  } catch {
    return [];
  }
}

const showSettingValues = new Set(['hardware.gateway', 'hardware.gatewayoptions', 'hardware.scannerOnly', 'hardware.cardTerminal',
  'pricing.cardTerminal', 'pricing.text', 'pricing.currency', 'pricing.checkoutMethods', 'pricing.touch', 'pricing.offline',
  'pricing.phoneCheckout', 'pricing.barcodeCheckout', 'pricing.cardCheckout', 'pricing.rfidCheckout', 'pricing.qrCheckout',
  'pricing.webapp', 'pricing.stripeOfflinePayments', 'pricing.dailyprice', 'pricing.buyprice', 'pricing.authamount',
  'pricing.initialperiod', 'pricing.overdue', 'pricing.taxrate']);
const showSetting = value => value === undefined ? 'unset' : Array.isArray(value) ? value.join(', ') : String(value);
function pricingChanges(before, after) {
  return ['pricing', 'hardware'].flatMap(section => {
    const fields = new Set([...Object.keys(before[section]), ...Object.keys(after[section])]);
    return [...fields].sort().filter(key => !isDeepStrictEqual(before[section][key], after[section][key])).map(key => {
      const path = section + '.' + key;
      return showSettingValues.has(path)
        ? path + ' (' + showSetting(before[section][key]) + ' → ' + showSetting(after[section][key]) + ')' : path;
    });
  });
}

function summarize(station, fleet, routes) {
  const dashboard = legacyDashboard(station);
  const evidence = [...new Set(routes.map(row => row.method))];
  const differences = [];
  let explicit;
  try {
    explicit = normalizeCheckoutMethods(station.pricing?.checkoutMethods);
  } catch {
    differences.push('invalid-method-list');
  }
  const defaults = fleet.templates.get(owner(station))?.sections?.pricing;
  const publishedPricing = readSharedSection(station, 'pricing');
  let defaultChanges = [];
  if (station.clientSettingsOverrides?.pricing) {
    try {
      const derived = readSharedSection(applyKioskPricingOverride(station), 'pricing');
      if (!isDeepStrictEqual(publishedPricing, derived)) differences.push('override-drift');
    } catch {
      differences.push('invalid-pricing-override');
    }
  }
  if (defaults) {
    try {
      const republished = applySharedSections(station, {pricing: defaults});
      defaultChanges = pricingChanges(publishedPricing, readSharedSection(republished, 'pricing'));
      if (defaultChanges.length) differences.push('template-drift');
    } catch {
      differences.push('invalid-pricing-default');
    }
  }
  if (!operationsClassifiesV2(station)) differences.push('monitor-classifier');
  if (station.hardware?.scannerOnly === true && station.hardware?.gateway !== 'APOLLO') differences.push('scanner-gateway-conflict');
  if (routes.some(row => row.status === 'blocked')) differences.push('route-blocked');
  if (routes.some(row => row.status === 'pilot')) differences.push('physical-test-only');
  if (routes.some(row => row.status === 'configured' && row.details?.paymentMode === 'test')) differences.push('test-payment-mode');
  if (routes.some(row => row.status === 'configured' && row.details?.barcodeMode === 'mock')) differences.push('mock-library');
  if (!evidence.length) differences.push('runtime-route-unresolved');
  if (evidence.length && !isDeepStrictEqual(new Set(dashboard), new Set(evidence))) differences.push('dashboard-method-difference');
  return {stationId: station.stationid, active: active(station), gateway: station.hardware?.gateway || 'Missing',
    webapp: station.pricing?.webapp === true, deferred: station.pricing?.stripeOfflinePayments === true,
    explicit, override: Boolean(station.clientSettingsOverrides?.pricing), dashboard, routes, differences, defaultChanges};
}

const describe = {
  'invalid-method-list': 'Stored method list rejected by the existing editor',
  'monitor-classifier': 'Operational monitor generation label differs from the normalized dashboard',
  'invalid-pricing-override': 'Saved station pricing override rejected',
  'override-drift': 'Saved station override and materialized runtime pricing differ',
  'template-drift': 'Republishing the stored client pricing default would change saved station settings',
  'invalid-pricing-default': 'Stored client pricing default rejected',
  'scanner-gateway-conflict': 'Scanner-only flag appears on a non-Apollo gateway',
  'route-blocked': 'An existing route failed a saved configuration or installation check',
  'physical-test-only': 'An offer passed through the physical-test approval path',
  'test-payment-mode': 'The matched payment installation is in Stripe test mode',
  'mock-library': 'The library checkout integration is in mock mode',
  'runtime-route-unresolved': 'No specific checkout adapter can be established from selected evidence',
  'dashboard-method-difference': 'Dashboard methods and the identified checkout adapter differ',
};

const cell = value => String(value ?? '').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');
const table = (headers, lines) => [headers, headers.map(() => '---'), ...lines].map(row => '| ' + row.map(cell).join(' | ') + ' |').join('\n');
const paymentLabel = details => details?.amount > 0 && /^[a-z]{3}$/i.test(details.currency || '')
  ? ' · ' + details.currency.toUpperCase() + ' ' + (details.amount / 100).toFixed(2) + (details.authorizationOnly ? ' hold' : ' upfront')
  : '';
const routeLabel = row => row.method + ' / ' + row.adapter + ' / ' + row.status +
  (row.details?.paymentMode === 'test' ? ' (test payments)' : '') + (row.details?.barcodeMode === 'mock' ? ' (mock integration)' : '') +
  (row.reason ? ' (' + row.reason + ')' : '') + paymentLabel(row.details);
const localTime = time => new Intl.DateTimeFormat('en-CA', {dateStyle: 'medium', timeStyle: 'long', timeZone: 'Asia/Shanghai'}).format(time);

function report(fleet, canada, rows, excluded, omitted) {
  const revision = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {encoding: 'utf8'}).trim();
  const count = filter => rows.filter(filter).length;
  const lines = [
    '# V2 checkout configuration review', '',
    'Dashboard snapshot ' + localTime(fleet.time) + '. Canadian snapshot ' + localTime(canada.time) + '. Dashboard source ' + revision + '.', '',
    'This review supersedes the all-stations audit. It uses the dashboard V2 rule after normalizing the kiosk document, which includes V2 slot arrays. The current offer checks ran against in-memory services with fake inventory. Firestore access was read-only. Physical ejections, returns, payment processing and external library connections were outside this review.', '',
    'Canadian engine release ' + canada.config.cutover.backendRelease + '. The audited cutover admits ' +
      (canada.admitted.admittedStationIds ?? canada.config.stationIds).join(', ') + '.', '',
    table(['Check', 'Count'], [
      ['V2 station records', rows.length],
      ['Unique V2 station IDs', new Set(rows.map(row => row.stationId)).size],
      ['Named station records excluded by the V2 rule', excluded],
      ['Without station IDs', omitted],
      ['Active and enabled by station flags', count(row => row.active)],
      ['Explicit checkout method list', count(row => row.explicit)],
      ['Legacy webapp flag enabled', count(row => row.webapp)],
      ['Gateway missing in the dashboard record', count(row => row.gateway === 'Missing')],
      ['Whole-station pricing override', count(row => row.override)],
      ['Adapter offer checks passed (including pilots)', count(row => row.active && row.routes.some(route => ['configured', 'pilot'].includes(route.status)))],
      ['Saved deferred card payments enabled', count(row => row.deferred)],
    ]), '',
    '## Revised Phase 1', '',
    'Use Station Pricing as the editor and keep the existing checkout-method field. Display the customer method beside the adapter and its setup status. Base that status on current installation and service gates. Preserve the original settings of stations without enough routing evidence, including older web integrations. An existing browser draft, a Stripe gateway value, or the webapp flag does not prove the method is ready.', '',
    'Preserve the separate Stripe reader and mobile web authorization steps, the free button and the item-specific library approval. Keep the original controller, Stripe account, pricing and settlement routing. Match rental and return behavior across the existing V2 adapters before making any change to their checkout flow.', '',
    '## Discrepancies and holdouts', '',
    'Groups overlap. Active means the station flags permit new rentals, independent of connection or physical readiness.', '',
  ];
  for (const [code, description] of Object.entries(describe)) {
    const matches = rows.filter(row => row.differences.includes(code));
    if (!matches.length) continue;
    lines.push('- **' + description + '** (' + matches.length + ' total, ' + matches.filter(row => row.active).length + ' active). ' +
      matches.map(row => row.stationId).join(', ') + '.');
  }
  const defaultDrift = rows.filter(row => row.defaultChanges.length);
  if (defaultDrift.length) {
    lines.push('', '## Effect of republishing client pricing', '',
      'The simulation uses the existing client pricing merge code and preserves whole-station overrides. Arrows show the current setting followed by the result of republishing.', '',
      table(['Station', 'Changed fields'], defaultDrift.map(row => [row.stationId, row.defaultChanges.join('; ')])));
  }
  lines.push('', '## All V2 stations', '',
    table(['Station', 'Station flags', 'Gateway', 'Saved checkout selection', 'Dashboard methods', 'Existing adapter and setup status'], rows.map(row =>
      [row.stationId, row.active ? 'Active' : 'Inactive', row.gateway, row.explicit?.join(', ') || 'Inherited',
        row.dashboard.join(', ') || 'Unresolved', row.routes.map(routeLabel).join(', ') || 'Adapter unverified'])), '');
  return lines.join('\n');
}

async function main() {
  const [canadaEngine, liveRelease] = process.argv.slice(2);
  if (!canadaEngine || !liveRelease) throw new Error('Expected the Canadian engine directory and the healthy running release identifier');
  const {createCaQrCheckout} = require(resolve(canadaEngine, 'caQrCheckout.js'));
  const {admissionConfig} = require(resolve(canadaEngine, 'canadaFleetCutover.js'));
  const admin = require('firebase-admin');
  const credential = admin.credential.applicationDefault();
  const dashboardApp = admin.initializeApp({projectId: 'node-red-alerts', credential});
  const canadaApp = admin.initializeApp({projectId: 'chargerent-canada-prod', credential}, 'checkout-audit-canada');
  try {
    const [fleet, canada] = await Promise.all([readDashboard(admin.firestore(dashboardApp)), readCanada(admin.firestore(canadaApp))]);
    canada.create = createCaQrCheckout;
    canada.admitted = admissionConfig(canada.config, {dashboardFresh: true, release: liveRelease});
    if (!canada.admitted.enabled) throw new Error('Canadian configuration and running release did not match');
    const named = fleet.stations.filter(row => typeof row.stationid === 'string' && row.stationid.trim()).sort((a, b) =>
      a.stationid.localeCompare(b.stationid, 'en-US', {numeric: true}));
    const v2 = named.filter(station => isV2Kiosk(normalizeKioskData([station])[0]));
    const rows = await Promise.all(v2.map(async station => summarize(station, fleet, await currentRoutes(station, fleet, canada))));
    process.stdout.write(report(fleet, canada, rows, named.length - v2.length, fleet.stations.length - named.length));
  } finally {
    await Promise.all([dashboardApp.delete(), canadaApp.delete()]);
  }
}

main().catch(error => {
  // Never print a raw SDK error, stack, or document.
  console.error('Checkout audit failed' + (Number.isInteger(error.code) ? ' (Firestore status ' + error.code + ')' : ''));
  process.exitCode = 1;
});
