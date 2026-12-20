import test from 'node:test';
import assert from 'node:assert/strict';
import {checkoutWording} from '../src/integrated-media/checkoutWording.js';
import {previewScreenTemplate,reportedPreviewScreen} from '../src/integrated-media/previewScreen.js';
import {CHECKOUT_RENDERING,CHECKOUT_RENDERING_HASH} from '../src/integrated-media/checkoutRendering.generated.js';
test('lease wording matches Android, respects word boundaries, case, mode and links',()=>{
 const lease={kioskMode:'LEASE'};
 assert.equal(checkoutWording('Rental complete','en',lease),'Borrowing complete');
 assert.equal(checkoutWording('RENT a battery','en',lease),'BORROW a battery');
 assert.equal(checkoutWording('parent rental','en',lease),'parent borrowing');
 assert.equal(checkoutWording('https://example.com/rental','en',lease),'https://example.com/rental');
 assert.equal(checkoutWording('Rental complete','en',{kioskMode:'PURCHASE',planCode:'LEASE_SIMPLE_DAILY'}),'Rental complete');
 assert.equal(checkoutWording('Rental complete','en',{planCode:'LEASE_SIMPLE_DAILY'}),'Borrowing complete');
});
test('renderer compatibility includes actual device build and full contract',()=>{
 const report={width:1080,height:1920,kioskModel:'CK24',templateId:'ck24-v1',templateRevision:1};
 const device={stationId:'FR8015',inventory:{agentVersionCode:154,media:{screenTemplate:report}}};
 const screen=reportedPreviewScreen([device],'FR8015');
 assert.equal(previewScreenTemplate(screen,'portrait','CK24').rendererMismatch,true);
 assert.equal(previewScreenTemplate({...screen,appVersionCode:CHECKOUT_RENDERING.minimumAppVersion},'portrait','CK24').rendererMismatch,false);
 assert.equal(previewScreenTemplate({...screen,renderingContract:CHECKOUT_RENDERING_HASH},'portrait','CK24').rendererMismatch,false);
 assert.equal(previewScreenTemplate({...screen,appVersionCode:200,renderingContract:'old'},'portrait','CK24').rendererMismatch,true);
});
