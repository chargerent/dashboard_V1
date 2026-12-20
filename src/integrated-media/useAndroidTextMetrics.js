import {useLayoutEffect} from 'react';
import {CHECKOUT_RENDERING} from './checkoutRendering.generated.js';

/** Android Roboto TextView uses font bounds on the first/last line, not CSS 1.2. */
export function useAndroidTextMetrics(panel) {
  useLayoutEffect(()=>{
    const card=panel.current;
    if(!card)return;
    const standard=card.classList.contains('uniform-card-type');
    if(!standard && card.dataset.screenTemplate!=='ck24-v1')return;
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
        const caption=node.closest('.ms-receipt-caption-stack');
        if(!copy && !progress && !help && !(standard && caption))continue;
        const style=getComputedStyle(node),size=parseFloat(style.fontSize);
        const ascent=Math.round(size*CHECKOUT_RENDERING.fontMetrics.ascent/CHECKOUT_RENDERING.fontMetrics.unitsPerEm),descent=Math.round(size*CHECKOUT_RENDERING.fontMetrics.descent/CHECKOUT_RENDERING.fontMetrics.unitsPerEm);
        const top=Math.ceil(size*CHECKOUT_RENDERING.fontMetrics.top/CHECKOUT_RENDERING.fontMetrics.unitsPerEm),bottom=Math.ceil(size*CHECKOUT_RENDERING.fontMetrics.bottom/CHECKOUT_RENDERING.fontMetrics.unitsPerEm);
        const receipt=card.matches('.information,.returned,.succeeded') && !node.closest('.ms-checkout-return-guidance');
        const padded=!help && !receipt && !caption;
        const basePadding=standard
          ? (caption || help || key.startsWith('information.') && key!=='information.title' ? '0px'
            : receipt && key!=='information.title' ? 'var(--nd-receipt-label-pad)' : 'var(--nd-label-pad)')
          : card.matches('.returned,.succeeded') ? 'var(--ck24-receipt-label-pad)'
          : `${card.classList.contains('information') && key!=='information.title'?0:copy?Math.floor((card.classList.contains('compact')?6:10)*parseFloat(getComputedStyle(card).getPropertyValue('--native-content-scale')||1)):progress?6:0}px`;
        const fontPadding=padded?bottom-descent:0;
        const defaultLineHeight=ascent+descent;
        const usesExplicitLineHeight=standard && (receipt || caption || node.hasAttribute('data-card-font')) || !standard && card.matches('.returned,.succeeded');
        const lineHeight=usesExplicitLineHeight
          ? Math.round(size*(caption?1.25:1.2)) : defaultLineHeight;
        const lastLine=usesExplicitLineHeight ? defaultLineHeight-lineHeight : 0;
        const values={
          'line-height':`${lineHeight}px`,
          'padding-top':`${padded?top-ascent:0}px`,
          'padding-bottom':`calc(${basePadding} + ${fontPadding+lastLine}px)`,
          ...(standard && help ? {'min-height':`${lineHeight}px`} : {}),
        };
        for(const [name,value] of Object.entries(values)){
          const priority=standard && name==='line-height'?'important':'';
          if(node.style.getPropertyValue(name)!==value || node.style.getPropertyPriority(name)!==priority) {
            node.style.setProperty(name,value,priority);
          }
        }
      }
    }
    update();
    const observer=new ResizeObserver(update);for(const node of nodes)observer.observe(node);
    document.fonts.ready.then(update);
    return()=>{active=false;observer.disconnect();};
  });
}
