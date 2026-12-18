import {createRoot} from 'react-dom/client';
import UiProfilesPage from '../../src/pages/UiProfilesPage.jsx';
import {createDefaultKioskUiProfile} from '../../src/utils/kioskUiProfiles.js';
import {mergeProfileSection, isProfileSectionTarget} from '../../functions/uiProfileSections.mjs';
import {resolveProfileKiosks} from '../../src/utils/profileDevices.js';
import '../../src/index.css';

const params = new URLSearchParams(location.search);
const localAndroid = params.has('localAndroid');
const labPath = '/portal/local-android/stripe-ui';
async function labProfile(suffix='',method='GET',data) {
  const response=await fetch(labPath+suffix,{method,...(data?{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
  if (!response.ok) throw new Error('The local Android simulator did not accept the profile.');
  const result=await response.json();
  if (result.simulation!==true || result.stationId!=='LOCAL-KIOSK') throw new Error('This test can only publish to the local Android simulator.');
  return result;
}
let profiles = ['CLIENT', 'OTHER', 'EMPTY', 'LEGACY'].map(createDefaultKioskUiProfile);
if (params.has('legacyTouch')) profiles.forEach(profile => {profile.applicationProfiles.chargerentMedia.checkout.touch = false;});
const legacyCheckout = params.has('legacyCheckout');
const appStationIds = legacyCheckout ? ['US0112', 'US0113', 'FR0111'] : ['US8012', 'US8013', 'FR8011'];
const stations = appStationIds.map((stationid, index) => ({stationid, info: {client: index === 2 ? 'OTHER' : 'CLIENT', location: `Location ${index + 1}`}, hardware: {type: legacyCheckout ? 'CK50' : 'CK48', screen: '32in'}, ui: {mode: 'UI'}, pricing: {touch: index !== 0}, profileCapabilities: {chargerentApp: !params.has('stale')}}));
if (params.has('checkoutSamples')) {
  stations[0].pricing = {checkoutMethods: ['qr']};
  stations[1].pricing = {checkoutMethods: ['qr']};
  stations[1].clientSettingsOverrides = {pricing: {checkoutMethods: ['card'], cardTerminal: 'stripe_m2'}};
}
if (params.has('mixedGenerations')) {
  appStationIds.push('US0118');
  stations.push({stationid: 'US0118', info: {client: 'CLIENT'}, hardware: {type: 'CK50', screen: '32in'}, ui: {mode: 'UI'}, pricing: {checkoutMethods: ['card']}, profileCapabilities: {chargerentApp: true}});
}
if (params.has('mixedBrands')) {stations[0].stationBrand = 'eventcharging'; stations[1].stationBrand = 'chargedrops';}
stations.push({stationid: 'US8014', info: {client: params.get('types') === 'mixed' ? 'CLIENT' : 'LEGACY', location: 'Existing V2 screen'}, hardware: {type: 'CK48', screen: '32in'}, ui: {mode: 'UI'}, profileCapabilities: {chargerentApp: params.has('stale')}});
stations.push({stationid: 'US8015', info: {client: params.get('types') === 'mixed' ? 'CLIENT' : 'LEGACY', location: 'Screenless'}, hardware: {type: 'CK48', screen: 'NO SCREEN'}});
if (localAndroid) stations.splice(0,stations.length,{stationid:'LOCAL-KIOSK',info:{client:'CLIENT',location:'Android simulator'},hardware:{type:'CK48',screen:'32in'},ui:{mode:'UI'},pricing:{touch:true},profileCapabilities:{chargerentApp:true}});
const capabilities = {scopedProfiles: 1, chargerentAppProfiles: 1, chargerentAppKioskPublishing: params.has('old') ? 0 : 1, receiptPages: 1, integratedKioskStationIds: localAndroid ? ['LOCAL-KIOSK'] : appStationIds};
window.profileWrites = []; window.profileCommands = [];
const request = async (name, data) => {
  if (name === 'uiProfile_list') {
    if (localAndroid) {
      const {published}=await labProfile();
      if (published) profiles[0].applicationProfiles.chargerentMedia.stripeUi=published;
    }
    return {profiles: structuredClone(profiles), capabilities};
  }
  if (name === 'phoneControl_listDevices') return {devices: []};
  window.profileWrites.push({name, data: structuredClone(data)});
  if (name === 'uiProfile_upsert') {
    const saved = profiles.find(profile => profile.id === data.profile.id);
    const profile = {...mergeProfileSection(saved, data.profile, data.section), version: saved.version + 1};
    profiles = profiles.map(item => item.id === profile.id ? profile : item);
    return {profile: structuredClone(profile)};
  }
  if (name === 'uiProfile_apply') {
    const profile = profiles.find(profile => profile.id === data.profileId);
    const targets = resolveProfileKiosks(stations, capabilities).filter(kiosk => data.stationids.includes(kiosk.stationid));
    if (targets.length !== data.stationids.length || targets.some(kiosk => kiosk.info.client !== profile.clientId || !isProfileSectionTarget(kiosk, data.section))) throw new Error('Incompatible client or device type.');
    if (localAndroid && data.section==='chargerentApp') {
      const lab=await labProfile();
      const saved=await labProfile('','PUT',{version:lab.version,draft:profile.applicationProfiles.chargerentMedia.stripeUi});
      await labProfile('/publish','POST',{version:saved.version,baseRevision:saved.revision});
    }
    return {kiosks: targets};
  }
  throw new Error('Unexpected fixture operation: ' + name);
};
createRoot(document.getElementById('root')).render(<UiProfilesPage profileApi={request} currentUser={{isAdmin:true}} allStationsData={stations} initialClientId="CLIENT" initialSection="chargerentApp" onCommand={async (stationid, command) => window.profileCommands.push({stationid, command})} onNavigateToDashboard={() => {}} t={key => key}/>);
