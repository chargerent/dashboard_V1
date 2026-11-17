import {useLayoutEffect} from 'react';

export function cardField(key, control=false) {
  return {'data-card-field':key,'data-card-control':control || undefined};
}

export function useCheckoutCardLayout(panel, cardId, layout, onMetrics) {
  useLayoutEffect(() => {
    const card=panel.current;
    if (!card || (!layout?.fields && !onMetrics)) return;
    const nodes=[...card.querySelectorAll('[data-card-field]')];
    let signature='';
    const unclip=new Set();
    const remove=(node)=>{
      delete node.dataset.cardHidden;
      delete node.dataset.cardPlaced;
      delete node.dataset.cardFont;
      delete node.dataset.cardTypeface;
      for (const name of ['--card-dx','--card-dy','--card-font','--card-weight','--card-style']) node.style.removeProperty(name);
    };
    function update() {
      for (const node of unclip) delete node.dataset.cardUnclip;
      unclip.clear();
      for (const node of nodes) {
        remove(node);
        const field=layout?.fields?.[node.dataset.cardField];
        if (!field) continue;
        if (field.hidden && !node.dataset.cardControl) node.dataset.cardHidden='';
        if (field.fontSize) {
          node.dataset.cardFont='';
          node.style.setProperty('--card-font',`calc(var(--ms-preview-pixel) * ${field.fontSize})`);
        }
        if (field.style) {
          node.dataset.cardTypeface='';
          node.style.setProperty('--card-weight',field.style==='bold'?'700':'400');
          node.style.setProperty('--card-style',field.style==='italic'?'italic':'normal');
        }
      }
      const cardRect=card.getBoundingClientRect(), scale=cardRect.width/card.offsetWidth;
      if (!Number.isFinite(scale) || scale<=0) return;
      const fields={}, shifts=[];
      for (const node of nodes) {
        if (!node.getClientRects().length) continue;
        const key=node.dataset.cardField, rect=node.getBoundingClientRect();
        const x=Math.round((rect.left-cardRect.left)/scale), y=Math.round((rect.top-cardRect.top)/scale);
        const start=fields[key] ||= {x,y,control:node.dataset.cardControl==='true'};
        const field=layout?.fields?.[key];
        if (field && (field.x!==undefined || field.y!==undefined)) {
          const right=Math.max(0,card.offsetWidth-(start.control?node.offsetWidth:1));
          const bottom=Math.max(0,card.offsetHeight-(start.control?node.offsetHeight:1));
          shifts.push([node,
            field.x===undefined?0:Math.max(-x,Math.min(right-x,field.x-start.x)),
            field.y===undefined?0:Math.max(-y,Math.min(bottom-y,field.y-start.y)),
          ]);
        }
      }
      for (const [node,x,y] of shifts) {
        node.dataset.cardPlaced='';
        for (let parent=node.parentElement; parent && parent!==card; parent=parent.parentElement) {
          if (parent.matches('.ms-checkout-main,.ms-checkout-actions,.ms-checkout-help')) unclip.add(parent);
        }
        node.style.setProperty('--card-dx',`calc(var(--ms-preview-pixel) * ${x})`);
        node.style.setProperty('--card-dy',`calc(var(--ms-preview-pixel) * ${y})`);
      }
      for (const node of unclip) node.dataset.cardUnclip='';
      if (onMetrics) {
        const metrics={cardId,width:card.offsetWidth,height:card.offsetHeight,fields};
        const next=JSON.stringify(metrics);
        if (next!==signature) { signature=next; onMetrics(metrics); }
      }
    }
    update();
    const observer=new ResizeObserver(update);
    observer.observe(card);
    for (const node of nodes) observer.observe(node);
    return () => {observer.disconnect(); for (const node of nodes) remove(node); for (const node of unclip) delete node.dataset.cardUnclip;};
  });
}
