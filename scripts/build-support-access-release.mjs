// Add country controls to the deployed partner card while preserving other live pages.
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir, readdir} from 'node:fs/promises';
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
assert(process.argv[2] && process.argv[3], 'Provide a verified portal snapshot and output directory.');
const snapshot = path.resolve(process.argv[2]), target = path.resolve(process.argv[3]);
const tag = 'support-access-20261219-r1';
const sha = value => createHash('sha256').update(value).digest('hex');
const baseline = JSON.parse(await readFile(path.join(snapshot, 'manifest.json'), 'utf8'));
for (const [name, hash] of Object.entries(baseline.files)) {
  assert.equal(sha(await readFile(path.join(snapshot, name))), hash, `Snapshot changed: ${name}`);
}
const names = Object.keys(baseline.files).filter(name => name.endsWith('.js')).map(name => path.basename(name));
const only = prefix => { const matches = names.filter(name => name.startsWith(prefix)); assert.equal(matches.length, 1, prefix); return matches[0]; };
const admin = only('AdminPage-'), vendor = only('react-vendor-');
const source = await readFile(path.join(snapshot, 'assets', admin), 'utf8');
const ast = parse(source, {sourceType: 'module'});
let inputs = 0, summaries = 0;
const property = (object, name) => object.properties.find(prop => prop.key?.name === name)?.value;
traverse(ast, {
  CallExpression(p) {
    const [element, props] = p.node.arguments;
    if (!t.isStringLiteral(element) || !t.isObjectExpression(props)) return;
    if (element.value === 'input' && source.slice(p.node.start, p.node.end).includes('supportPhoneNumbers')) {
      const parent = p.findParent(q => t.isCallExpression(q.node) && t.isObjectExpression(q.node.arguments[1]) &&
        source.slice(q.node.start, q.node.end).includes('Subscribed support phone number(s)'));
      assert(parent, 'Expected the partner support input wrapper.');
      const value = property(props, 'value'), change = property(props, 'onChange');
      assert(value && change);
      const next = t.identifier('supportAccessValue');
      const onChange = t.arrowFunctionExpression([next], t.callExpression(t.cloneNode(change, true), [
        t.objectExpression([t.objectProperty(t.identifier('target'), t.objectExpression([
          t.objectProperty(t.identifier('name'), t.stringLiteral('supportPhoneNumbers')),
          t.objectProperty(t.identifier('value'), next),
        ]))]),
      ]));
      const component = t.callExpression(t.memberExpression(t.cloneNode(p.node.callee.object), t.identifier('jsx')), [
        t.identifier('PartnerSupportAccess'), t.objectExpression([
          t.objectProperty(t.identifier('value'), t.cloneNode(value, true)),
          t.objectProperty(t.identifier('onChange'), onChange),
        ]),
      ]);
      // Keep the create form's spanning grid cell, and replace the edit wrapper directly.
      if (property(parent.node.arguments[1], 'className')) {
        parent.node.arguments[1].properties.find(prop => prop.key?.name === 'children').value = t.arrayExpression([component]);
      } else parent.replaceWith(component);
      inputs++;
      parent.skip();
    }
    if (element.value === 'p' && source.slice(p.node.start, p.node.end).includes('Support lines:')) {
      const children = property(props, 'children');
      assert(t.isArrayExpression(children));
      let profile;
      p.traverse({MemberExpression(q) {if (q.node.property?.name === 'supportPhoneNumbers') profile = q.node.object;}});
      assert(profile);
      const runtime = p.node.callee.object;
      const label = t.callExpression(t.memberExpression(t.cloneNode(runtime), t.identifier('jsxs')), [t.stringLiteral('p'),
        t.objectExpression([t.objectProperty(t.identifier('children'), t.arrayExpression([
          t.callExpression(t.memberExpression(t.cloneNode(runtime), t.identifier('jsx')), [t.stringLiteral('strong'),
            t.objectExpression([t.objectProperty(t.identifier('children'), t.stringLiteral('Customer service:'))])]),
          t.stringLiteral(' '),
          t.callExpression(t.identifier('supportAccessLabel'), [t.memberExpression(t.cloneNode(profile), t.identifier('supportPhoneNumbers'))]),
        ]))])]);
      p.replaceWith(t.callExpression(t.memberExpression(t.cloneNode(runtime), t.identifier('jsxs')), [
        t.memberExpression(t.cloneNode(runtime), t.identifier('Fragment')), t.objectExpression([
          t.objectProperty(t.identifier('children'), t.arrayExpression([label, t.cloneNode(p.node, true)])),
        ]),
      ]));
      summaries++;
      p.skip();
    }
  },
});
assert.equal(inputs, 2, 'Expected profile edit and create inputs.');
assert.equal(summaries, 1, 'Expected one partner card summary.');
const helper = `PartnerSupportAccess-${tag}.js`;
ast.program.body.unshift(t.importDeclaration([
  t.importSpecifier(t.identifier('PartnerSupportAccess'), t.identifier('PartnerSupportAccess')),
  t.importSpecifier(t.identifier('supportAccessLabel'), t.identifier('supportAccessLabel')),
], t.stringLiteral(`./${helper}`)));

const shims = {
  '\0support-react': `import {r} from '/portal/assets/${vendor}';export const {useId}=r;`,
  '\0support-jsx': `import {j} from '/portal/assets/${vendor}';export const {jsx,jsxs,Fragment}=j;`,
};
await build({configFile: false, base: '/portal/', publicDir: false, plugins: [react(), {
  name: 'support-access-live-bindings', enforce: 'pre',
  resolveId(id) {
    if (id in shims || id === '\0support-entry' || id === '\0support.css') return id;
    if (id.startsWith('/portal/assets/')) return {id, external: true};
    if (id === 'react') return '\0support-react';
    if (id === 'react/jsx-runtime') return '\0support-jsx';
  },
  load(id) {
    if (id === '\0support-entry') return `import '\0support.css';export {default as PartnerSupportAccess} from '${path.resolve('src/components/profiles/PartnerSupportAccess.jsx')}';export {supportAccessLabel} from '${path.resolve('src/utils/supportAccess.js')}';`;
    if (id === '\0support.css') return '@tailwind components;@tailwind utilities;';
    return shims[id];
  },
  generateBundle(_options, bundle) {
    const css = Object.values(bundle).find(item => item.type === 'asset' && item.fileName.endsWith('.css'));
    assert(css);
    for (const chunk of Object.values(bundle).filter(item => item.type === 'chunk' && item.isEntry)) {
      chunk.code = `if(!document.getElementById('partner-support-access-css')){const l=document.createElement('link');l.id='partner-support-access-css';l.rel='stylesheet';l.href='/portal/${css.fileName}';document.head.append(l)}\n` + chunk.code;
    }
  },
}], css: {postcss: {plugins: [tailwindcss({content: ['./src/components/profiles/PartnerSupportAccess.jsx'], corePlugins: {preflight: false}}), autoprefixer()]}},
build: {outDir: path.join(target, 'compiled'), emptyOutDir: true, copyPublicDir: false,
  rollupOptions: {input: {'PartnerSupportAccess': '\0support-entry'}, preserveEntrySignatures: 'strict', output: {
    entryFileNames: `assets/[name]-${tag}.js`, assetFileNames: `assets/support-access-[name]-[hash][extname]`,
  }}}});
const mapping = Object.fromEntries(names.map(name => [name, `${name.slice(0, 38)}-${sha(name).slice(0, 10)}-${tag}.js`]));
assert.equal(new Set(Object.values(mapping)).size, names.length);
const rewrite = code => code.replace(/[A-Za-z0-9_.-]+\.js/g, name => mapping[name] || name);
const assets = path.join(target, 'portal/assets'); await mkdir(assets, {recursive: true});
for (const name of names) {
  const code = name === admin ? generate(ast, {compact: true}).code : await readFile(path.join(snapshot, 'assets', name), 'utf8');
  const rewritten = rewrite(code); parse(rewritten, {sourceType: 'module'});
  await writeFile(path.join(assets, mapping[name]), rewritten);
}
for (const name of await readdir(path.join(target, 'compiled/assets'))) {
  const bytes = await readFile(path.join(target, 'compiled/assets', name));
  await writeFile(path.join(assets, name), name.endsWith('.js') ? rewrite(bytes.toString()) : bytes);
}
await writeFile(path.join(target, 'portal/index.html'), rewrite(await readFile(path.join(snapshot, 'index.html'), 'utf8')));
const hashes = {'index.html': sha(await readFile(path.join(target, 'portal/index.html')))};
for (const name of await readdir(assets)) hashes['assets/' + name] = sha(await readFile(path.join(assets, name)));
await writeFile(path.join(target, 'release-manifest.json'), JSON.stringify({tag, baseline, mapping, hashes, inputs, summaries}, null, 2));
console.log(JSON.stringify({tag, inputs, summaries, changedSourceModules: [admin], files: Object.keys(hashes).length}));
