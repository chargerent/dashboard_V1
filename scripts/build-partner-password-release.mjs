// Scoped extension of the verified onboarding release: one login anchor and
// a standalone password page. All other live modules retain their source.
import {readFile, writeFile, readdir, rm} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';
import traverse from '@babel/traverse';
import {build} from 'vite';
const target = path.resolve(process.argv[2] || '');
if (!process.argv[2]) throw new Error('Provide the prepared onboarding release directory.');
const manifest = JSON.parse(await readFile(path.join(target, 'release-manifest.json'), 'utf8'));
const assets = path.join(target, 'portal/assets');
const appName = (await readdir(assets)).find(name => name.startsWith('App-'));
const appFile = path.join(assets, appName);
let source = await readFile(appFile, 'utf8');
let location;
traverse.default(parse(source, {sourceType: 'module'}), {CallExpression(p) {
  if (p.node.callee.property?.name !== 'jsx') return;
  const props = p.node.arguments[1];
  if (props?.type !== 'ObjectExpression' || !props.properties.some(v => v.key?.name === 'type' && v.value?.value === 'submit') || !source.slice(p.node.start, p.node.end).includes('"sign_in"')) return;
  if (location) throw new Error('Ambiguous live login form.');
  const array = p.findParent(v => v.node.type === 'ArrayExpression');
  if (!array || !source.slice(array.node.start, array.node.end).includes('"password"')) throw new Error('Expected the live login form.');
  location = {end: array.node.end - 1, jsx: source.slice(p.node.callee.start, p.node.callee.end)};
}});
if (!location) throw new Error('Live login submit control not found.');
const anchor = `${location.jsx}("a",{href:"/portal/partner-password.html",className:"block text-center text-sm font-medium text-blue-700 hover:underline",children:"Forgot password or need a new setup link?"})`;
source = source.slice(0, location.end) + ',' + anchor + source.slice(location.end);
parse(source, {sourceType: 'module'});
await writeFile(appFile, source);
await build({configFile: false, base: '/portal/', publicDir: false,
  build: {outDir: path.join(target, 'password-build'), emptyOutDir: true, rollupOptions: {input: path.resolve('partner-password.html'), output: {entryFileNames: 'assets/partner-password-[hash].js'}}}});
const page = path.join(target, 'password-build');
for (const name of await readdir(assets)) if (/^partner-password-.*\.js$/.test(name)) await rm(path.join(assets, name));
await writeFile(path.join(target, 'portal/partner-password.html'), await readFile(path.join(page, 'partner-password.html')));
for (const name of await readdir(path.join(page, 'assets'))) await writeFile(path.join(assets, name), await readFile(path.join(page, 'assets', name)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
manifest.hashes = Object.fromEntries(await Promise.all((await readdir(assets)).map(async name => ['assets/' + name, sha(await readFile(path.join(assets, name)))])));
for (const name of ['index.html', 'partner-password.html']) manifest.hashes[name] = sha(await readFile(path.join(target, 'portal', name)));
await writeFile(path.join(target, 'release-manifest.json'), JSON.stringify(manifest, null, 2));
console.log('Prepared password recovery page and one scoped live login link.');
