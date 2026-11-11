import {SCREEN_TEMPLATES} from './screenTemplates.generated.js';
export {SCREEN_TEMPLATES};

export function normalizeKioskModel(value) {
  const model=String(value || '').trim().toUpperCase().replace(/[\s_-]+/g,'');
  if(!/^[A-Z0-9]{1,24}$/.test(model))return '';
  return SCREEN_TEMPLATES.find(t=>t.model===model || t.aliases.includes(model))?.model || model;
}

// Cabinet model is authoritative. Android board names and resolution cannot identify a product.
export function selectScreenTemplate(width,height,{kioskModel}={}) {
  const model=normalizeKioskModel(kioskModel);
  const template=SCREEN_TEMPLATES.find(t=>t.model===model);
  if(template)return {...template,recognized:true};
  const portrait=height>width;
  return {id:'unrecognized-model-v1',model,label:model?`${model} · template unavailable`:'Model unavailable · adaptive fallback',revision:1,width,height,
    recognized:false,portraitTap:portrait,helpAtBottom:!portrait,card:{heightPolicy:'grow-to-content',edgeReference:1080,
      margin:32,idleWidth:560,idleHeight:128,radius:40,defaultFraction:.16,baseHeight:portrait?384:360,
      informationHeight:portrait?640:560,reviewHeight:portrait?768:680,directTapHeight:portrait?384:520,
      tapToRentHeight:portrait?392:520,typographyScale:1,consentLeft:portrait?44:260,helpBottomMargin:0,
      returnOverlap:portrait?0:192,fontGrowth:portrait?0:100},
    portrait:{margin:30,titleFont:34,titleMinFont:24,titleHeight:44,titleTop:30,ruleTop:94,bodyTop:112,
      bodyRight:196,bodyBottom:72,bodyGap:4,freeFont:28,bodyFont:26,freeLine:54,freeEmphasis:46,
      returnTop:20,returnIcon:48,returnGap:16,returnTitle:32,returnHint:24,returnHintGap:6,
      helpWidth:140,helpTop:112,helpTitle:22,helpQr:112,helpGap:10,helpCaption:20,
      footerFont:18,footerMinFont:12,footerLine:25,footerBottom:22,cornerRadius:28,unavailableBottom:30,
      footerConsentFont:16,footerGap:24}};
}

export function screenTemplateStyle(template) {
  const css=key=>key.replace(/[A-Z]/g,letter=>`-${letter.toLowerCase()}`);
  return Object.fromEntries([
    ...Object.entries(template.portrait).map(([key,value])=>[`--portrait-${css(key)}`,value]),
    ...['consentLeft','helpBottomMargin','returnOverlap'].map(key=>[`--template-${css(key)}`,template.card[key]]),
  ]);
}
