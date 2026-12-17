// Add phone actions to the current deployed MDM page without rebuilding unrelated pages.
import assert from 'node:assert/strict';
import {readFile, writeFile, readdir, mkdir} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parse} from '@babel/parser';
import traverseModule from '@babel/traverse';
import generateModule from '@babel/generator';
import * as t from '@babel/types';
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

const traverse = traverseModule.default || traverseModule;
const generate = generateModule.default || generateModule;
const [snapshot, destination] = process.argv.slice(2).map(x => path.resolve(x));
assert(snapshot && destination, 'Provide a live snapshot and output directory.');
const tag = 'mdm-phone-actions-20261217-r1';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const base = JSON.parse(await readFile(path.join(snapshot, 'manifest.json'), 'utf8'));
for (const [name, digest] of Object.entries(base.files)) assert.equal(sha(await readFile(path.join(snapshot, name))), digest, name);
const names = Object.keys(base.files).filter(x => x.endsWith('.js')).map(x => path.basename(x));
const onlyReference = (code, prefix) => {
  const matches = [...new Set(code.match(new RegExp(`${prefix}[A-Za-z0-9_.-]+\\.js`, 'g')))];
  assert.equal(matches.length, 1, prefix); return matches[0];
};
const html = await readFile(path.join(snapshot, 'index.html'), 'utf8');
const main = onlyReference(html, 'main-');
const mainCode = await readFile(path.join(snapshot, 'assets', main), 'utf8');
const app = onlyReference(mainCode, 'App-');
const vendor = onlyReference(mainCode, 'react-vendor-');
const page = onlyReference(await readFile(path.join(snapshot, 'assets', app), 'utf8'), 'PhoneControlPage-');
const pageCode = await readFile(path.join(snapshot, 'assets', page), 'utf8');
const ast = parse(pageCode, {sourceType: 'module'});
let selected, statusSetter, refresh, admin, runtime, assignmentPanel, callbacks = 0;
traverse(ast, {
  CallExpression(p) {
    if (!t.isStringLiteral(p.node.arguments[0], {value: 'phoneControl_assignDevice'})) return;
    const owner = p.getFunctionParent();
    if (!pageCode.slice(owner.node.start, owner.node.end).includes('Assigning phone to')) return;
    callbacks++;
    selected = p.node.arguments[1].properties.find(prop => prop.key.name === 'deviceId').value.object.name;
    owner.traverse({
      CallExpression(q) {
        const first = q.node.arguments[0];
        if (t.isObjectExpression(first) && first.properties.some(prop => t.isTemplateLiteral(prop.value) && prop.value.quasis.some(part => part.value.raw.includes('Assigning phone to')))) statusSetter = q.node.callee.name;
      },
      AwaitExpression(q) {
        if (t.isCallExpression(q.node.argument) && (t.isBooleanLiteral(q.node.argument.arguments[0], {value: false}) ||
          (t.isUnaryExpression(q.node.argument.arguments[0], {operator: '!'}) && t.isNumericLiteral(q.node.argument.arguments[0].argument, {value: 1})))) refresh = q.node.argument.callee.name;
      },
    });
  },
  ObjectExpression(p) {
    if (!p.node.properties.some(prop => prop.key?.name === 'className' && t.isStringLiteral(prop.value) && prop.value.value === 'w-full rounded-xl border border-slate-200 bg-slate-50 p-3 sm:w-auto sm:min-w-[300px]')) return;
    assert(!assignmentPanel, 'Expected one admin assignment panel.');
    assignmentPanel = p.node;
    runtime = p.parentPath.node.callee.object.name;
    assert(t.isLogicalExpression(p.parentPath.parentPath.node, {operator: '&&'}));
    admin = p.parentPath.parentPath.node.left.name;
  },
});
assert.equal(callbacks, 1); assert(selected && statusSetter && refresh && admin && runtime && assignmentPanel);
assignmentPanel.properties.find(p => p.key.name === 'children').value.elements.push(
  t.callExpression(t.memberExpression(t.identifier(runtime), t.identifier('jsx')), [t.identifier('PhoneAssignmentActions'), t.objectExpression([
    t.objectProperty(t.identifier('device'), t.identifier(selected)),
    t.objectProperty(t.identifier('isAdmin'), t.identifier(admin)),
    t.objectProperty(t.identifier('onChanged'), t.identifier(refresh)),
    t.objectProperty(t.identifier('onStatus'), t.identifier(statusSetter)),
  ])]),
);
ast.program.body.unshift(t.importDeclaration([t.importDefaultSpecifier(t.identifier('PhoneAssignmentActions'))], t.stringLiteral(`./PhoneAssignmentActions-${tag}.js`)));

const appAst = parse(await readFile(path.join(snapshot, 'assets', app), 'utf8'), {sourceType: 'module'});
const apiExport = appAst.program.body.filter(n => t.isExportNamedDeclaration(n)).flatMap(n => n.specifiers)
  .find(s => s.exported?.name === 'c');
assert(apiExport, 'Re-audit live callable export.');
const apiName = apiExport.local.name;
assert((await readFile(path.join(snapshot, 'assets', app), 'utf8')).includes(`function ${apiName}(`));
const shims = {
  '\0mdm-react': `import {r} from '/portal/assets/${vendor}';export default r;export const {useState,useEffect,useRef}=r;`,
  '\0mdm-jsx': `import {j} from '/portal/assets/${vendor}';export const {jsx,jsxs,Fragment}=j;`,
  '\0mdm-dom': `import {a} from '/portal/assets/${vendor}';export const {createPortal}=a;`,
  '\0mdm-api': `export {c as callFunctionWithAuth} from '/portal/assets/${app}';`,
};
await build({configFile: false, base: '/portal/', plugins: [react(), {
  name: 'mdm-live-bindings', enforce: 'pre',
  resolveId(id) {
    if (id in shims || id === '\0mdm-entry' || id === '\0mdm.css') return id;
    if (id.startsWith('/portal/assets/')) return {id, external: true};
    if (id === 'react') return '\0mdm-react';
    if (id === 'react/jsx-runtime') return '\0mdm-jsx';
    if (id === 'react-dom') return '\0mdm-dom';
    if (id.endsWith('/utils/callableRequest.js')) return '\0mdm-api';
  },
  load(id) {
    if (id === '\0mdm-entry') return `import '\0mdm.css';export {default} from '${path.resolve('src/components/phones/PhoneAssignmentActions.jsx')}';`;
    if (id === '\0mdm.css') return '@tailwind components;@tailwind utilities;';
    return shims[id];
  },
  generateBundle(_options, bundle) {
    const css = Object.values(bundle).find(b => b.type === 'asset' && b.fileName.endsWith('.css'));
    assert(css);
    for (const entry of Object.values(bundle).filter(b => b.type === 'chunk' && b.isEntry)) entry.code = `if(!document.getElementById('mdm-phone-actions-css')){const l=document.createElement('link');l.id='mdm-phone-actions-css';l.rel='stylesheet';l.href='/portal/${css.fileName}';document.head.append(l)}\n` + entry.code;
  },
}], css: {postcss: {plugins: [tailwindcss({content: ['./src/components/phones/PhoneAssignmentActions.jsx', './src/components/UI/ConfirmationModal.jsx'], corePlugins: {preflight: false}}), autoprefixer()]}},
build: {outDir: path.join(destination, 'compiled'), emptyOutDir: true, copyPublicDir: false,
  rollupOptions: {input: {'PhoneAssignmentActions': '\0mdm-entry'}, preserveEntrySignatures: 'strict',
    output: {entryFileNames: `assets/[name]-${tag}.js`, chunkFileNames: 'assets/mdm-[name]-[hash].js', assetFileNames: 'assets/mdm-[name]-[hash][extname]'}}}});
const mapping = Object.fromEntries(names.map(n => [n, `${n.slice(0, 35)}-${sha(n).slice(0, 10)}-${tag}.js`]));
assert.equal(new Set(Object.values(mapping)).size, names.length);
const rewrite = code => code.replace(/[A-Za-z0-9_.-]+\.js/g, n => mapping[n] || n);
const assets = path.join(destination, 'portal/assets'); await mkdir(assets, {recursive: true});
for (const name of names) {
  let code = name === page ? generate(ast, {compact: true}).code : await readFile(path.join(snapshot, 'assets', name), 'utf8');
  if (name === app) {
    const anchor = 'phoneControl_assignDevice:"phoneControl_httpAssignDevice"';
    assert.equal(code.split(anchor).length, 2);
    code = code.replace(anchor, `${anchor},phoneControl_unassignDevice:"phoneControl_httpUnassignDevice",phoneControl_deleteDevice:"phoneControl_httpDeleteDevice"`);
  }
  await writeFile(path.join(assets, mapping[name]), rewrite(code));
}
for (const name of await readdir(path.join(destination, 'compiled/assets'))) {
  const bytes = await readFile(path.join(destination, 'compiled/assets', name));
  await writeFile(path.join(assets, name), name.endsWith('.js') ? rewrite(bytes.toString()) : bytes);
}
await writeFile(path.join(destination, 'portal/index.html'), rewrite(await readFile(path.join(snapshot, 'index.html'), 'utf8')));
const hashes = {'index.html': sha(await readFile(path.join(destination, 'portal/index.html')))};
for (const name of await readdir(assets)) hashes['assets/' + name] = sha(await readFile(path.join(assets, name)));
await writeFile(path.join(destination, 'release-manifest.json'), JSON.stringify({tag, base, mapping, hashes, bindings: {selected, statusSetter, refresh, admin}}, null, 2));
console.log(JSON.stringify({tag, files: Object.keys(hashes).length, bindings: {selected, statusSetter, refresh, admin}}));
