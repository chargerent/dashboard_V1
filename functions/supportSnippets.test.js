/* eslint-env node */
const test=require('node:test'),assert=require('node:assert/strict');
const {createSupportSnippetService}=require('./supportSnippets');
const {ChatFakeDb,fakeAdmin}=require('./testsupport/chatFakeDb');
function fixture(){const db=new ChatFakeDb();return {db,service:createSupportSnippetService({db,admin:fakeAdmin,clock:()=>new Date('2026-12-06T20:00:00Z')})};}
const row={action:'save_snippet',id:'snippet-0000000001',title:'Welcome',body:'Hi {{first_name}}',language:'en',scope:'personal'};
test('personal snippets persist, remain private, and support editing and deletion',async()=>{
 const {service}=fixture();const actor={uid:'one'};
 const saved=await service.run(row,actor,null);assert.equal(saved.snippets.length,1);assert.equal(saved.snippets[0].canEdit,true);
 assert.equal((await service.run({action:'list_snippets'},{uid:'two'},null)).snippets.length,0);
 await service.run({...row,title:'Updated'},actor,null);
 assert.equal((await service.run({action:'list_snippets'},actor,null)).snippets[0].title,'Updated');
 assert.equal((await service.run({...row,action:'delete_snippet'},actor,null)).snippets.length,0);
});
test('team snippets respect staff line scope and creator ownership',async()=>{
 const {service}=fixture(),shared={...row,scope:'team',supportNumber:'+13655443855'};
 await service.run(shared,{uid:'owner'},null);
 const peer=await service.run({action:'list_snippets'},{uid:'peer'},['+13655443855']);assert.equal(peer.snippets.length,1);assert.equal(peer.snippets[0].canEdit,false);
 assert.equal((await service.run({action:'list_snippets'},{uid:'us-only'},['+19179939355'])).snippets.length,0);
 await assert.rejects(service.run(shared,{uid:'us-only'},['+19179939355']),/not available/);
 await assert.rejects(service.run({...shared,body:'Changed'},{uid:'peer'},null),/creator/);
 await assert.rejects(service.run({...shared,action:'delete_snippet'},{uid:'peer'},null),/creator/);
});
test('empty content, unknown variables, unsupported languages and unauthenticated actions fail closed',async()=>{
 const {service}=fixture();for(const change of [{title:''},{body:''},{body:'{{unknown}}'},{language:'xx'},{scope:'team',supportNumber:'+18005550000'}])
  await assert.rejects(service.run({...row,...change},{uid:'one'},null));
 await assert.rejects(service.run({action:'list_snippets'},{},null),/Sign in/);
});
