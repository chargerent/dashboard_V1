/* eslint-env node */
const test=require('node:test'),assert=require('node:assert/strict');
const {DEFAULT_TERMS,resolveCustomerTerms,publishedTermsUrl}=require('./customerTerms');
const {ChatFakeDb,fakeAdmin}=require('./testsupport/chatFakeDb');
const {createSupportChatService}=require('./supportChat');
const {createSupportHelpLinks}=require('./supportHelpLinks');
function fixture(){const db=new ChatFakeDb();
 db.collection=(original=>function(name){const col=original.call(this,name);col.select=()=>col;const where=col.where.bind(col);col.where=(...args)=>{const query=where(...args);query.select=()=>query;return query;};return col;})(db.collection);
 return db;}
const published=url=>({publishedSections:{chargerentApp:{value:{stripeUi:{links:{terms:url}}}}}});
test('no client uses the approved language-specific defaults without reading client records',async()=>{
 for(const language of ['en','fr','es'])assert.deepEqual(await resolveCustomerTerms({db:{},language}),{url:DEFAULT_TERMS[language],source:'default'});
});
test('only the named client published URL is exposed; drafts and missing clients fall back',async()=>{
 const db=fixture();db.rows.set('uiProfiles/a',{clientId:'CLIENT A',...published('https://example.com/a.pdf')});
 db.rows.set('uiProfiles/b',{clientId:'CLIENT B',applicationProfiles:{chargerentMedia:{stripeUi:{links:{terms:'https://example.com/private-draft.pdf'}}}}});
 assert.equal((await resolveCustomerTerms({db,clientId:'client a'})).url,'https://example.com/a.pdf');
 for(const clientId of ['CLIENT B','UNKNOWN'])assert.equal((await resolveCustomerTerms({db,clientId})).source,'default');
});
test('station publications validate client, version and assignment; ambiguous generic profiles do not guess',async()=>{
 const db=fixture();db.rows.set('uiProfiles/a',{clientId:'CLIENT A',...published('https://example.com/a.pdf')});db.rows.set('uiProfiles/a2',{clientId:'CLIENT A',...published('https://example.com/a2.pdf')});
 await assert.rejects(resolveCustomerTerms({db,clientId:'CLIENT A'}),{status:409});
 db.rows.set('kiosks/station',{stationid:'US8011',info:{client:'CLIENT A'},ui:{profileSections:{chargerentApp:{profileId:'a',profileVersion:2,releaseId:'release-1',appliedAt:'2026-12-05'}}},clientAssignment:{assignedAt:'2026-12-01'}});
 db.rows.set('uiProfileAppReleases/release-1',{clientId:'CLIENT A',profileId:'a',profileVersion:2,value:{stripeUi:{links:{terms:'https://example.com/release.pdf'}}}});
 assert.equal((await resolveCustomerTerms({db,clientId:'CLIENT A',stationId:'US8011'})).url,'https://example.com/release.pdf');
 db.rows.get('uiProfileAppReleases/release-1').clientId='OTHER';assert.equal((await resolveCustomerTerms({db,clientId:'CLIENT A',stationId:'US8011'})).source,'default');
});
test('unsafe and recursive destinations never redirect customers',()=>{
 for(const url of ['javascript:alert(1)','http://example.com','https://user:pass@example.com','https://chargerentstations.com/help/terms?client=A'])assert.equal(publishedTermsUrl(url),null);
});
test('client travels in a signed Help link and chat, but cannot be switched mid-conversation',async()=>{
 const links=createSupportHelpLinks({signingKey:'fixture-only-signing-key-'.repeat(3)}),url=new URL(links.link({clientId:'client a',customerReference:'R0000123',stationId:'US8011'}));
 assert.equal(url.searchParams.get('client'),'CLIENT A');assert.equal(links.verify(new URLSearchParams(url.hash.slice(1)).get('support')).clientId,'CLIENT A');
 const db=new ChatFakeDb(),service=createSupportChatService({db,admin:fakeAdmin});
 const token='c'.repeat(64),context={brand:'chargerent',clientId:'CLIENT A',stationId:'US8011',language:'en',supportNumber:'+19179939355'};
 await service.receive(token,{context,body:'QA',clientMessageId:'client-check-00001'},'qa');
 assert.equal((await service.thread(token)).ticket.qrContext.clientId,'CLIENT A');
 await assert.rejects(service.receive(token,{context:{...context,clientId:'CLIENT B'},body:'Other',clientMessageId:'client-check-00002'},'qa'),/context mismatch/);
});
