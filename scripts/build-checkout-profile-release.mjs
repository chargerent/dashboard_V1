// Replace the checkout renderer in the live UI Profiles module; preserve all other deployed code.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';
import generateModule from '@babel/generator';
import * as t from '@babel/types';
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import {previewFingerprint} from './profile-parity-fingerprint.mjs';
const generate=generateModule.default || generateModule;
const [snapshot,destination]=process.argv.slice(2).map(p=>path.resolve(p));
assert(snapshot&&destination);
const tag='fr8015-card-height-20261220-r2',sha=v=>createHash('sha256').update(v).digest('hex');
const base=JSON.parse(await readFile(path.join(snapshot,'manifest.json'),'utf8'));
for(const [file,digest] of Object.entries(base.files))assert.equal(sha(await readFile(path.join(snapshot,file))),digest,file);
const names=Object.keys(base.files).filter(n=>n.endsWith('.js')).map(n=>path.basename(n));
const single=prefix=>{const matches=names.filter(n=>n.startsWith(prefix));assert.equal(matches.length,1,prefix);return matches[0];};
const page=single('UiProfilesPage-'),vendor=single('react-vendor-');
const pageCode=await readFile(path.join(snapshot,'assets',page),'utf8');
const ast=parse(pageCode,{sourceType:'module'});
const candidates=ast.program.body.filter(n=>t.isFunctionDeclaration(n)&&pageCode.slice(n.start,n.end).includes('Floating payment card'));
const renderer=`CheckoutRenderer-${tag}.js`;
const rendererImports=ast.program.body.filter(n=>t.isImportDeclaration(n)&&n.source.value.startsWith('./CheckoutRenderer-'));
assert.equal(candidates.length+rendererImports.length,1,'Re-audit the deployed checkout renderer.');
const selected=candidates[0];
const binding=selected?selected.id.name:rendererImports[0].specifiers.find(s=>t.isImportSpecifier(s)&&s.imported.name==='CheckoutPanel')?.local.name;
assert(binding);
if(selected)ast.program.body.splice(ast.program.body.indexOf(selected),1,t.importDeclaration([t.importSpecifier(t.identifier(binding),t.identifier('CheckoutPanel'))],t.stringLiteral('./'+renderer)));
else rendererImports[0].source.value='./'+renderer;
const oldHelp='Install the latest kiosk app before publishing height changes. Compact screens grow the card when text needs more room.';
const newHelp='On CK24, this sets the height of every opened page. Longer content scrolls inside the card. Install the latest kiosk app before publishing height changes.';
let helpChanges=0;
function updateHelp(node){if(!node)return;if(t.isStringLiteral(node)&&node.value===oldHelp){node.value=newHelp;helpChanges++;}for(const key of t.VISITOR_KEYS[node.type]||[]){const child=node[key];if(Array.isArray(child))child.forEach(updateHelp);else updateHelp(child);}}
updateHelp(ast);assert.equal(helpChanges+(pageCode.includes(newHelp)?1:0),1,'Re-audit the deployed height-control help text.');
const shims={
 '\0copy-react':`import {r} from '/portal/assets/${vendor}';export default r;export const {useState,useEffect,useLayoutEffect,useRef,useMemo,useId,useCallback,Fragment,createContext,useContext,forwardRef,createElement}=r;`,
 '\0copy-jsx':`import {j} from '/portal/assets/${vendor}';export const {jsx,jsxs,Fragment}=j;`,
 '\0copy-dom':`import {a} from '/portal/assets/${vendor}';export const {createPortal,flushSync}=a;`,
};
const entry='\0copy-entry';
await build({configFile:false,base:'/portal/',plugins:[react(),{name:'profile-copy-live-bindings',enforce:'pre',
 resolveId(id){if(id===entry||id in shims)return id;if(id.startsWith('/portal/assets/'))return {id,external:true};if(id==='react')return '\0copy-react';if(id==='react/jsx-runtime')return '\0copy-jsx';if(id==='react-dom')return '\0copy-dom';},
 load(id){if(id===entry)return `import '${path.resolve('src/integrated-media/media-studio.css')}';export {CheckoutPanel} from '${path.resolve('src/integrated-media/CheckoutPreview.jsx')}';`;return shims[id];},
 generateBundle(_,bundle){const css=Object.values(bundle).find(b=>b.type==='asset'&&b.fileName.endsWith('.css'));assert(css);for(const item of Object.values(bundle).filter(b=>b.type==='chunk'&&b.isEntry))item.code=`if(!document.getElementById('profile-copy-renderer-css')){const l=document.createElement('link');l.id='profile-copy-renderer-css';l.rel='stylesheet';l.href='/portal/${css.fileName}';document.head.append(l)}\n`+item.code;}
}],build:{outDir:path.join(destination,'compiled'),emptyOutDir:true,copyPublicDir:false,assetsInlineLimit:0,rollupOptions:{input:entry,preserveEntrySignatures:'strict',output:{entryFileNames:'assets/'+renderer,chunkFileNames:`assets/profile-copy-[name]-[hash].js`,assetFileNames:'assets/profile-copy-[name]-[hash][extname]'}}}});
const mapping=Object.fromEntries(names.map(n=>[n,n===page?`UiProfilesPage-${tag}.js`:`${n.slice(0,40)}-${sha(n).slice(0,10)}-${tag}.js`]));
assert.equal(new Set(Object.values(mapping)).size,names.length);
const rewrite=code=>code.replace(/[A-Za-z0-9_.-]+\.js/g,n=>mapping[n]||n);
const portal=path.join(destination,'portal');await mkdir(path.join(portal,'assets'),{recursive:true});
for(const name of names)await writeFile(path.join(portal,'assets',mapping[name]),rewrite(name===page?generate(ast,{compact:true}).code:await readFile(path.join(snapshot,'assets',name),'utf8')));
for(const file of await readdir(path.join(destination,'compiled/assets'))){const bytes=await readFile(path.join(destination,'compiled/assets',file));await writeFile(path.join(portal,'assets',file),file.endsWith('.js')?rewrite(bytes.toString()):bytes);}
await writeFile(path.join(portal,'index.html'),rewrite(await readFile(path.join(snapshot,'index.html'),'utf8')));
const files={'index.html':sha(await readFile(path.join(portal,'index.html')))};
for(const file of await readdir(path.join(portal,'assets')))files['assets/'+file]=sha(await readFile(path.join(portal,'assets',file)));
await writeFile(path.join(destination,'release-manifest.json'),JSON.stringify({tag,base,mapping,files,renderer,binding,page:mapping[page],browserSourceFingerprint:await previewFingerprint(process.cwd()),sourceChangedOnly:['CK24 checkout height policy and height-control help text'],replacedFunctionBytes:selected?selected.end-selected.start:0},null,2));
console.log(JSON.stringify({tag,files:Object.keys(files).length,renderer,binding,page:mapping[page]}));
