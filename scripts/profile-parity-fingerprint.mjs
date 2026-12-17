import {readdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
export async function previewFingerprint(root){
 const hash=createHash('sha256');
 async function scan(directory){for(const entry of (await readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){const file=path.join(directory,entry.name);if(entry.isDirectory())await scan(file);else{hash.update(path.relative(root,file)+'\0');hash.update(await readFile(file));}}}
 await scan(path.join(root,'src/integrated-media'));
 for(const file of ['src/pages/UiProfilesPage.jsx','functions/checkoutCardLayouts.mjs','tests/fixtures/fr8015-exact-fixture.json']){
  hash.update(file+'\0');
  hash.update(await readFile(path.join(root,file)));
 }
 return hash.digest('hex');
}
