import {useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import SynchronizedMediaPreview from '../../src/integrated-media/SynchronizedMediaPreview.jsx';
import MediaCampaignWizard from '../../src/components/media/MediaCampaignWizard.jsx';
import '../../src/index.css';
const assets=['en-top','fr-top','en-bottom','fr-bottom','static-bottom'].map(id=>({id,name:id,mimeType:'image/png',bytes:5000}));
const top={id:'top',label:'Top',type:'playlist',x:0,y:0,width:1,height:.6,items:assets.slice(0,2).map(a=>({assetId:a.id,durationMs:1000,rotation:0,fit:'contain'}))};
const initialBottom={...top,id:'bottom',label:'Bottom',y:.6,height:.4,items:assets.slice(2,4).map(a=>({assetId:a.id,durationMs:8000,rotation:0,fit:'contain'}))};
window.sequenceWrites=[];
const request=async(path,options={})=>{if(path==='/library')return {assets};if(options.body){const body=JSON.parse(options.body);window.sequenceWrites.push(body);return {campaign:{id:'fixture',editVersion:1,draft:body,stationIds:[]}};}throw Error('Unexpected fixture route '+path);};
const devices=async()=>({devices:[{id:'device',stationId:'CA8000',deviceKind:'integrated_kiosk',inventory:{media:{supportsStationBackground:true,supportsSynchronizedMedia:true}}}]});
function Harness(){
 const [fixed,setFixed]=useState(false);
 const library=useMemo(()=>Object.fromEntries(assets.map(a=>[a.id,a])),[]);
 const zones=useMemo(()=>[top,fixed?{...initialBottom,items:[{assetId:'static-bottom',durationMs:1000,rotation:0,fit:'contain'}]}:initialBottom],[fixed]);
 if(new URLSearchParams(location.search).has('wizard'))return <MediaCampaignWizard clientId="YYZ" kiosks={[{stationid:'CA8000',info:{client:'YYZ'}}]} apiRequest={request} listDevices={devices} initialCampaign={{id:'fixture',editVersion:1,draft:{name:'Bilingual pair',layout:'stack',mediaType:'image',stationBrandBackground:false,zones:[top,initialBottom],stationIds:['CA8000'],checkout:{enabled:false,height:.16},popup:{durationMs:5000,successTemplate:'Take it',returnTemplate:'Thanks',failureTemplate:'Try again'}}}}/>;
 return <main style={{padding:20}}><h1>Synchronized campaign preview</h1><label><input type="checkbox" checked={fixed} onChange={e=>setFixed(e.target.checked)}/>Static bottom</label><div style={{position:'relative',width:360,height:640,background:'#222'}}><SynchronizedMediaPreview zones={zones} assets={library}/></div></main>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
