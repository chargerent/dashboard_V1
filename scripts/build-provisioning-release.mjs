// Replace only ProvisionPage against the current live dashboard module graph.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'vite';
import react from '@vitejs/plugin-react';

const [snapshotArg, targetArg, tag = 'v1-provisioning-20261208-r1'] = process.argv.slice(2);
if (!snapshotArg || !targetArg || !/^[a-z0-9-]{1,60}$/.test(tag)) throw new Error('Usage: node scripts/build-provisioning-release.mjs SNAPSHOT OUTPUT [TAG]');
const snapshot = path.resolve(snapshotArg), target = path.resolve(targetArg);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = JSON.parse(await readFile(path.join(snapshot, 'manifest.json'), 'utf8'));
const names = Object.keys(manifest.assets).filter(name => name.endsWith('.js'));
const only = prefix => {
  const matches = names.filter(name => name.startsWith(prefix));
  if (matches.length !== 1) throw new Error(`Expected one ${prefix} module.`);
  return matches[0];
};
const app = only('App-'), vendor = only('react-vendor-'), page = only('ProvisionPage-'), sections = only('uiProfileSections-');
const originalIndex = await readFile(path.join(snapshot, 'index.html'), 'utf8');
if (originalIndex !== await (await fetch(manifest.source)).text()) throw new Error('Live dashboard changed; take a fresh snapshot.');
for (const name of Object.keys(manifest.assets)) {
  if (hash(await readFile(path.join(snapshot, 'assets', name))) !== manifest.assets[name]) throw new Error(`Snapshot changed: ${name}`);
}
// Verify each shared export against the import bindings of the actual live page.
const oldPage = await readFile(path.join(snapshot, 'assets', page), 'utf8');
const bindings = {D: 'DashboardPageActions', F: 'FormSelect', p: 'FormMultiSwitch', q: 'FormInput', s: 'FormToggle',
  v: 'FormSlider', y: 'FormColorPicker', C: 'ConfirmationModal', b: 'CommandStatusToast', c: 'callFunctionWithAuth',
  w: 'toGatewayOption', x: 'toStoredKioskGateway', z: 'calculateRateArray', u: 'stationBrand', S: 'STATION_BRANDS'};
for (const binding of Object.keys(bindings)) if (!new RegExp(`\\b${binding} as `).test(oldPage)) throw new Error(`Re-audit live ${bindings[binding]} export.`);
const appUrl = `/portal/assets/${app}`, vendorUrl = `/portal/assets/${vendor}`;
const shims = {
  '\0provision-react': `import {r} from '${vendorUrl}'; export default r; export const {useState,useEffect,useCallback,useMemo}=r;`,
  '\0provision-jsx': `import {j} from '${vendorUrl}'; export const {jsx,jsxs,Fragment}=j;`,
  '\0provision-fields': `export {F as FormSelect,p as FormMultiSwitch,q as FormInput,s as FormToggle,v as FormSlider,y as FormColorPicker} from '${appUrl}';`,
  '\0provision-nav': `export {D as default} from '${appUrl}';`,
  '\0provision-confirm': `export {C as default} from '${appUrl}';`,
  '\0provision-toast': `export {b as default} from '${appUrl}';`,
  '\0provision-api': `export {c as callFunctionWithAuth} from '${appUrl}';`,
  '\0provision-gateway': `export {w as toGatewayOption,x as toStoredKioskGateway} from '${appUrl}';`,
  '\0provision-pricing': `export {z as calculateRateArray} from '${appUrl}';`,
  '\0provision-brand': `export {u as stationBrand,S as STATION_BRANDS} from '${appUrl}';`,
  '\0provision-sections': `export {h as hasStationScreen} from '/portal/assets/${sections}';`,
};
const replacements = {'FormFields.jsx': 'fields', 'DashboardPageActions.jsx': 'nav', ConfirmationModal: 'confirm',
  CommandStatusToast: 'toast', callableRequest: 'api', kioskGateway: 'gateway', 'kioskPricing.js': 'pricing',
  'stationBrand.js': 'brand', 'uiProfileSections.mjs': 'sections'};
let generated;
await build({configFile: false, base: '/portal/', plugins: [react(), {
  name: 'provision-live-bindings', enforce: 'pre',
  resolveId(id) {
    if (Object.hasOwn(shims, id)) return id;
    if (id.startsWith('/portal/assets/')) return {id, external: true};
    if (id === 'react') return '\0provision-react';
    if (id === 'react/jsx-runtime') return '\0provision-jsx';
    const replacement = Object.keys(replacements).find(name => id.endsWith('/' + name));
    if (replacement) return '\0provision-' + replacements[replacement];
  },
  load(id) { return shims[id]; },
}], build: {write: false, copyPublicDir: false, rollupOptions: {
  input: path.resolve('src/pages/ProvisionPage.jsx'), preserveEntrySignatures: 'strict',
  output: {entryFileNames: `assets/ProvisionPage-${tag}.js`, inlineDynamicImports: true},
}}}).then(result => { generated = result.output; });
if (generated.length !== 1 || generated[0].type !== 'chunk') throw new Error('Expected one isolated page module.');
const mapping = Object.fromEntries(names.map(name => [name, name === page ? `ProvisionPage-${tag}.js` : `${name.slice(0,100).replace(/\.js$/, '')}-${hash(name).slice(0,12)}-${tag}.js`]));
if (new Set(Object.values(mapping)).size !== names.length) throw new Error('Asset name collision.');
const replace = code => code.replace(/[A-Za-z0-9_.-]+\.js/g, name => mapping[name] || name);
const assets = path.join(target, 'portal/assets'); await mkdir(assets, {recursive: true});
for (const name of names) {
  const code = name === page ? generated[0].code : await readFile(path.join(snapshot, 'assets', name), 'utf8');
  await writeFile(path.join(assets, mapping[name]), replace(code));
}
await writeFile(path.join(target, 'portal/index.html'), replace(originalIndex));
const hashes = Object.fromEntries(await Promise.all(Object.values(mapping).map(async name => [`assets/${name}`, hash(await readFile(path.join(assets, name)))])));
hashes['index.html'] = hash(await readFile(path.join(target, 'portal/index.html')));
await writeFile(path.join(target, 'release-manifest.json'), JSON.stringify({tag, originalIndexHash: hash(originalIndex), base: manifest, mapping, hashes}, null, 2));
console.log(`Prepared ${names.length} modules; only ProvisionPage behavior changed. Shared modules are preserved apart from asset URLs.`);
