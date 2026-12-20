import {useEffect,useState} from 'react';

// Browser-side layout measurements for comparison with Android TextView output.
// This fixture performs no network requests or station actions.
export function RenderedCardMetrics(){
 const [metrics,setMetrics]=useState(null);
 useEffect(()=>{
  const node=document.querySelector('[aria-label="Floating payment card"]');
  if(!node)return;
  let active=true,queued=false;
  const lineText=el=>{
   const lines=new Map(),walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
   while(walker.nextNode())for(let index=0;index<walker.currentNode.length;index++){
    const range=document.createRange();range.setStart(walker.currentNode,index);range.setEnd(walker.currentNode,index+1);
    const rect=[...range.getClientRects()].find(r=>r.width>0&&r.height>0);if(!rect)continue;
    const key=Math.round(rect.top*2)/2;lines.set(key,(lines.get(key)||'')+walker.currentNode.textContent[index]);
   }
   return [...lines.entries()].sort((a,b)=>a[0]-b[0]).map(([,text])=>text);
  };
  const measure=()=>{if(!active)return;const box=node.getBoundingClientRect();setMetrics({renderingContract:node.dataset.renderingContract,stage:node.dataset.checkoutPhase,x:box.x,y:box.y,width:box.width,height:box.height,
   fields:[...node.querySelectorAll('[data-card-field]')].filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden').map(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return {key:el.dataset.cardField,lineText:lineText(el),text:el.textContent,x:r.x-box.x,y:r.y-box.y,width:r.width,height:r.height,fontSize:parseFloat(s.fontSize),bold:Number(s.fontWeight)>=600,italic:s.fontStyle==='italic'};})});};
  const schedule=()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;measure();});};
  const observer=new ResizeObserver(schedule);observer.observe(node);for(const el of node.querySelectorAll('[data-card-field]'))observer.observe(el);
  const mutations=new MutationObserver(schedule);mutations.observe(node,{subtree:true,childList:true,attributes:true,characterData:true});
  document.fonts.ready.then(schedule);schedule();return()=>{active=false;observer.disconnect();mutations.disconnect();};
 },[]);
 return <output id="profile-parity-metrics" data-parity-ready={!!metrics} style={{display:'block',whiteSpace:'pre-wrap',position:'absolute',left:0,top:2000,width:1080}}>{metrics?JSON.stringify(metrics):'Measuring rendered card'}</output>;
}
