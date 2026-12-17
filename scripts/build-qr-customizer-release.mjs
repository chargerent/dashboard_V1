import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
const snapshot=path.resolve(process.argv[2]||''),target=path.resolve(process.argv[3]||''),tag=process.argv[4]||'us-qr-checkout-r1';
if(!process.argv[2]||!process.argv[3]||!/^[a-z0-9-]{1,60}$/.test(tag))throw Error('Usage: node scripts/build-qr-customizer-release.mjs SNAPSHOT OUTPUT TAG');
async function fetchStable(url){for(let attempt=0;attempt<5;attempt++){try{const response=await fetch(url,{signal:AbortSignal.timeout(30000)});const bytes=Buffer.from(await response.arrayBuffer());if(!response.ok)throw Error('HTTP '+response.status);return {ok:true,text:async()=>bytes.toString(),arrayBuffer:async()=>bytes};}catch(error){if(attempt===4)throw error;await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));}}}
const hash=value=>createHash('sha256').update(value).digest('hex');
const originalIndex=await readFile(path.join(snapshot,'index.html'),'utf8');
if(originalIndex!==await(await fetchStable('https://chargerentstations.com/portal/')).text())throw Error('The live portal changed; take a fresh snapshot.');
const names=(await readdir(path.join(snapshot,'assets'))).filter(n=>n.endsWith('.js'));
const app=names.find(n=>n.startsWith('App-')),vendor=names.find(n=>n.startsWith('react-vendor-'));
const appCode=await readFile(path.join(snapshot,'assets',app),'utf8');
if(!appCode.includes(' as c,')||!appCode.includes(' as b0,'))throw Error('Re-audit the published authenticated request export.');
const snapshotHashes={};
for(let i=0;i<names.length;i+=3)await Promise.all(names.slice(i,i+3).map(async name=>{
 const bytes=await readFile(path.join(snapshot,'assets',name));const response=await fetchStable('https://chargerentstations.com/portal/assets/'+name);
 if(!response.ok||hash(Buffer.from(await response.arrayBuffer()))!==hash(bytes))throw Error('Published module changed: '+name);snapshotHashes[name]=hash(bytes);
}));
const shims={
 '\0qr-react':`import {r} from '/portal/assets/${vendor}'; export default r; export const {useState,useEffect,useRef,useId}=r;`,
 '\0qr-jsx':`import {j} from '/portal/assets/${vendor}'; export const {jsx,jsxs,Fragment}=j;`,
 '\0qr-dom':`import {a} from '/portal/assets/${vendor}'; export const {createPortal}=a;`,
 '\0qr-api':`export {c as callFunctionWithAuth} from '/portal/assets/${app}';`,
};
const output=await build({configFile:false,base:'/portal/',plugins:[react(),{
 name:'qr-published-bindings',enforce:'pre',resolveId(id){
  if(id in shims||id==='\0qr-entry'||id==='\0qr-css.css')return id;
  if(id.startsWith('/portal/assets/'))return {id,external:true};
  if(id==='react')return '\0qr-react';if(id==='react/jsx-runtime')return '\0qr-jsx';if(id==='react-dom')return '\0qr-dom';
  if(id.endsWith('/utils/callableRequest.js'))return '\0qr-api';
 },load(id){if(id==='\0qr-entry')return `import '\0qr-css.css';export {default} from '${path.resolve('src/components/profiles/QrCheckoutLiveBridge.jsx')}';`;if(id==='\0qr-css.css')return '@tailwind components;@tailwind utilities;';return shims[id];},
 generateBundle(_options,bundle){const css=Object.values(bundle).find(item=>item.type==='asset'&&item.fileName.endsWith('.css'));if(!css)throw Error('QR editor styles missing.');for(const entry of Object.values(bundle).filter(item=>item.type==='chunk'&&item.isEntry))entry.code=`if(!document.getElementById('us-qr-customizer-css')){const l=document.createElement('link');l.id='us-qr-customizer-css';l.rel='stylesheet';l.href='/portal/${css.fileName}';document.head.append(l)}\n`+entry.code;},
}],css:{postcss:{plugins:[tailwindcss({content:['./src/components/profiles/QrCheckoutCustomizer.jsx','./src/components/profiles/QrCheckoutLiveBridge.jsx'],corePlugins:{preflight:false}}),autoprefixer()]}},
 build:{write:false,copyPublicDir:false,rollupOptions:{input:'\0qr-entry',preserveEntrySignatures:'strict',output:{entryFileNames:`assets/qr-customizer-${tag}.js`,chunkFileNames:'assets/qr-[name]-[hash].js',assetFileNames:'assets/qr-[name]-[hash][extname]'}}}});
const generated=output.output;
const ast=parse(appCode,{sourceType:'module'}),changes=[],audit=[];
function walk(node,parents=[]){if(!node||typeof node!=='object')return;
 if(node.type==='FunctionDeclaration'&&node.params[0]?.type==='ObjectPattern'){
  const props=Object.fromEntries(node.params[0].properties.filter(p=>p.type==='ObjectProperty').map(p=>[p.key.name,p.value.type==='AssignmentPattern'?appCode.slice(p.value.left.start,p.value.left.end):appCode.slice(p.value.start,p.value.end)]));
  if(['kiosk','onSave','clientInfo','sharedClientId'].every(k=>props[k])){
   function visit(inner,chain=[]){if(!inner||typeof inner!=='object')return;
    if(inner.type==='CallExpression'&&inner.arguments[1]?.type==='ObjectExpression'){
     const object=inner.arguments[1],keys=object.properties.map(p=>p.key?.name);
     if(['pricing','hardware','paymentTerminal','onChange'].every(k=>keys.includes(k))){
      const original=appCode.slice(inner.arguments[0].start,inner.arguments[0].end),body=appCode.slice(object.start+1,object.end-1);
      changes.push({start:inner.arguments[0].start,end:inner.arguments[0].end,text:'CodexQrCheckoutBridge'});
      changes.push({start:object.start,end:object.end,text:`{${body},Original:${original},qrUser:${props.clientInfo},qrScope:${props.sharedClientId}?'client':'station',qrTarget:${props.sharedClientId}||${props.kiosk}.stationid}`});
      const conditional=[...chain].reverse().find(n=>n.type==='LogicalExpression'&&n.operator==='&&'&&n.right.start<=inner.start&&n.right.end>=inner.end&&appCode.slice(n.left.start,n.left.end).includes('checkoutExecution'));
      if(!conditional)throw Error('Published checkout visibility condition changed.');
      changes.push({start:conditional.left.start,end:conditional.left.end,text:`(${appCode.slice(conditional.left.start,conditional.left.end)}||/^US8\\d{3}$/.test(${props.kiosk}.stationid||''))`});
      audit.push({component:node.id.name,originalCardsComponent:original,stationVariable:props.kiosk,profileVariable:props.clientInfo,scopeVariable:props.sharedClientId});
     }
    }
    for(const [key,value]of Object.entries(inner))if(key!=='loc'&&value&&typeof value==='object'){if(Array.isArray(value))value.forEach(v=>visit(v,[...chain,inner]));else visit(value,[...chain,inner]);}
   }visit(node.body);return;
  }
 }
 for(const [key,value]of Object.entries(node))if(key!=='loc'&&value&&typeof value==='object'){if(Array.isArray(value))value.forEach(v=>walk(v,[...parents,node]));else walk(value,[...parents,node]);}
}
walk(ast.program);
if(audit.length!==1||changes.length!==3)throw Error('Expected exactly one published station/client checkout integration point.');
let patched=appCode;for(const edit of changes.sort((a,b)=>b.start-a.start))patched=patched.slice(0,edit.start)+edit.text+patched.slice(edit.end);
const oldQrDescription='The selection is saved with pricing. QR checkout needs the station’s mobile checkout flow; current direct-control apps do not yet offer it.';
if(patched.split(oldQrDescription).length!==2)throw Error('Published QR description changed.');
patched=patched.replace(oldQrDescription,'Guests scan the station QR code to open its mobile checkout. Chargerent can customize the guest landing page below.');
patched=`import CodexQrCheckoutBridge from './qr-customizer-${tag}.js';\n`+patched;
parse(patched,{sourceType:'module'});
const mapping=Object.fromEntries(names.map(name=>[name,`${name.replace(/\.js$/,'').slice(0,100)}-${hash(name).slice(0,12)}-${tag}.js`]));
if(new Set(Object.values(mapping)).size!==names.length)throw Error('Release file collision.');
const replace=code=>code.replace(/[A-Za-z0-9_.-]+\.js/g,name=>mapping[name]||name);
const assets=path.join(target,'portal/assets');await mkdir(assets,{recursive:true});
for(const name of names)await writeFile(path.join(assets,mapping[name]),replace(name===app?patched:await readFile(path.join(snapshot,'assets',name),'utf8')));
for(const item of generated)await writeFile(path.join(target,'portal',item.fileName),item.type==='chunk'?replace(item.code):item.source);
await writeFile(path.join(target,'portal/index.html'),replace(originalIndex));
const hashes=Object.fromEntries(await Promise.all((await readdir(assets)).map(async name=>['assets/'+name,hash(await readFile(path.join(assets,name)))])));
hashes['index.html']=hash(await readFile(path.join(target,'portal/index.html')));
await writeFile(path.join(target,'release-manifest.json'),JSON.stringify({tag,originalIndexHash:hash(originalIndex),snapshotHashes,mapping,hashes,integration:audit,onlyCheckoutIntegrationChanged:true},null,2));
console.log(JSON.stringify({tag,preservedModules:names.length,integration:audit}));
