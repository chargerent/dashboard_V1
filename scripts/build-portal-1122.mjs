// Preserve the deployed commission and partner modules until their source migration is complete.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';
import {transformSync} from 'esbuild';
const [base,out]=process.argv.slice(2);
const read=p=>fs.readFileSync(p,'utf8');
const index=read(base+'/index.html');
assert.equal(createHash('sha256').update(index).digest('hex'),'f92d445953164b870fed0623e344d79146176a401f4345c62d22e35324e5fc53');
fs.mkdirSync(out+'/assets',{recursive:true});
const tag='shared-model-preview-parity-20261216.js';
const rename=s=>s.replaceAll(tag,'portal-1122-20261217.js');
const once=(s,a,b)=>{assert.equal(s.split(a).length,2,a);return s.replace(a,()=>b)};
const parseModule=s=>parse(s,{sourceType:'module'});
const panel=read('src/components/Dashboard/SshConnectivityPanel.jsx').replace(/^import .*$/gm,'').replace('export default function SshConnectivityPanel','function Panel');
const checks=read('src/utils/tunnelVerification.js').replaceAll('export function','function');
const model=read('src/utils/helpers.js').match(/const getStationModel = [\s\S]*?\n};/)[0];
const compiled=transformSync(panel,{loader:'jsx',jsxFactory:'d.createElement'}).code;
for(const file of fs.readdirSync(base+'/assets').filter(x=>x.endsWith(tag))){
 let s=read(base+'/assets/'+file);
 if(file.startsWith('App-')){
  const fn=parseModule(s).program.body.find(x=>x.id?.name==='mc');
  s=s.slice(0,fn.start)+checks+model+
   'const tunnelChecks=new Map();const mc=(()=>{const {useMemo,useRef,useState,useEffect}=d,isKioskActive=ds;'+compiled+';return Panel})();'+s.slice(fn.end);
  s=once(s,'Gd="1.121"','Gd="1.122"');
  s=once(s,'provisionid:t.provisionid,hardware:c,info:', 'provisionid:t.provisionid,hardware:c,stationModel:getStationModel(c,t.moduleIds,r),info:');
  s=once(s,'tracking-widest text-gray-300",children:','tracking-widest text-gray-300",children:e.stationModel||');
  s=once(s,'Te.send(JSON.stringify(Xt)),ce&&gt(g,mt),console.log("[WS Send]",Xt)',`Te.send(JSON.stringify(Xt)),ce&&gt(g,mt),
    (b==="ssh status"||b==="ngrok status")&&(()=>{
      const key=b+g,pending={requestId:mt,sent:Date.now()},update=b==="ssh status"?Ln:fn;
      tunnelChecks.set(key,pending);
      setTimeout(()=>{if(tunnelChecks.get(key)!==pending)return;tunnelChecks.delete(key);
        update(prev=>{const next={...prev};delete next[g];return next})},10000);
    })()`);
  for(const type of ['ssh','ngrok']){
   const prefix='p.action==="'+type+' status"){const D=String(p.kiosk||p.stationid||"").trim();';
   s=once(s,prefix,prefix+'if(!acceptTunnelCheck(tunnelChecks,p,D))return;');
  }
  s=s.replaceAll('checkedAt:Number(p.timeresponded||p.checkedAt||Date.now())','checkedAt:Date.now()');
  s=once(s,'p.action.endsWith("connect")','p.action.endsWith(" connect")');
  s=once(s,'ge=p.kiosk||p.stationid;ae==="ssh"', 'ge=p.kiosk||p.stationid;tunnelChecks.delete(ae+" status"+ge);ae==="ssh"');
 }
 if(file.startsWith('BindingPage-')){
  const a='children:[e.stationid," (",Array.isArray(e.modules)';
  assert.equal(s.split(a).length,3);
  s=s.replaceAll(a,'children:[e.stationid,e.stationModel&&" · "+e.stationModel," (",Array.isArray(e.modules)');
 }
 parseModule(rename(s));
 fs.writeFileSync(out+'/assets/'+rename(file),rename(s));
}
fs.writeFileSync(out+'/index.html',rename(index));
