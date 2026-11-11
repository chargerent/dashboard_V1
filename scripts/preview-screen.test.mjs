import test from 'node:test';
import assert from 'node:assert/strict';
import {reportedPreviewScreen,previewScreenSize,previewScreenTemplate} from '../src/integrated-media/previewScreen.js';

const kiosk = {
  stationId:'US6000',deviceKind:'integrated_kiosk',enrollmentState:'active',inventoryAt:1000,
  inventory:{media:{stationWallpaper:{appliedKey:'US6000:eventcharging:1280x800:1'}}},
};

test('existing kiosk telemetry supplies its measured Android window without a screenshot',()=>{
  assert.deepEqual(reportedPreviewScreen([kiosk],'US6000'),{width:1280,height:800,source:'wallpaper'});
  assert.deepEqual(reportedPreviewScreen([{...kiosk,screen:{width:800,height:1280}}],'US6000'),
    {width:800,height:1280,source:'screen'});
});

test('orientation changes preserve the reported resolution and leave telemetry unchanged',()=>{
  const before=structuredClone(kiosk),screen=reportedPreviewScreen([kiosk],'US6000');
  assert.deepEqual(previewScreenSize(screen,'landscape'),{width:1280,height:800,reported:true});
  assert.deepEqual(previewScreenSize(screen,'portrait'),{width:800,height:1280,reported:true});
  assert.deepEqual(kiosk,before);
});

test('other stations, revoked controllers, reassignment and phones cannot supply kiosk dimensions',()=>{
  const devices=[
    {...kiosk,stationId:'OTHER'},
    {...kiosk,enrollmentState:'revoked'},
    {...kiosk,assignmentTransition:{stationId:'US6001'}},
    {...kiosk,inventory:{...kiosk.inventory,assignmentTransitionPending:true}},
    {...kiosk,deviceKind:'managed_phone'},
  ];
  assert.equal(reportedPreviewScreen(devices,'US6000'),null);
  assert.equal(reportedPreviewScreen([kiosk],'US6001'),null);
  assert.equal(reportedPreviewScreen([{...kiosk,stationId:'US6001'}],'US6001'),null);
});

test('the newest controller wins, without falling back to an older controller’s screen',()=>{
  const newer={...kiosk,inventoryAt:{_seconds:2},screen:{width:1920,height:1200}};
  assert.equal(reportedPreviewScreen([newer,kiosk],'US6000').width,1920);
  assert.equal(reportedPreviewScreen([kiosk,{...newer,screen:{},inventory:{}}],'US6000'),null);
});

test('missing or invalid dimensions are explicitly example canvases',()=>{
  for(const screen of [null,{}, {width:0,height:800},{width:1280,height:-1},{width:Infinity,height:800}]){
    assert.deepEqual(previewScreenSize(screen,'landscape'),{width:1920,height:1080,reported:false});
  }
  assert.equal(reportedPreviewScreen(null,'US6000'),null);
  for(const key of ['US6000:eventcharging:0x800:1','OTHER:eventcharging:1280x800:1','1280x800']){
    assert.equal(reportedPreviewScreen([{...kiosk,inventory:{media:{stationWallpaper:{appliedKey:key}}}}],'US6000'),null);
  }
});

test('the selected cabinet model wins over pixels and Android board model',()=>{
  assert.equal(previewScreenTemplate({width:1280,height:800},'landscape','CK40').template.id,'ck40-v1');
  assert.equal(previewScreenTemplate({width:1080,height:1920},'portrait','CT12').template.id,'cts12-v1');
  assert.equal(previewScreenTemplate({width:1080,height:1920},'portrait','CK24').template.id,'ck24-v1');
  assert.equal(previewScreenTemplate({width:1080,height:1920},'portrait','3568A').template.recognized,false);
  assert.equal(previewScreenTemplate(null,'portrait','CK40').reported,false);
  const example=previewScreenTemplate(null,undefined,'CTS12');
  assert.equal(example.width,1280);assert.equal(example.height,800);assert.equal(example.reported,false);
});
test('FR8015 legacy fallback telemetry is compatible with its CK24 template',()=>{
  const screen={width:1080,height:1920,fontScale:1,kioskModel:'CK24',templateId:'unrecognized-model-v1',templateRevision:1};
  const preview=previewScreenTemplate(screen,'portrait','CK24');
  assert.equal(preview.template.id,'ck24-v1');
  assert.equal(preview.template.recognized,true);
  assert.equal(preview.templateMismatch,false);
});
test('native template telemetry supplies actual app bounds and font scale ahead of physical panel dimensions',()=>{
  const report={width:1080,height:1848,physicalWidth:1080,physicalHeight:1920,fontScale:1.3,kioskModel:'CK40',templateId:'ck40-v1',templateRevision:2};
  const screen=reportedPreviewScreen([{...kiosk,screen:{width:1080,height:1920},inventory:{media:{screenTemplate:report}}}],'US6000');
  assert.equal(screen.height,1848);assert.equal(screen.fontScale,1.3);
  const preview=previewScreenTemplate(screen,'portrait','CK40');
  assert.equal(preview.template.id,'ck40-v1');assert.equal(preview.templateMismatch,false);
  assert.equal(previewScreenTemplate({...screen,templateRevision:1},'portrait','CK40').templateMismatch,true);
});
