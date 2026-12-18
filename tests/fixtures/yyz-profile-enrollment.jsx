import {createRoot} from 'react-dom/client';
import UiProfilesPage from '../../src/pages/UiProfilesPage.jsx';
import '../../src/index.css';

const root=createRoot(document.getElementById('root'));
const local=async data=>{
  const response=await fetch('/portal/__yyz/lab/profile-enrollment',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const json=await response.json();
  if(!response.ok)throw Error(json.error?.message||'Local enrollment service unavailable.');
  return json.result;
};
const media=async path=>{
  if(!path.startsWith('/campaigns'))throw Error('Only local campaign lookup is available.');
  const response=await fetch('/portal/__yyz'+path);
  if(!response.ok)throw Error('Local campaign unavailable.');
  return response.json();
};
async function render() {
  if(import.meta.env.MODE!=='yyz-enrollment')throw Error('Start Vite with --mode yyz-enrollment.');
  const {profile,stations}=await local({action:'devProfile'});
  const request=async(name,data)=>{
    if(name==='kioskProfileEnrollment_manage')return local(data);
    if(name==='uiProfile_list')return {profiles:[profile],capabilities:{scopedProfiles:1,chargerentAppProfiles:1,chargerentAppKioskPublishing:1,integratedKioskStationIds:stations.map(station=>station.stationid)}};
    if(name==='phoneControl_listDevices')return {devices:[]};
    throw Error('The YYZ dev environment only accepts profile enrollment changes.');
  };
  root.render(<><p className="bg-cyan-950 px-6 py-2 text-sm font-semibold text-white">Local development · YYZ virtual kiosk</p>
    <UiProfilesPage currentUser={{isAdmin:true}} profileApi={request} campaignApi={media}
      campaignDevices={async()=>({devices:[]})} allStationsData={stations} initialClientId="SDI"
      initialSection="enrollment" onNavigateToDashboard={()=>{}} t={key=>key}/></>);
}
render().catch(error=>root.render(<p role="alert">{error.message}</p>));
