import assert from 'node:assert/strict';
import test from 'node:test';
import {floatingCheckoutGeometry,directTapCheckoutGeometry} from '../src/integrated-media/checkoutFlow.js';
import {checkoutHowItWorksGeometry} from '../src/integrated-media/howItWorks.js';
import {checkoutEventSimpleReviewGeometry} from '../src/integrated-media/checkoutReview.js';
import {selectScreenTemplate} from '../src/integrated-media/screenTemplates.js';

test('CK24 dashboard height and typography remain equal through every expanded page',()=>{
  for(const [width,height] of [[1080,1920],[540,960],[2160,3840],[1280,800]]) {
    const template=selectScreenTemplate(width,height,{kioskModel:'CK24'});
    for(let percent=10;percent<=50;percent++)for(const fontScale of [1,1.3]) {
      const base=floatingCheckoutGeometry(width,height,percent/100,fontScale,template);
      for(const stage of ['ready','information','terms','map','review','touch_ready','waiting_for_card','returned','failed','phone_verification'])for(const directTap of [true,false]) {
        const info=checkoutHowItWorksGeometry(base,width,height,stage);
        const touch=directTapCheckoutGeometry(info,width,height,stage,directTap);
        const result=checkoutEventSimpleReviewGeometry(touch,width,height,stage==='review');
        assert.equal(result.expandedHeight,Math.round(height*percent/100),`${stage} at ${percent}%`);
        assert.equal(result.contentScale,base.contentScale,stage);
        assert.equal(result.bottom,base.bottom,stage);
      }
    }
  }
});
