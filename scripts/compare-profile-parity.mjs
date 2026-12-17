import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
const dir=process.argv[2];
if(!dir)throw new Error('Provide native and browser evidence.');
const [native,browser]=await Promise.all(['native','browser'].map(async name=>JSON.parse(await readFile(path.join(dir,name+'.json'),'utf8'))));
const normalize=value=>String(value).replace(/\s+/gu,' ').trim();
const issues=[];let fields=0,maxDelta=0;
const other=new Map(browser.screens.map(screen=>[screen.id,screen]));
if(native.renderingContract!==browser.renderingContract)issues.push({type:'renderer-contract'});
if(native.fixtureRelease!==browser.fixtureRelease)issues.push({type:'fixture-release'});
let fixture;
try { fixture=JSON.parse(await readFile(path.join(dir,'exact-fixture.json'),'utf8')); }
catch (error) { if(error.code!=='ENOENT')throw error; }
const languages=fixture?.languages ?? ['en','fr','es'];
const stages=['start','ready','information','terms','map','review','loading','please_wait','preparing_payment','checking_charger','waiting_for_card','authorizing','cancelling_payment','dispensing','succeeded','returned','returning','declined','cancelled','failed','recovering','sold_out','out_of_order'];
const expectedIds=new Set(languages.flatMap(language=>stages.map(stage=>language+'-'+stage)));
if(fixture?.stationId && (native.stationId!==fixture.stationId || browser.stationId!==fixture.stationId))issues.push({type:'fixture-station'});
if(fixture && native.fixtureRelease!==fixture.releaseId)issues.push({type:'fixture-release'});
for(const [implementation,data] of [['native',native],['browser',browser]]){
  const ids=new Set(data.screens.map(screen=>screen.id));
  if(data.screens.length!==expectedIds.size || ids.size!==expectedIds.size || [...expectedIds].some(id=>!ids.has(id))){
    issues.push({type:'card-coverage',implementation,expected:expectedIds.size,actual:ids.size});
  }
}
if(browser.errors.length)issues.push({type:'browser-errors',errors:browser.errors});
const group=values=>{const counts={};return new Map(values.map(value=>{const i=counts[value.key]||0;counts[value.key]=i+1;return [value.key+':'+i,value];}));};
for(const a of native.screens){
 const b=other.get(a.id);if(!b){issues.push({id:a.id,type:'missing-card'});continue;}
 if(a.stage!==b.stage)issues.push({id:a.id,type:'displayed-stage',native:a.stage,browser:b.stage});
 for(const key of ['x','y','width','height'])if(Math.abs(a[key]-b[key])>1)issues.push({id:a.id,type:'card-bounds',key,native:a[key],browser:b[key]});
 const af=group(a.fields),bf=group(b.fields);
 for(const key of new Set([...af.keys(),...bf.keys()])){
  const x=af.get(key),y=bf.get(key);fields++;
  if(!x||!y){issues.push({id:a.id,key,type:!x?'extra-field':'missing-field'});continue;}
  if(JSON.stringify(x.lineText.map(normalize).filter(Boolean))!==JSON.stringify(y.lineText.map(normalize).filter(Boolean)))issues.push({id:a.id,key,type:'line-wrap',native:x.lineText,browser:y.lineText});
  if(normalize(x.text)!==normalize(y.text))issues.push({id:a.id,key,type:'text',native:x.text,browser:y.text});
  for(const d of ['x','y','width','height','fontSize']){
   const delta=Math.abs(x[d]-y[d]);maxDelta=Math.max(maxDelta,delta);
   if(delta>(d==='fontSize'?.1:2))issues.push({id:a.id,key,type:'geometry',dimension:d,native:x[d],browser:y[d],delta:Math.round(delta*100)/100});
  }
  for(const d of ['bold','italic'])if(x[d]!==y[d])issues.push({id:a.id,key,type:d,native:x[d],browser:y[d]});
 }
}
const cardFailures=[...new Set(issues.filter(issue=>issue.id).map(issue=>issue.id))];
const result={passed:issues.length===0,stationId:native.stationId,cardFailures,matchingCards:native.screens.length-cardFailures.length,renderingContract:native.renderingContract,nativeSourceFingerprint:native.sourceFingerprint,browserSourceFingerprint:browser.sourceFingerprint,fixtureRelease:native.fixtureRelease,cards:native.screens.length,fields,maxDelta,issues};
await writeFile(path.join(dir,'comparison.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify({...result,issues:issues.slice(0,45)},null,2));
process.exitCode=issues.length?1:0;
