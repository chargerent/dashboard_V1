import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import UiProfilesPage from '../../src/pages/UiProfilesPage.jsx';
import DashboardPage from '../../src/pages/DashboardPage.jsx';
import {normalizeKioskData} from '../../src/utils/helpers.js';
import {createDefaultKioskUiProfile} from '../../src/utils/kioskUiProfiles.js';
import {mergeProfileSection} from '../../functions/uiProfileSections.mjs';
import {isClientWorkspaceStation, stationClientId} from '../../src/utils/clientStationWorkspace.js';
import {SHARED_SECTIONS, readSharedSection, applySharedSections, readAddress} from '../../functions/clientStationSettings.mjs';
import {normalizeCheckoutPricing} from '../../functions/checkoutMethods.mjs';
import {hardwareForCardTerminal} from '../../functions/cardTerminals.mjs';
import '../../src/index.css';

const params = new URLSearchParams(location.search);
const v1P68Only = params.has('v1P68Only');
const activeFilterScenario = params.has('activeFilter');
const checkoutPreview = params.has('checkoutPreview') && !v1P68Only;
const role = params.get('role') || 'admin';
const user = role === 'admin' ? {isAdmin: true, username: 'test-admin'} : role === 'viewer'
  ? {clientId: 'CLIENT', features: {ui_editor: true}} : {clientId: role === 'partner' ? 'PARTNER' : 'CLIENT', role, commands: {edit: true}};
const records = v1P68Only ? [
  {stationid: 'FR0135', info: {client: 'CHARGEBOX', place: 'V1 P68'}, hardware: {type: 'CT10', screen: 'NO SCREEN', gateway: 'PAYTERP68'}, screen: {mode: 'picture'}, ui: {mode: 'media'}},
] : [
  {stationid: 'US8012', info: {client: 'CLIENT', rep: 'PARTNER', place: 'NORTH LOBBY', location: 'CONVENTION CENTER', address: '1 Test Street', autoGeocode: false}, hardware: {type: 'CK48', screen: '32IN', sn: 'TERMINAL-NORTH', gateway: 'STRIPE', checkoutExecution: 'local', billingOwner: 'local_station_v1'}, pricing: {dailyprice: 5, taxrate: 7, text: 'EVENT - SIMPLE', currency: 'US', symbol: '$'}, ui: {mode: 'media'}, profileCapabilities: {chargerentApp: true}},
  {stationid: 'US8013', info: {client: 'CLIENT', rep: 'PARTNER', place: 'SOUTH LOBBY', location: 'CONVENTION CENTER'}, hardware: {type: 'CK48', sn: 'TERMINAL-SOUTH', screen: 'NO SCREEN', checkoutExecution: 'local', billingOwner: 'local_station_v1'}, pricing: {dailyprice: 6}},
  {stationid: 'FR0002', info: {client: 'OTHER', rep: 'PARTNER', place: 'APP KIOSK', location: 'OTHER VENUE'}, hardware: {type: 'CK50', screen: '32IN'}, pricing: {dailyprice: 9}, profileCapabilities: {chargerentApp: true}},
  {stationid: 'US8014', info: {client: '', place: 'WAREHOUSE'}, hardware: {type: 'CK48'}},
  {stationid: 'US0118', info: {client: 'CLIENT', place: 'LEGACY V1'}, hardware: {type: 'CK50', screen: '7IN'}},
];
if (checkoutPreview) {
  records[0].pricing = normalizeCheckoutPricing({...records[0].pricing, checkoutMethods: ['card'], cardTerminal: 'stripe_m2'});
  records[1].hardware.screen = '32IN';
  records[1].profileCapabilities = {chargerentApp: true};
  records[1].pricing = normalizeCheckoutPricing({...records[1].pricing, checkoutMethods: ['qr']});
}
if (activeFilterScenario) {
  records.push(
    {stationid: 'US8090', active: true, timestamp: new Date().toISOString(), info: {client: 'CLIENT', place: 'IAAPA CURRENT', location: 'CONVENTION CENTER'}, hardware: {type: 'CK50', screen: '7IN'}},
    {stationid: 'US0190', timestamp: '2025-11-22T13:12:39.585Z', info: {client: 'CLIENT', place: 'IAAPA STALE', location: 'CONVENTION CENTER'}, hardware: {type: 'CK50', screen: '7IN'}},
  );
}
const fixtureClients = v1P68Only ? ['CHARGEBOX'] : ['CLIENT', 'OTHER', 'EMPTY'];
let profiles = fixtureClients.map(createDefaultKioskUiProfile);
const sections = ['info', 'wifi', 'hardware', 'pricing', 'formoptions', 'marketingoptions', 'analyticsoptions'];
const hash = value => JSON.stringify(value || {});
const describe = kiosk => ({kiosk: structuredClone(kiosk), assignmentVersion: kiosk.clientAssignment?.version || 0, sectionHashes: Object.fromEntries(sections.map(key => [key, hash(kiosk[key])]))});
window.stationWrites = []; window.workspaceNavigation = []; window.fixtureStations = records;
window.sierraWrites = [];
const sierraStates = new Map();
function sierraState(clientId) {
  if (!sierraStates.has(clientId)) sierraStates.set(clientId, JSON.parse(sessionStorage.getItem(`sierraFixture:${clientId}`) || 'null') || {
    clientId, selected: params.get('sierra') === 'existing' && clientId === 'CLIENT', version: '1', canConfigure: user.isAdmin === true,
    stationIds: records.filter(kiosk => kiosk.info.client === clientId).map(kiosk => kiosk.stationid),
    settings: {enabled: params.get('sierra') === 'existing', endpoint: '', audience: '', mode: params.get('sierra') === 'existing' ? 'mock' : 'live', stationIds: ['US8012'], sip2: {}},
    pool: {version: '1', enabled: false, stationIds: [], availableCount: params.get('sierra') === 'existing' ? 59 : 0, assignedCount: params.get('sierra') === 'existing' ? 1 : 0, importedCount: params.get('sierra') === 'existing' ? 60 : 0},
  });
  return sierraStates.get(clientId);
}
window.changeFixtureStation = (id, section, patch) => {
  const kiosk = records.find(station => station.stationid === id);
  kiosk[section] = {...kiosk[section], ...patch};
};
const templates = new Map();
const locationDefaultsClients = new Set();
const locationHash = kiosk => hash({info: kiosk.info, override: kiosk.clientSettingsOverrides?.location});
const pricingHash = kiosk => hash({pricing: kiosk.pricing, override: kiosk.clientSettingsOverrides?.pricing || null, gateway: kiosk.hardware?.gateway || '', cardTerminal: kiosk.hardware?.cardTerminal || ''});
const describeStation = kiosk => {
  const defaults = templates.get(stationClientId(kiosk))?.pricing?.pricing || null;
  const location = locationDefaultsClients.has(stationClientId(kiosk)) ? readAddress(templates.get(stationClientId(kiosk))?.info) : null;
  return {...describe(kiosk), clientPricing: {defaults, defaultsHash: hash(defaults), overridden: Boolean(kiosk.clientSettingsOverrides?.pricing), overrideHash: pricingHash(kiosk)},
    clientLocation: {defaults: location, defaultsHash: hash(location), overridden: Boolean(kiosk.clientSettingsOverrides?.location), overrideHash: locationHash(kiosk)}};
};
const clientStations = clientId => records.filter(kiosk => stationClientId(kiosk) === clientId && isClientWorkspaceStation(kiosk)).sort((a, b) => a.stationid.localeCompare(b.stationid));
function describeClient(clientId) {
  const stations = clientStations(clientId), template = templates.get(clientId) || {};
  const sections = Object.fromEntries(SHARED_SECTIONS.map(key => [key, template[key] ?? readSharedSection(stations[0], key)]));
  const preview = stations.length ? applySharedSections({...stations[0], clientSettingsOverrides: {location: null}}, sections, {locationDefaults: true}) : null;
  if (preview) preview.clientSettingsOverrides = {};
  return {clientId, locationDefaults: 1, kiosk: preview,
    stationIds: stations.map(kiosk => kiosk.stationid), membershipHash: hash(stations.map(kiosk => [kiosk.stationid, kiosk.clientAssignment?.version || 0])),
    sectionHashes: Object.fromEntries(SHARED_SECTIONS.map(key => [key, hash({template: template[key], stations: stations.map(kiosk => readSharedSection(kiosk, key))})])),
    differences: Object.fromEntries(SHARED_SECTIONS.map(key => [key, stations.filter(kiosk => !(key === 'pricing' && kiosk.clientSettingsOverrides?.pricing) && hash(readSharedSection(kiosk, key)) !== hash(sections[key])).length])),
    pricingOverrideStationIds: stations.filter(kiosk => kiosk.clientSettingsOverrides?.pricing).map(kiosk => kiosk.stationid)};
}
const request = async (name, data) => {
  if (name === 'uiProfile_list' && params.has('holdProfiles')) await new Promise(resolve => {window.releaseProfileList = resolve;});
  if (name === 'uiProfile_list') return {profiles: structuredClone(params.has('legacyCreate') ? [...profiles, createDefaultKioskUiProfile('TEST')] : profiles), clients: fixtureClients, capabilities: {clientStationLocations: params.has('old') ? 0 : 1, clientStationPricingOverrides: params.has('old') ? 0 : 1, librarySierraSettings: params.has('sierra') ? 1 : 0, stationSettings: params.has('old') ? 0 : 1, clientStationSettings: params.has('old') ? 0 : 1, clientStationAssignment: params.has('old') ? 0 : 1, clientProfileCreation: params.has('old') || params.has('legacyCreate') ? 0 : 1, stationBranding: 1, scopedProfiles: 1, chargerentAppProfiles: 1, chargerentAppKioskPublishing: 1}};
  if (name === 'uiProfile_createClient') {
    const clientId = String(data.clientId || '').trim().toUpperCase();
    if (profiles.some(profile => profile.clientId === clientId)) throw new Error('That client already exists. Choose it from the client list.');
    const profile = createDefaultKioskUiProfile(clientId);
    profiles = [...profiles, profile];
    window.stationWrites.push({name, data: structuredClone(data)});
    return {ok: true, profile: structuredClone(profile)};
  }
  if (name === 'librarySierra_settings') {
    const state = sierraState(data.clientId);
    if (data.action && data.action !== 'read') {
      if (window.failSierraAction) throw new Error('Library settings changed. Reload before saving; your draft has been kept.');
      if (data.action === 'select') {state.selected = data.selected; state.version = String(Number(state.version) + 1);}
      if (data.action === 'save') {state.settings = structuredClone(data.settings); state.version = String(Number(state.version) + 1);}
      if (data.action === 'pool') state.pool = {...state.pool, enabled: data.enabled, stationIds: data.stationIds, version: String(Number(state.pool.version) + 1)};
      if (data.action === 'import') {state.pool.availableCount += data.barcodes.length; state.pool.importedCount += data.barcodes.length;}
      window.sierraWrites.push(structuredClone(data)); sessionStorage.setItem(`sierraFixture:${data.clientId}`, JSON.stringify(state));
    }
    return structuredClone(state);
  }
  if (name === 'kiosk_getClientSettings') return describeClient(data.clientId);
  if (name === 'kiosk_saveClientSettings') {
    const snapshot = describeClient(data.clientId);
    if (snapshot.membershipHash !== data.expectedMembershipHash) throw new Error('The client’s stations changed. Reload shared settings before saving; your draft has been kept.');
    if (snapshot.sectionHashes[data.section] !== data.expectedSectionHash) throw new Error('These client settings changed. Reload before saving; your draft has been kept.');
    const value = readSharedSection(data.kiosk, data.section);
    if (data.section === 'pricing') value.pricing = normalizeCheckoutPricing(value.pricing);
    templates.set(data.clientId, {...templates.get(data.clientId), [data.section]: value});
    const kiosks = clientStations(data.clientId).map(station => {
      Object.assign(station, applySharedSections(station, {[data.section]: value}, {locationDefaults: data.section === 'info', previousInfo: snapshot.kiosk.info}));
      return structuredClone(station);
    });
    if (data.section === 'info') locationDefaultsClients.add(data.clientId);
    window.stationWrites.push({name, data: structuredClone(data)});
    return {...describeClient(data.clientId), kiosks};
  }
  const kiosk = records.find(station => station.stationid === data.stationid);
  if (name === 'kiosk_getClientStation') return describeStation(kiosk);
  if (name === 'kiosk_saveStationPricing') {
    const snapshot = describeStation(kiosk);
    if (stationClientId(kiosk) !== data.expectedClientId || snapshot.assignmentVersion !== data.expectedAssignmentVersion || snapshot.clientPricing.overrideHash !== data.expectedOverrideHash || snapshot.clientPricing.defaultsHash !== data.expectedDefaultsHash) throw new Error('Station or client pricing changed. Reload before saving; your draft has been kept.');
    kiosk.pricing = normalizeCheckoutPricing(data.useClientDefaults ? snapshot.clientPricing.defaults : data.pricing);
    kiosk.hardware = hardwareForCardTerminal(kiosk.hardware, kiosk.pricing);
    kiosk.clientSettingsOverrides = {...kiosk.clientSettingsOverrides, pricing: data.useClientDefaults ? null : structuredClone(kiosk.pricing)};
    window.stationWrites.push({name, data: structuredClone(data)});
    return describeStation(kiosk);
  }
  if (name === 'kiosk_updateSection' || name === 'kiosk_assignClient') {
    if (stationClientId(kiosk) !== data.expectedClientId || (kiosk.clientAssignment?.version || 0) !== data.expectedAssignmentVersion) throw new Error('This station’s client assignment changed. Reload it before saving.');
    if (name === 'kiosk_updateSection') {
      if (hash(kiosk[data.section]) !== data.expectedSectionHash) throw new Error('These station settings changed. Reload before saving; your draft has been kept.');
      if (data.locationOnly) {
        const current = describeStation(kiosk).clientLocation;
        if (data.expectedLocationHash !== undefined && data.expectedLocationHash !== current.overrideHash || data.expectedDefaultsHash !== undefined && data.expectedDefaultsHash !== current.defaultsHash) throw new Error('Station or client address changed. Reload before saving; your draft has been kept.');
        if (data.useClientDefaults && !current.defaults) throw new Error('Save the client address in Info first.');
        kiosk.info = {...kiosk.info, ...(data.useClientDefaults ? current.defaults : data.kiosk.info)};
        kiosk.clientSettingsOverrides = {...kiosk.clientSettingsOverrides, location: data.useClientDefaults ? null : readAddress(kiosk.info)};
      } else kiosk[data.section] = data.placeOnly ? {...kiosk.info, place: data.kiosk.info.place} : structuredClone(data.kiosk[data.section]);
    } else {
      if (!user.isAdmin) throw new Error('Only administrators can assign stations.');
      kiosk.info = {...kiosk.info, client: data.clientId};
      kiosk.clientAssignment = {version: (kiosk.clientAssignment?.version || 0) + 1, assignedAt: new Date().toISOString(), contentReviewRequired: true};
      kiosk.ui = {}; kiosk.uiProfileId = '';
      kiosk.clientSettingsOverrides = {};
      Object.assign(kiosk, applySharedSections(kiosk, templates.get(data.clientId) || {}, {locationDefaults: locationDefaultsClients.has(data.clientId)}));
    }
    window.stationWrites.push({name, data: structuredClone(data)});
    return describeStation(kiosk);
  }
  if (name === 'uiProfile_upsert') {
    const saved = profiles.find(profile => profile.id === data.profile.id);
    const profile = data.section
      ? {...mergeProfileSection(saved, data.profile, data.section), version: saved.version + 1}
      : {...structuredClone(data.profile), version: 1};
    profiles = saved ? profiles.map(item => item.id === profile.id ? profile : item) : [...profiles, profile];
    window.stationWrites.push({name, data: structuredClone(data)}); return {profile};
  }
  if (name === 'uiProfile_setStationBrand') {
    if (data.expectedStationBrand !== (kiosk.stationBrand || 'chargerent')) throw new Error('The station brand changed.');
    kiosk.stationBrand = data.stationBrand; window.stationWrites.push({name, data: structuredClone(data)});
    return {kiosk: structuredClone(kiosk)};
  }
  if (name === 'phoneControl_listDevices') return {devices: []};
  throw new Error(`Unexpected test request ${name}`);
};
function Fixture() {
  const [stations, setStations] = useState(structuredClone(records));
  const [screen, setScreen] = useState(params.has('dashboard') ? 'dashboard' : 'profiles');
  const [profileNavigation, setProfileNavigation] = useState({initialClientId: v1P68Only ? 'CHARGEBOX' : 'CLIENT', initialStationId: v1P68Only ? 'FR0135' : 'US8012'});
  const [dashboardSearch, setDashboardSearch] = useState('');
  const visible = user.isAdmin ? stations : stations.filter(station => role === 'partner' ? station.info.rep === user.clientId : station.info.client === user.clientId);
  if (screen === 'dashboard') {
    const noop = () => {};
    return <DashboardPage clientInfo={{...user, features: {details: true, stationid: true}, commands: {edit: true}}} allStationsData={normalizeKioskData(stations.map(station => ({...station, status: 'provisioned', timestamp: station.timestamp || new Date().toISOString(), ...(station.hardware.type === 'CK48' ? {modules: [{id: `${station.stationid}-module`, output: true, lastUpdated: station.timestamp || new Date().toISOString(), slots: [{position: 1, sn: 'fixture-charger', batteryLevel: 100}]}]} : {})})))}
      rentalData={[]} kiosksReady initialStatusCheck={false} setInitialStatusCheck={noop} t={key => key} language="en" setLanguage={noop}
      initialSearch={dashboardSearch}
      onNavigateToUiProfiles={navigation => {window.workspaceNavigation.push(navigation); if (params.has('roundtrip')) {setProfileNavigation(navigation); setScreen('profiles');}}} onNavigateToDashboard={noop} onNavigateToAdmin={noop} onLogout={noop}
      manageIgnoredKiosk={noop} onCommand={noop} setEjectingSlots={noop} setCommandStatus={noop} pendingSlots={[]} ejectingSlots={[]} failedEjectSlots={[]} lockingSlots={[]} />;
  }
  return <>{checkoutPreview && <p role="status" className="bg-cyan-100 p-3 text-center text-sm text-slate-900">Local preview with sample kiosks and simulated Pricing saves.</p>}
    <UiProfilesPage currentUser={user} profileApi={request}
    campaignApi={async route => route.startsWith('/campaigns') ? {campaigns: [], capabilities: {clientCampaigns: 0}} : route === '/assets' ? {assets: []} : Promise.reject(new Error('Campaign operations are disabled in this local sample.'))}
    campaignDevices={async () => ({devices: []})} {...profileNavigation} initialSection={params.get('section') || 'stationSettings'}
    allStationsData={visible} referenceTime={new Date().toISOString()} t={key => ({lease_amount: 'Lease amount'}[key] || key)}
    onStationUpdated={kiosk => setStations(previous => previous.map(station => station.stationid === kiosk.stationid ? {...station, ...kiosk} : station))}
    onNavigateToDashboard={(stationId = '') => {window.workspaceNavigation.push('dashboard'); window.workspaceDashboardSearch = stationId; if (params.has('roundtrip')) {setDashboardSearch(stationId); setScreen('dashboard');}}} onNavigateToAdmin={() => window.workspaceNavigation.push('admin')} onLogout={() => window.workspaceNavigation.push('logout')} />
  </>;
}
window.workspaceEligibleIds = records.filter(isClientWorkspaceStation).map(station => station.stationid);
createRoot(document.getElementById('root')).render(<Fixture />);
