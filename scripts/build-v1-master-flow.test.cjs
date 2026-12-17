const {test}=require('node:test'),assert=require('node:assert/strict');
const {buildMaster}=require('./build-v1-master-flow.cjs');
const source=()=>({fversion:'535 09/29/26',data:[
 {id:'version',type:'tab',label:'lfversion',info:'535 09/29/26',disabled:true},
 {id:'1be654ec.c9af3b',type:'function',z:'admin',func:'return msg;',wires:[['unchanged']]},
 {id:'c8a13f129b44d004',type:'change',z:'screen',wires:[[]]},
 {id:'c8a13f129b44d006',type:'function',z:'screen',func:'msg.pricingValid=true;return msg;',wires:[[]]},
 {id:'ui_global_language_resolver_fn',type:'function',z:'language',func:'return msg;'},
 {id:'79d98e4bec5870ef',type:'link in',z:'screen',links:[],wires:[[]]},
 {id:'8597d2b7.ba618',type:'mqtt-broker',name:'Mosquito Broker'},
 {id:'unchanged',type:'function',z:'admin',func:'return msg;',wires:[[]]}
]});
test('master publication advances LIVE version and preserves every unrelated node',()=>{
 const before=source(),{output,audit}=buildMaster(before,'536 12/08/26');
 assert.equal(output.fversion,'536 12/08/26');assert.equal(output.data.find(n=>n.label==='lfversion').info,output.fversion);
 assert.equal(audit.bootstrapNodeCount,9);assert.equal(output.data.length,before.data.length+9);
 assert.deepEqual(output.data.find(n=>n.id==='unchanged'),before.data.at(-1));assert.equal(before.fversion,'535 09/29/26');assert.equal(before.data[0].info,'535 09/29/26');
 assert.equal(audit.unrelatedNodesPreserved,true);assert.equal(audit.stationSpecificBootstrapData,false);
});
test('wrapped string exports work and version/test-data guards reject unsafe publication',()=>{
 const original=source();assert.equal(buildMaster({...original,data:JSON.stringify(original.data)},'536 12/08/26').audit.bootstrapNodeCount,9);
 assert.throws(()=>buildMaster(original,'535 12/08/26'),/advance/);
 assert.throws(()=>buildMaster({...original,fversion:'534 09/01/26'},'536 12/08/26'),/disagree/);
 original.data.push({id:'codex_v1_recovery_inject',type:'inject'});assert.throws(()=>buildMaster(original,'536 12/08/26'),/Temporary/);
});
