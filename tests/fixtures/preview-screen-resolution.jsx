import ck40Profile from './ck40-profile.json';
import {createRoot} from 'react-dom/client';
import UiProfilesPage from '../../src/pages/UiProfilesPage.jsx';
import {createDefaultKioskUiProfile} from '../../src/utils/kioskUiProfiles.js';
import '../../src/index.css';

const profile=createDefaultKioskUiProfile('SCREEN_TEST');
profile.applicationProfiles.chargerentMedia={...profile.applicationProfiles.chargerentMedia,stripeUi:ck40Profile,checkout:{enabled:true,height:.16}};
const stations=['US6000','US6001','US8012'].map(stationid=>({
  stationid,stationBrand:'eventcharging',info:{client:'SCREEN_TEST',location:'Local preview fixture'},
  hardware:{type:stationid==='US6000'?'CT12':stationid==='US8012'?'CK40':'',gateway:'STRIPE',gatewayoptions:'INITIALPRICE'},
  pricing:{text:'EVENT - SIMPLE',touch:false,currency:'US',buyprice:stationid==='US8012'?55:1,overdue:stationid==='US8012'?1:30,authamount:1,initialprice:1,initialperiod:24},
  profileCapabilities:{chargerentApp:true},
}));
window.profileWrites=[];
window.screenReads=0;
const request=async(name,data)=>{
  if(name==='uiProfile_list')return {profiles:[profile],capabilities:{scopedProfiles:1,chargerentAppProfiles:1,chargerentAppKioskPublishing:1}};
  window.profileWrites.push({name,data});
  throw new Error('This fixture is read-only.');
};
const devices=async()=>{
  window.screenReads++;
  if(new URLSearchParams(location.search).has('unavailable'))throw new Error('Device status unavailable.');
  return {devices:[{
    stationId:'US6000',deviceKind:'integrated_kiosk',enrollmentState:'active',inventoryAt:1000,
    inventory:{media:{stationWallpaper:{appliedKey:'US6000:eventcharging:1280x800:1'}}},
  },{stationId:'US8012',deviceKind:'integrated_kiosk',enrollmentState:'active',inventoryAt:1000,inventory:{media:{stationWallpaper:{appliedKey:'US8012:chargerent:1080x1920:1'}}}}]};
};
createRoot(document.getElementById('root')).render(<UiProfilesPage
  profileApi={request} campaignDevices={devices} currentUser={{isAdmin:true}}
  allStationsData={stations} initialClientId="SCREEN_TEST" initialSection="chargerentApp"
  onNavigateToDashboard={()=>{}} t={key=>key}
/>);
