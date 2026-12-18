// Replace only UI Profiles; preserve every other module from the live dashboard.
import {readFile,writeFile,mkdir,readdir,rm} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {previewFingerprint} from './profile-parity-fingerprint.mjs';
const [snapshot,destination]=process.argv.slice(2).map(x=>path.resolve(x));
const tag='preview-parity-20261216-r1';
const evidence=path.dirname(destination);
const checked=spawnSync(process.execPath,['scripts/compare-profile-parity.mjs',evidence],{encoding:'utf8'});
assert.equal(checked.status,0,checked.stdout+checked.stderr);
const comparison=JSON.parse(await readFile(path.join(evidence,'comparison.json'),'utf8'));
const signed=JSON.parse(await readFile(path.join(evidence,'build-info.json'),'utf8'));
assert.equal(comparison.browserSourceFingerprint,await previewFingerprint(process.cwd()),'Preview source changed after local comparison.');
assert.equal(comparison.nativeSourceFingerprint,signed.rendererSourceFingerprint,'The signed app differs from the tested app.');
assert.equal(comparison.renderingContract,signed.renderingContract);
assert.equal(comparison.cards,69);assert(comparison.fields>=278);
if(process.argv.includes('--check')){console.log('Dashboard release gate passed: exact FR8015 fixture, all 69 cards, matching signed app and tested preview source.');process.exit(0);}

const base=JSON.parse(await readFile(path.join(snapshot,'manifest.json'),'utf8'));
const sha=x=>createHash('sha256').update(x).digest('hex');
const names=Object.keys(base.files).filter(x=>x.endsWith('.js')).map(x=>path.basename(x));
const single=prefix=>{const found=names.filter(x=>x.startsWith(prefix));assert.equal(found.length,1,prefix);return found[0];};
const oldPage=single('UiProfilesPage-'),app=single('App-'),vendor=single('react-vendor-');
for(const [name,hash] of Object.entries(base.files))assert.equal(sha(await readFile(path.join(snapshot,name))),hash,name);
const appCode=await readFile(path.join(snapshot,'assets',app),'utf8');
assert(appCode.includes('window.__FIREBASE__={app:'));assert(appCode.includes('"1.119"'));
const vendorCode=await readFile(path.join(snapshot,'assets',vendor),'utf8');assert(vendorCode.includes('vu as a'));assert(vendorCode.includes('u as r'));assert(vendorCode.includes('_n as j'));
const shims={
 '\0parity-react':`import {r} from '/portal/assets/${vendor}'; export default r; export const {useState,useEffect,useLayoutEffect,useCallback,useMemo,useRef,useContext,createContext,forwardRef,createElement,useId,Fragment,Suspense,lazy,memo,useReducer,useImperativeHandle,useSyncExternalStore,startTransition,useTransition}=r;`,
 '\0parity-jsx':`import {j} from '/portal/assets/${vendor}';export const {jsx,jsxs,Fragment}=j;`,
 '\0parity-dom':`import {a} from '/portal/assets/${vendor}';export const {createPortal,flushSync}=a;`,
 '\0parity-firebase':`import '/portal/assets/${app}';export const {app,auth,db,functions,FUNCTIONS_REGION}=window.__FIREBASE__;`,
};
const entry='\0preview-parity-entry',css='\0preview-parity.css';
await build({configFile:false,base:'/portal/',plugins:[react(),{name:'preview-parity-live-bindings',enforce:'pre',
 resolveId(source,importer){
  if(source===entry||source===css||source in shims)return source;
  if(source.startsWith('/portal/assets/'))return {id:source,external:true};
  if(source==='react')return '\0parity-react';
  if(source==='react/jsx-runtime')return '\0parity-jsx';
  if(source==='react-dom')return '\0parity-dom';
  if(/(?:^|\/)firebase-config(?:\.js)?$/.test(source))return '\0parity-firebase';
 },
 load(id){if(id===entry)return `import '${css}';export {default} from '${path.resolve('src/pages/UiProfilesPage.jsx')}';`;if(id===css)return '@tailwind components;@tailwind utilities;';return shims[id];},
 generateBundle(_options,bundle){
  const sheets=Object.values(bundle).filter(x=>x.type==='asset'&&x.fileName.endsWith('.css'));
  const output=Object.values(bundle).find(x=>x.type==='chunk'&&x.isEntry);assert(output);assert.equal(sheets.length,1);
  output.code=`if(!document.getElementById('preview-parity-css')){const l=document.createElement('link');l.id='preview-parity-css';l.rel='stylesheet';l.href='/portal/${sheets[0].fileName}';document.head.append(l)}\n`+output.code;
 }
}],css:{postcss:{plugins:[tailwindcss({content:['./src/**/*.{js,jsx}'],corePlugins:{preflight:false}}),autoprefixer()]}},build:{outDir:path.join(destination,'compiled'),emptyOutDir:true,copyPublicDir:false,assetsInlineLimit:0,rollupOptions:{input:entry,preserveEntrySignatures:'strict',output:{entryFileNames:`assets/UiProfilesPage-${tag}.js`,chunkFileNames:`assets/parity-[name]-[hash].js`,assetFileNames:`assets/parity-[name]-[hash][extname]`}}}});
const mapping=Object.fromEntries(names.map(name=>[name,name===oldPage?`UiProfilesPage-${tag}.js`:`${name.slice(0,40).replace(/\.js$/,'')}-${sha(name).slice(0,12)}-${tag}.js`]));
assert.equal(new Set(Object.values(mapping)).size,names.length);
const rewrite=code=>code.replace(/[A-Za-z0-9_.-]+\.js/g,name=>mapping[name]||name);
const target=path.join(destination,'portal');assert.notEqual(destination,path.parse(destination).root);await rm(target,{recursive:true,force:true});await mkdir(path.join(target,'assets'),{recursive:true});
for(const name of names){
 if(name===oldPage)continue;
 let code=await readFile(path.join(snapshot,'assets',name),'utf8');
 if(name===app){assert.equal(code.split('"1.119"').length,2);code=code.replace('"1.119"','"1.120"');}
 await writeFile(path.join(target,'assets',mapping[name]),rewrite(code));
}
for(const name of await readdir(path.join(destination,'compiled/assets'))){const bytes=await readFile(path.join(destination,'compiled/assets',name));await writeFile(path.join(target,'assets',name),name.endsWith('.js')?rewrite(bytes.toString()):bytes);}
const nextIndex=rewrite(await readFile(path.join(snapshot,'index.html'),'utf8'));await writeFile(path.join(target,'index.html'),nextIndex);
const files={};for(const name of await readdir(path.join(target,'assets')))files['assets/'+name]=sha(await readFile(path.join(target,'assets',name)));files['index.html']=sha(nextIndex);
await writeFile(path.join(destination,'portal-manifest.json'),JSON.stringify({version:'1.120',browserSourceFingerprint:await previewFingerprint(process.cwd()),tag,page:mapping[oldPage],expectedIndex:base.files['index.html'],oldPage,oldPageHash:base.files['assets/'+oldPage],files,liveDependencies:Object.keys(base.files).filter(n=>!n.endsWith('.js')&&n!=='index.html').map(n=>n.replace('assets/','')),mapping},null,2));
console.log(JSON.stringify({files:Object.keys(files).length,page:mapping[oldPage],version:'1.120'}));
