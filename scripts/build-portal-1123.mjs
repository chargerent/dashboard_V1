// Apply the tunnel-only release to the verified 1.122 loss18 archive, not a stale build.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';
import {transformSync} from 'esbuild';

const [base, out] = process.argv.slice(2);
const read = file => fs.readFileSync(file, 'utf8');
const html = read(base + '/index.html');
assert.equal(createHash('sha256').update(html).digest('hex'), '6e1a12e61e39b34b1f34fb05cc05218e428358573179fc47299f14fd8963e054');
const suffix = '-loss18-20261217.js';
const rename = s => s.replaceAll(suffix, '-loss18-1123.js');
const names = fs.readdirSync(base + '/assets').filter(n => n.endsWith(suffix));
assert.equal(names.length, 38);
fs.mkdirSync(out + '/assets', {recursive:true});
function update(s) {
  function replace(a,b,count=1) {
    assert.equal(s.split(a).length-1,count,a);
    s=s.replaceAll(a,()=>b);
  }
  const start=s.indexOf('function acceptTunnelCheck('), end=s.indexOf('const getStationModel =',start);
  assert.ok(start>0 && end>start);
  const notice=read('src/components/Dashboard/PortalUpdateNotice.jsx')
    .replace(/^import .*$/m,'const {useEffect,useState}=d;')
    .replace('export default function','function')
    .replace('import.meta.env.BASE_URL','"/portal/"');
  s=s.slice(0,start)+read('src/utils/tunnelVerification.js').replaceAll('export function','function')+
    'const PortalNotice=(()=>{'+transformSync(notice,{loader:'jsx',jsxFactory:'d.createElement'}).code+';return PortalUpdateNotice})();'+s.slice(end);
  replace('Gd="1.122"','Gd="1.123"');
  replace('we&&n.jsx("div",{className:"bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded relative mb-', 'n.jsx(PortalNotice,{}),we&&n.jsx("div",{className:"bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded relative mb-');
  for (const type of ['ssh','ngrok']) {
    replace('p.tunnelConnected===!0||p.connected===!0||p.'+type+'===!0','tunnelIsUp(p)');
    replace('e.'+type+'?"'+type+' disconnect"',type+'Up?"'+type+' disconnect"',2);
    replace('status:e.'+type+',label:t("'+type+'")','status:'+type+'Up,label:t("'+type+'")');
  }
  const controls=read('src/components/kiosk/KioskControlPanel.jsx');
  const hooks=controls.slice(controls.indexOf('const [now, setNow]'),controls.indexOf('const debugContext = { stationid: kiosk.stationid'));
  assert.ok(hooks.includes('const ngrokUp'));
  const prefix='function $c({kiosk:e,t,onCommand:r,serverUiVersion:s,serverFlowVersion:a,clientInfo:i,_isOnline:c,disabled:l=!1}){';
  replace(prefix,prefix+'const {useState,useEffect}=d,kiosk=e;'+hooks);
  replace('n.jsx(id,{kiosk:Ct,managedDevice:H','n.jsx(id,{kiosk:{...Ct,sshCheck:Ye[Ct.stationid],ngrokCheck:Xe[Ct.stationid]},managedDevice:H');
  const timer='[ve,Vt]=d.useState(()=>new Date().toISOString());';
  replace(timer,timer+`
    const detailProbe=!dt&&r.commands?.connectivity&&se?w.find(item=>item.stationid===se):null;
    d.useEffect(()=>{
      if(!detailProbe?.stationid||(!detailProbe.ssh&&!detailProbe.ngrok))return;
      const refresh=()=>{
        if(detailProbe.ssh&&detailProbe.provisionid)z(detailProbe.stationid,"ssh status",null,detailProbe.provisionid);
        if(detailProbe.ngrok)z(detailProbe.stationid,"ngrok status");
      };
      refresh();const timer=setInterval(refresh,60000);return ()=>clearInterval(timer);
    },[detailProbe?.stationid,detailProbe?.provisionid,detailProbe?.ssh,detailProbe?.ngrok,z]);
  `);
  replace('F.onmessage=H=>{var N,ie,ce;','F.onmessage=H=>{if(nt.current!==F)return;var N,ie,ce;');
  replace('nt.current===F&&(nt.current=null)','nt.current===F&&(tunnelChecks.clear(),Ln({}),fn({}),nt.current=null)',2);
  return s;
}
for(const name of names){
  const source=read(base+'/assets/'+name);
  const code=rename(name.startsWith('App-')?update(source):source);
  parse(code,{sourceType:'module'});
  fs.writeFileSync(out+'/assets/'+rename(name),code);
}
fs.writeFileSync(out+'/index.html',rename(html));
