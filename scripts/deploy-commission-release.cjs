const fs=require('node:fs'),path=require('node:path');
const {GoogleAuth}=require('/Users/georgegazelian/Projects/client-dashboard/functions/node_modules/google-auth-library');
const root='/private/tmp/marko-cynvoe-commission-20261216', project='projects/node-red-alerts/locations/us-central1';
const auth=new GoogleAuth({keyFile:'/Users/georgegazelian/.config/codex/secrets/node-red-alerts-codex.json',scopes:['https://www.googleapis.com/auth/cloud-platform']});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const save=(name,data)=>fs.writeFileSync(root+'/'+name,JSON.stringify(data,null,2),{mode:0o600});
async function main(){const client=await auth.getClient();const req=async(url,o={})=>(await client.request({url,...o})).data;const base='https://cloudfunctions.googleapis.com/v2/';
 const manifest=JSON.parse(fs.readFileSync(root+'/stage-manifest.json'));const resultPath=root+'/deployment-results.json';const results=fs.existsSync(resultPath)?JSON.parse(fs.readFileSync(resultPath)):{};
 const newNames=['users_syncPartnerCommissions','rentals_capturePartnerCommission','partnerCommission_summary'];
 async function deploy(name){const stage=manifest[name];if(results[name]?.state==='ACTIVE'&&results[name].sourceHash===stage.sha256){console.log('Already verified '+name);return;}
  const original=JSON.parse(fs.readFileSync(root+'/metadata/'+stage.base+'.json'));let current;try{current=await req(base+project+'/functions/'+name);}catch(e){if(e.response?.status!==404)throw e;}
  if(!newNames.includes(name)&&current.updateTime!==original.updateTime)throw new Error('Function changed since snapshot: '+name);
  const upload=await req(base+project+'/functions:generateUploadUrl',{method:'POST',data:{environment:'GEN_2'}});
  const uploaded=await fetch(upload.uploadUrl,{method:'PUT',headers:{'content-type':'application/zip'},body:fs.readFileSync(stage.zip)});if(!uploaded.ok)throw new Error('Upload failed '+name+': '+uploaded.status);
  let operation;
  if(current){operation=await req(base+current.name+'?updateMask=buildConfig.source,labels',{method:'PATCH',data:{name:current.name,buildConfig:{source:{storageSource:upload.storageSource}},labels:{...current.labels,'firebase-functions-hash':stage.sha256.slice(0,40)}}});}
  else{
   const buildConfig=Object.fromEntries(['runtime','environmentVariables','dockerRepository','serviceAccount','automaticUpdatePolicy'].filter(k=>original.buildConfig[k]!==undefined).map(k=>[k,original.buildConfig[k]]));buildConfig.entryPoint=name;buildConfig.source={storageSource:upload.storageSource};
   const serviceConfig=Object.fromEntries(['timeoutSeconds','environmentVariables','ingressSettings','serviceAccountEmail','availableMemory','maxInstanceRequestConcurrency','availableCpu','minInstanceCount','maxInstanceCount','secretEnvironmentVariables','vpcConnector','vpcConnectorEgressSettings'].filter(k=>original.serviceConfig[k]!==undefined).map(k=>[k,original.serviceConfig[k]]));
   serviceConfig.environmentVariables={...serviceConfig.environmentVariables,FUNCTION_TARGET:name};
   if(name==='partnerCommission_summary'){serviceConfig.timeoutSeconds=120;serviceConfig.availableMemory='512Mi';delete serviceConfig.secretEnvironmentVariables;}
   const body={name:project+'/functions/'+name,environment:'GEN_2',buildConfig,serviceConfig,labels:{'deployment-tool':'codex-scoped-release','firebase-functions-hash':stage.sha256.slice(0,40),...(name==='partnerCommission_summary'?{'deployment-callable':'true'}:{})}};
   if(name!=='partnerCommission_summary'){body.eventTrigger={triggerRegion:original.eventTrigger.triggerRegion,eventType:original.eventTrigger.eventType,eventFilters:original.eventTrigger.eventFilters.map(f=>f.attribute==='document'?{...f,value:name.startsWith('users_')?'users/{uid}':'rentals/{rentalId}'}:f),serviceAccountEmail:original.eventTrigger.serviceAccountEmail,retryPolicy:'RETRY_POLICY_RETRY'};}
   operation=await req(base+project+'/functions?functionId='+name,{method:'POST',data:body});
  }
  results[name]={operation:operation.name,sourceHash:stage.sha256,state:'DEPLOYING'};save('deployment-results.json',results);console.log('Building '+name);
  for(let attempt=0;attempt<160;attempt++){const op=await req(base+operation.name);if(op.done){if(op.error)throw new Error(name+': '+JSON.stringify(op.error));break;}if(attempt===159)throw new Error('Timed out '+name);await sleep(5000);}
  const live=await req(base+project+'/functions/'+name);if(live.state!=='ACTIVE')throw new Error('Not ACTIVE '+name);
  if(live.serviceConfig.environmentVariables.FUNCTION_TARGET!==name)throw new Error('Incorrect runtime target '+name);
  if(name==='partnerCommission_summary'){
   const run='https://run.googleapis.com/v2/'+live.serviceConfig.service;const policy=await req(run+':getIamPolicy');const members=policy.bindings||[];let invoker=members.find(b=>b.role==='roles/run.invoker');if(!invoker){invoker={role:'roles/run.invoker',members:[]};members.push(invoker);}if(!invoker.members.includes('allUsers'))invoker.members.push('allUsers');await req(run+':setIamPolicy',{method:'POST',data:{policy:{...policy,bindings:members}}});
  }
  results[name]={sourceHash:stage.sha256,state:live.state,updateTime:live.updateTime,revision:live.serviceConfig.revision,uri:live.serviceConfig.uri};save('deployment-results.json',results);console.log('Verified ACTIVE '+name);
 }
 const selected=process.argv.slice(2);const names=selected.length?selected:[...newNames,...Object.keys(manifest).filter(n=>!newNames.includes(n))];
 for(let i=0;i<names.length;i+=6){const settled=await Promise.allSettled(names.slice(i,i+6).map(deploy));for(const r of settled)if(r.status==='rejected')throw r.reason;}
 console.log('All selected functions deployed and verified.');
}
main().catch(e=>{console.error(JSON.stringify({error:e.message,status:e.response?.status,detail:e.response?.data?.error?.message}));process.exitCode=1;});
