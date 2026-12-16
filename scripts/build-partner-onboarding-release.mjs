// Build only the two onboarding pages against the verified live dashboard graph.
import {readFile, writeFile, mkdir, readdir, rm} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'vite';
import {patchCommissionApp,patchCommissionReporting} from './patch-commission-portal.mjs';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
const source = path.resolve(process.argv[2] || '');
const target = path.resolve(process.argv[3] || '');
if (!process.argv[2] || !process.argv[3]) throw new Error('Usage: node scripts/build-partner-onboarding-release.mjs CURRENT_PORTAL OUTPUT');
const tag = process.argv[4] || 'us-onboarding-20261207-r2';
if (!/^[a-z0-9-]{1,60}$/.test(tag)) throw new Error('Invalid release tag.');
const hash = (data) => createHash('sha256').update(data).digest('hex');
async function fetchBytes(url){for(let n=0;n<4;n++){try{const r=await fetch(url,{signal:AbortSignal.timeout(30000)});if(!r.ok)throw new Error('HTTP '+r.status);return Buffer.from(await r.arrayBuffer());}catch(e){if(n===3)throw e;}}}
const liveIndex = (await fetchBytes('https://chargerentstations.com/portal/')).toString();
if (liveIndex !== await readFile(path.join(source, 'index.html'), 'utf8')) throw new Error('The live dashboard changed; take a new snapshot.');
const names = (await readdir(path.join(source, 'assets'))).filter((n) => n.endsWith('.js'));
const app = names.find((n) => n.startsWith('App-'));
const vendor = names.find((n) => n.startsWith('react-vendor-'));
const pages = ['RegionalPartnerOnboardingPage', 'RegionalPartnerOnboardingAdminPage'];
const appCode = await readFile(path.join(source, 'assets', app), 'utf8');
if (!appCode.includes(' as b0,') || !appCode.includes(' as c,') || !appCode.includes(' as D,')) throw new Error('Re-audit the live API export bindings.');
const snapshotHashes = {};
for (let offset = 0; offset < names.length; offset += 8) await Promise.all(names.slice(offset, offset + 8).map(async (name) => {
  const local = await readFile(path.join(source, 'assets', name));
  const response = await fetchBytes(`https://chargerentstations.com/portal/assets/${name}`);
  if (hash(response) !== hash(local)) throw new Error(`Live asset differs: ${name}`);
  snapshotHashes[name] = hash(local);
}));
const shims = {
  '\0partner-react': `import {r} from '/portal/assets/${vendor}'; export default r; export const {useState,useEffect,useCallback,useMemo,useRef,forwardRef,createElement}=r;`,
  '\0partner-jsx': `import {j} from '/portal/assets/${vendor}'; export const {jsx,jsxs,Fragment}=j;`,
  '\0partner-api': `export {c as callFunctionWithAuth,b0 as callFunctionPublic} from '/portal/assets/${app}';`,
  '\0partner-nav': `export {D as default} from '/portal/assets/${app}';`,
};
await build({configFile: false, base: '/portal/', plugins: [react(), {
  name: 'partner-live-bindings', enforce: 'pre',
  resolveId(id) {
    if (Object.hasOwn(shims, id) || id === '\0partner-utilities.css' || id.startsWith('\0partner-entry-')) return id;
    if (id.startsWith('/portal/assets/')) return {id, external: true};
    if (id === 'react') return '\0partner-react';
    if (id === 'react/jsx-runtime') return '\0partner-jsx';
    if (id.endsWith('/utils/callableRequest.js')) return '\0partner-api';
    if (id.endsWith('/UI/DashboardPageActions.jsx')) return '\0partner-nav';
  },
  load(id) {
    if (id.startsWith('\0partner-entry-')) return `import '\0partner-utilities.css'; export {default} from '${path.resolve('src/pages', id.slice('\0partner-entry-'.length) + '.jsx')}';`;
    if (id === '\0partner-utilities.css') return '@tailwind components; @tailwind utilities;';
    return shims[id];
  },
  generateBundle(_options, bundle) {
    const css = Object.values(bundle).find((item) => item.type === 'asset' && item.fileName.endsWith('.css'));
    if (!css) throw new Error('Expected onboarding CSS.');
    for (const entry of Object.values(bundle).filter((item) => item.type === 'chunk' && item.isEntry)) entry.code = `if(!document.getElementById('us-partner-onboarding-css')){const l=document.createElement('link');l.id='us-partner-onboarding-css';l.rel='stylesheet';l.href='/portal/${css.fileName}';document.head.append(l)}\n` + entry.code;
  },
}], css: {postcss: {plugins: [tailwindcss({content: ['./src/pages/RegionalPartnerOnboarding*.jsx', './src/pages/UsPartner*.jsx'], corePlugins: {preflight: false}}), autoprefixer()]}},
build: {outDir: path.join(target, 'new-pages'), emptyOutDir: true, copyPublicDir: false,
  rollupOptions: {input: Object.fromEntries(pages.map((p) => [p, '\0partner-entry-' + p])), preserveEntrySignatures: 'strict',
    output: {entryFileNames: `assets/[name]-${tag}.js`, chunkFileNames: 'assets/partner-[name]-[hash].js', assetFileNames: 'assets/partner-[name]-[hash][extname]'}}},
});
const mapping = Object.fromEntries(names.map((name) => {
  const page = pages.find((p) => name.startsWith(p + '-'));
  const stem = path.parse(name).name.replace(/-us-onboarding-\d{8}-r\d+/g, '');
  return [name, page ? `${page}-${tag}.js` : `${stem}-${tag}.js`];
}));
if (new Set(Object.values(mapping)).size !== names.length) throw new Error('Release asset name collision.');
const replace = (text) => text.replace(/[A-Za-z0-9_.-]+\.js/g, (name) => mapping[name] || name);
const helper = `partner-commission-${tag}.js`;
const assets = path.join(target, 'portal/assets');
await rm(assets, {recursive:true,force:true});
await mkdir(assets, {recursive: true});
for (const name of names) if (!pages.some((p) => name.startsWith(p + '-'))) {
  let code=await readFile(path.join(source,'assets',name),'utf8');
  if(name===app)code=patchCommissionApp(code,helper);
  if(name.startsWith('ReportingPage-'))code=patchCommissionReporting(code,helper);
  await writeFile(path.join(assets,mapping[name]),replace(code));
}
await writeFile(path.join(assets,helper),replace((await readFile('scripts/commission-portal-runtime.mjs','utf8')).replace('__REACT_VENDOR__','./'+vendor).replace('__APP__','./'+app)));
for (const name of await readdir(path.join(target, 'new-pages/assets'))) {
  const bytes = await readFile(path.join(target, 'new-pages/assets', name));
  await writeFile(path.join(assets, name), name.endsWith('.js') ? replace(bytes.toString()) : bytes);
}
await writeFile(path.join(target, 'portal/index.html'), replace(liveIndex));
const hashes = Object.fromEntries(await Promise.all((await readdir(assets)).map(async (name) => [`assets/${name}`, hash(await readFile(path.join(assets, name)))])));
hashes['index.html'] = hash(await readFile(path.join(target, 'portal/index.html')));
await writeFile(path.join(target, 'release-manifest.json'), JSON.stringify({tag, originalIndexHash: hash(liveIndex), snapshotHashes, mapping, hashes}, null, 2));
console.log(`Verified ${names.length} live modules; prepared scoped commission and onboarding changes with a consistent module graph.`);
