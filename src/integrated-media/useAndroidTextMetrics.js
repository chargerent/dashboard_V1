import {useLayoutEffect} from 'react';
import {CHECKOUT_RENDERING} from './checkoutRendering.generated.js';

/** Android Roboto TextView uses font bounds on the first/last line, not CSS 1.2. */
export function useAndroidTextMetrics(panel) {
  useLayoutEffect(()=>{
    const card=panel.current;
    if(!card || card.dataset.screenTemplate!=='ck24-v1')return;
    const nodes=[...card.querySelectorAll('[data-card-field]')];
    let active=true;
    function update(){
      if(!active)return;
      for(const node of nodes){
        if(node.matches('button,label,input') || node.closest('.ms-flag-picker'))continue;
        const key=node.dataset.cardField;
        const copy=node.closest('.ms-checkout-main,.ms-checkout-return-guidance');
        const progress=node.closest('.ms-checkout-progress');
        const help=['helpTitle','helpTermsTitle','helpScan'].includes(key);
        if(!copy && !progress && !help)continue;
        const style=getComputedStyle(node),size=parseFloat(style.fontSize);
        const ascent=Math.round(size*CHECKOUT_RENDERING.fontMetrics.ascent/CHECKOUT_RENDERING.fontMetrics.unitsPerEm),descent=Math.round(size*CHECKOUT_RENDERING.fontMetrics.descent/CHECKOUT_RENDERING.fontMetrics.unitsPerEm);
        const top=Math.ceil(size*CHECKOUT_RENDERING.fontMetrics.top/CHECKOUT_RENDERING.fontMetrics.unitsPerEm),bottom=Math.ceil(size*CHECKOUT_RENDERING.fontMetrics.bottom/CHECKOUT_RENDERING.fontMetrics.unitsPerEm);
        const padded=!help && !card.matches('.information,.returned,.succeeded');
        const basePadding=card.classList.contains('information') && key!=='information.title'?0:copy?Math.floor((card.classList.contains('compact')?6:10)*parseFloat(getComputedStyle(card).getPropertyValue('--native-content-scale')||1)):progress?6:0;
        const values={lineHeight:`${ascent+descent}px`,paddingTop:`${padded?top-ascent:0}px`,paddingBottom:`${basePadding+(padded?bottom-descent:0)}px`};
        for(const [name,value] of Object.entries(values))if(node.style[name]!==value)node.style[name]=value;
      }
    }
    update();
    const observer=new ResizeObserver(update);for(const node of nodes)observer.observe(node);
    document.fonts.ready.then(update);
    return()=>{active=false;observer.disconnect();};
  });
}
