import {mkdir,readFile,writeFile} from 'node:fs/promises';
const root='/private/tmp/marko-cynvoe-commission-20261216/portal-snapshot';await mkdir(root+'/assets',{recursive:true});
const index=await(await fetch('https://chargerentstations.com/portal/')).text();await writeFile(root+'/index.html',index);
let queue=[...index.matchAll(/(?:src|href)="\/portal\/assets\/([^"?]+\.js)"/g)].map(x=>x[1]);const seen=new Set();
while(queue.length){const pending=[...new Set(queue)].filter(x=>!seen.has(x));const batch=pending.slice(0,8);queue=pending.slice(8);await Promise.all(batch.map(async name=>{seen.add(name);let code;for(let attempt=0;attempt<4;attempt++){try{const response=await fetch('https://chargerentstations.com/portal/assets/'+name);if(!response.ok)throw new Error(name+': '+response.status);code=await response.text();break;}catch(e){if(attempt===3)throw e;}}await writeFile(root+'/assets/'+name,code);for(const m of code.matchAll(/["'](?:\.\/|\/portal\/)?(?:assets\/)?([A-Za-z0-9_.-]+\.js)["']/g))if(!seen.has(m[1])&&/-[a-f0-9]{8,}/.test(m[1]))queue.push(m[1]);}));}
console.log('Saved '+seen.size+' current portal JavaScript modules.');
