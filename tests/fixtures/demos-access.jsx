import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import AdminPage from '../../src/pages/AdminPage.jsx';
import ClientAdminCard from '../../src/pages/ClientAdminCard.jsx';
import DemosPage from '../../src/pages/DemosPage.jsx';
import {auth} from '../../src/firebase-config.js';
import '../../src/index.css';
const params=new URLSearchParams(location.search);
const role=params.get('role')||'user';
const profile={uid:'fixture-user',username:'fixture-user',clientId:'FIXTURE',role,isAdmin:role==='admin',features:{demos:params.get('demos')==='1'},commands:{}};
if(params.get('workspace')==='1')Object.defineProperty(auth,'currentUser',{configurable:true,value:{uid:profile.uid,getIdToken:async()=> 'fixture-token'}});
function Fixture(){
 const [page,setPage]=useState(params.get('workspace')==='1'?'demos':'admin');
 const [client,setClient]=useState({...profile,active:true,role:role==='partner'?'partner':'user',isAdmin:false});
 const [saved,setSaved]=useState(null);
 return <>
  {params.get('card')==='1'?<><ClientAdminCard client={client} currentUser={{role:'admin',isAdmin:true}} featuresList={['demos']} commandsList={[]} t={key=>key} isEditing editedData={client} onDataChange={(key,value)=>setClient(previous=>key==='features.demos'?{...previous,features:{...previous.features,demos:value}}:{...previous,[key]:value})} onSave={()=>setSaved(client)} onCancel={()=>{}} /><output data-saved>{saved?JSON.stringify(saved.features):''}</output></>:
   page==='demos'?<DemosPage currentUser={profile} onNavigateToAdmin={()=>setPage('admin')} onNavigateToDashboard={()=>setPage('dashboard')} onLogout={()=>{}} t={key=>key} />:
   page==='admin'?<AdminPage currentUser={profile} onNavigateToDemos={()=>setPage('demos')} onNavigateToDashboard={()=>setPage('dashboard')} onLogout={()=>{}} t={key=>key} language="en" setLanguage={()=>{}} />:<p>Dashboard</p>}
 </>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
