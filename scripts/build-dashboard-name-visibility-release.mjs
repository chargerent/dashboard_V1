// Preserve the current deployed module graph and change only dashboard name visibility.
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const [snapshotArg, targetArg] = process.argv.slice(2);
if (!snapshotArg || !targetArg) throw Error('Provide snapshot and output directories.');
const source = path.resolve(snapshotArg), target = path.resolve(targetArg);
const base = JSON.parse(await readFile(path.join(source, 'manifest.json'), 'utf8'));
const tag = 'dashboard-names-20261209-r1';
const sha = value => createHash('sha256').update(value).digest('hex');
const files = Object.keys(base.files);
const js = files.filter(name => name.endsWith('.js'));
const patches = {
  'App-': [
    ['client and admin defaults', 'stationid:!0,address:!0', 'stationid:!0,location:!0,place:!0,address:!0', 2],
    ['location heading', 'n.jsx("h2",{className:"text-2xl font-bold text-gray-800",children:e})', 's.features.location!==!1&&n.jsx("h2",{className:"text-2xl font-bold text-gray-800",children:e})'],
    ['place heading without station ID', '):n.jsx("h3",{className:"font-bold text-lg text-gray-800",children:e.info.place}),!l.features.stationid', '):l.features.place!==!1?n.jsx("h3",{className:"font-bold text-lg text-gray-800",children:e.info.place}):null,!l.features.stationid'],
    ['place row with device link', 'l.features.stationid&&n.jsxs("div",{className:"-mt-2 mb-2 flex items-center gap-1","data-kiosk-place-row"', 'l.features.stationid&&(l.features.place!==!1||ct)&&n.jsxs("div",{className:"-mt-2 mb-2 flex items-center gap-1","data-kiosk-place-row"'],
    ['place text beside station ID', 'children:[n.jsx("p",{className:"text-sm text-gray-500",children:e.info.place}),ct]', 'children:[l.features.place!==!1&&n.jsx("p",{className:"text-sm text-gray-500",children:e.info.place}),ct]'],
    ['English labels', 'assets_deployed:"Assets Deployed"', 'location:"Location",place:"Place",assets_deployed:"Assets Deployed"'],
    ['French labels', 'assets_deployed:"Actifs déployés"', 'location:"Lieu",place:"Emplacement",assets_deployed:"Actifs déployés"'],
    ['dashboard version', '"1.118"', '"1.119"'],
  ],
  'AdminPage-': [
    ['client feature switches', '"rentals","details","stationid","address","status"', '"rentals","details","stationid","location","place","address","status"'],
    ['new client defaults', 'Object.fromEntries(y.map(n=>[n,!1])),defaultlanguage:"en"', 'Object.fromEntries(y.map(n=>[n,!1])),location:!0,place:!0,defaultlanguage:"en"'],
  ],
  'AffiliateClientAdminCard-': [
    ['edit client fallback', 'Object.fromEntries(o.map(l=>[l,!1]))', 'Object.fromEntries(o.map(l=>[l,l==="location"||l==="place"]))'],
    ['view client fallback', 'Object.fromEntries((o||[]).map(s=>[s,!1]))', 'Object.fromEntries((o||[]).map(s=>[s,s==="location"||s==="place"]))'],
  ],
};
for (const prefix of Object.keys(patches)) {
  if (js.filter(name => path.basename(name).startsWith(prefix)).length !== 1) throw Error(`Expected one ${prefix} module; re-audit live build.`);
}
const mapping = Object.fromEntries(js.map(name => [path.basename(name), `${path.basename(name).slice(0,45).replace(/\.js$/, '')}-${sha(name).slice(0,12)}-${tag}.js`]));
if (new Set(Object.values(mapping)).size !== js.length) throw Error('Asset collision.');
const rewrite = code => code.replace(/[A-Za-z0-9_.-]+\.js/g, name => mapping[name] || name);
const hashes = {}, changes = [];
await mkdir(path.join(target, 'portal/assets'), {recursive: true});
for (const name of files) {
  const bytes = await readFile(path.join(source, name));
  if (sha(bytes) !== base.files[name]) throw Error(`Snapshot changed: ${name}`);
  if (!name.endsWith('.js') && name !== 'index.html') continue;
  let code = bytes.toString();
  for (const [prefix, replacements] of Object.entries(patches)) {
    if (!path.basename(name).startsWith(prefix)) continue;
    for (const [label, before, after, count = 1] of replacements) {
      if (code.split(before).length !== count + 1) throw Error(`Re-audit ${label}; anchor count changed.`);
      code = code.replaceAll(before, after);
      changes.push(label);
    }
  }
  code = rewrite(code);
  const nextName = name.endsWith('.js') ? `assets/${mapping[path.basename(name)]}` : name;
  const output = path.join(target, 'portal', nextName);
  await writeFile(output, code);
  hashes[nextName] = sha(code);
  if (name.endsWith('.js')) {
    const checked = spawnSync(process.execPath, ['--check', output], {encoding: 'utf8'});
    if (checked.status !== 0) throw Error(checked.stderr);
  }
}
await writeFile(path.join(target, 'release-manifest.json'), JSON.stringify({tag, version: '1.119', base, mapping, changes, hashes}, null, 2));
console.log(JSON.stringify({version: '1.119', modules: js.length, changes}));
