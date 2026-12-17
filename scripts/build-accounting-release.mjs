// Build only Accounting against the current live dashboard's shared modules.
// Input is a read-only snapshot: index.html, manifest.json and reachable JS assets.
import {readFile, writeFile, mkdir, readdir} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import {enableAccountingDeepLink, preserveAccountingLogin, restrictAccountingModule} from './accounting-access-release.mjs';

const snapshot = path.resolve(process.argv[2] || '');
const destination = path.resolve(process.argv[3] || '');
const releaseTag = process.argv[4] || 'accounting-20261126-r2';
if (!process.argv[2] || !process.argv[3]) throw new Error('Usage: node scripts/build-accounting-release.mjs SNAPSHOT_DIRECTORY OUTPUT_DIRECTORY [RELEASE_TAG]');
if (!/^[a-z0-9-]{1,60}$/.test(releaseTag)) throw new Error('Invalid release tag.');
const manifest = JSON.parse(await readFile(path.join(snapshot, 'manifest.json'), 'utf8'));
const names = Object.keys(manifest.assets);
const accountingName = names.find((name) => name.startsWith('AccountingPage-'));
if (!accountingName) throw new Error('The live graph does not contain AccountingPage.');
const vendors = names.filter((name) => name.startsWith('react-vendor-'));
const apps = names.filter((name) => name.startsWith('App-'));
if (vendors.length !== 1 || apps.length !== 1) throw new Error('Expected one live React vendor and App module.');
const vendor = vendors[0], app = apps[0];
const appCode = await readFile(path.join(snapshot, 'assets', app), 'utf8');
const appExports = appCode.match(/export\{([^}]+)\};?\s*$/)?.[1] || '';
if (!/\bas c\b/.test(appExports) || !/\bas D\b/.test(appExports)) throw new Error('Live App export bindings changed; re-audit before building.');
const pageModules = await Promise.all(names.filter((name) => name === accountingName || name.startsWith('accounting-')).map((name) => readFile(path.join(snapshot, 'assets', name), 'utf8')));
if (!pageModules.some((source) => source.includes(app) && /accounting_(getOverview|httpWorkspace)/.test(source))) throw new Error('Accounting does not use the expected live App module.');
for (const name of names) {
  const bytes = await readFile(path.join(snapshot, 'assets', name));
  if (createHash('sha256').update(bytes).digest('hex') !== manifest.assets[name]) throw new Error(`Snapshot hash mismatch: ${name}`);
}
await mkdir(destination, {recursive: true});
const output = path.join(destination, 'new-accounting');
const cssId = '\0accounting-utilities.css';
const entryId = '\0accounting-entry';
const shims = {
  '\0accounting-react': `import {r} from '/portal/assets/${vendor}'; export default r; export const {useState,useEffect,useCallback,useMemo,useRef,useContext,createContext,forwardRef,createElement}=r;`,
  '\0accounting-jsx': `import {j} from '/portal/assets/${vendor}'; export const {jsx,jsxs,Fragment}=j;`,
  '\0accounting-api': `export {c as callFunctionWithAuth} from '/portal/assets/${app}';`,
  '\0accounting-navigation': `export {D as default} from '/portal/assets/${app}';`,
};
await build({
  configFile: false, base: '/portal/',
  plugins: [react(), {name: 'accounting-live-bindings', enforce: 'pre',
    resolveId(source) {
      if (source === entryId || source === cssId || Object.hasOwn(shims, source)) return source;
      if (source.startsWith('/portal/assets/')) return {id: source, external: true};
      if (source === 'react') return '\0accounting-react';
      if (source === 'react/jsx-runtime') return '\0accounting-jsx';
      if (source.endsWith('/utils/callableRequest.js')) return '\0accounting-api';
      if (source.endsWith('/UI/DashboardPageActions.jsx')) return '\0accounting-navigation';
    },
    load(source) {
      if (source === entryId) return `import '${cssId}'; export {default} from '${path.resolve('src/pages/AccountingPage.jsx')}';`;
      if (source === cssId) return '@tailwind components; @tailwind utilities;';
      return shims[source];
    },
    generateBundle(_options, bundle) {
      const css = Object.values(bundle).filter((asset) => asset.type === 'asset' && asset.fileName.endsWith('.css'));
      const entry = Object.values(bundle).find((asset) => asset.type === 'chunk' && asset.isEntry);
      if (css.length !== 1 || !entry) throw new Error('Expected a single accounting stylesheet and entry.');
      entry.code = `if(!document.getElementById('accounting-workspace-css')){const l=document.createElement('link');l.id='accounting-workspace-css';l.rel='stylesheet';l.href='/portal/${css[0].fileName}';document.head.append(l)}\n` + entry.code;
    },
  }],
  css: {postcss: {plugins: [tailwindcss({content: ['./src/pages/AccountingPage.jsx', './src/pages/AccountingWorkspace.jsx', './src/components/Accounting*.jsx'], corePlugins: {preflight: false}, theme: {extend: {}}}), autoprefixer()]}},
  build: {outDir: output, emptyOutDir: true, copyPublicDir: false, rollupOptions: {input: entryId, preserveEntrySignatures: 'strict', output: {entryFileNames: `assets/AccountingPage-${releaseTag}.js`, chunkFileNames: 'assets/accounting-[name]-[hash].js', assetFileNames: 'assets/accounting-[name]-[hash][extname]'}}},
});

// Rename the existing module graph so browsers receive a fresh, internally
// consistent graph. All existing code remains identical apart from asset URLs.
const assignedNames = new Set();
const mapping = Object.fromEntries(names.map((name) => {
  const base = path.parse(name).name.replace(/-acct\d{8}r\d+/g, '').replace(/-accounting-\d{8}-r\d+/g, '');
  let destinationName = name === accountingName ? `AccountingPage-${releaseTag}.js` : `${base}-${releaseTag}.js`;
  let attempt = 0;
  while (assignedNames.has(destinationName)) destinationName = `${base}-${createHash('sha256').update(`${name}:${attempt++}`).digest('hex').slice(0, 12)}-${releaseTag}.js`;
  assignedNames.add(destinationName);
  return [name, destinationName];
}));
if (new Set(Object.values(mapping)).size !== names.length) throw new Error('Asset rename collision.');
const generatedNames = await readdir(path.join(output, 'assets'));
const generatedCode = (await Promise.all(generatedNames.filter((name) => name.endsWith('.js')).map((name) => readFile(path.join(output, 'assets', name), 'utf8')))).join('\n');
for (const required of ['accounting_httpWorkspace', 'getWorkspace', 'recordPayment', 'createBankAccount', 'createProduct', 'updateProduct']) {
  if (!generatedCode.includes(required)) throw new Error(`Missing accounting code: ${required}`);
}
for (const forbidden of ['__accountingPreview', 'react.production.min.js', 'firebaseapp.com']) {
  if (generatedCode.includes(forbidden)) throw new Error(`Unexpected bundled runtime or preview API: ${forbidden}`);
}
const replace = (value) => value.replace(/[A-Za-z0-9_.-]+\.js/g, (name) => mapping[name] || name);
const assets = path.join(destination, 'portal', 'assets');
await mkdir(assets, {recursive: true});
for (const name of names) {
  if (name === accountingName) continue;
  const source = await readFile(path.join(snapshot, 'assets', name), 'utf8');
  await writeFile(path.join(assets, mapping[name]), replace(preserveAccountingLogin(name, enableAccountingDeepLink(name, restrictAccountingModule(name, source)))));
}
for (const name of generatedNames) {
  const bytes = await readFile(path.join(output, 'assets', name));
  await writeFile(path.join(assets, name), name.endsWith('.js') ? replace(bytes.toString()) : bytes);
}
const originalIndex = await readFile(path.join(snapshot, 'index.html'), 'utf8');
await writeFile(path.join(destination, 'portal', 'index.html'), replace(originalIndex));
const hashes = {};
for (const name of await readdir(assets)) hashes[`assets/${name}`] = createHash('sha256').update(await readFile(path.join(assets, name))).digest('hex');
hashes['index.html'] = createHash('sha256').update(await readFile(path.join(destination, 'portal', 'index.html'))).digest('hex');
await writeFile(path.join(destination, 'release-manifest.json'), JSON.stringify({releaseTag, base: manifest, mapping, hashes}, null, 2));
console.log(`Prepared ${Object.keys(hashes).length} files without rebuilding unrelated dashboard features.`);
