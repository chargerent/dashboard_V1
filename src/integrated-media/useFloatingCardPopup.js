import {useEffect, useRef, useState} from 'react';

// A portal keeps the draft and controls in the dashboard's React tree while the
// card renders in its own browser window. No draft is stored or transmitted.
export function useFloatingCardPopup() {
  const session = useRef(null);
  const [container,setContainer] = useState(null);
  const [blocked,setBlocked] = useState(false);

  function open() {
    if (session.current && !session.current.window.closed) {
      session.current.window.focus();
      return;
    }

    const popup=window.open('', '_blank', 'popup,resizable,scrollbars,width=1000,height=720');
    if (!popup) { setBlocked(true); return; }
    setBlocked(false);

    const doc=popup.document;
    doc.title='Chargerent · Floating card preview';
    doc.documentElement.lang=document.documentElement.lang || 'en';
    const base=doc.createElement('base');
    base.href=document.baseURI;
    doc.head.append(base);
    for (const source of document.head.querySelectorAll('link[rel="stylesheet"], style')) {
      // Copy loaded same-origin CSS so a new window doesn't have to wait for
      // the dashboard's stylesheets to load again.
      if (source.tagName==='LINK' && source.sheet) {
        try {
          const style=doc.createElement('style');
          style.media=source.media;
          style.textContent=Array.from(source.sheet.cssRules, rule=>rule.cssText).join('\n');
          doc.head.append(style);
          continue;
        } catch {
          // Cross-origin stylesheets don't expose their rules.
        }
      }
      if (source.tagName==='LINK') {
        const link=doc.createElement('link');
        link.rel='stylesheet';
        link.href=source.href;
        link.media=source.media;
        if (source.crossOrigin !== null) link.crossOrigin=source.crossOrigin;
        doc.head.append(link);
      } else {
        doc.head.append(doc.importNode(source,true));
      }
    }
    const node=doc.createElement('div');
    doc.body.append(node);

    const dismiss=()=>{
      if (session.current?.window!==popup) return;
      session.current=null;
      setContainer(null);
    };
    popup.addEventListener('pagehide',dismiss,{once:true});
    session.current={window:popup,dismiss};
    setContainer(node);
  }

  function close() {
    const current=session.current;
    if (!current) return;
    current.window.removeEventListener('pagehide',current.dismiss);
    current.dismiss();
    current.window.close();
  }

  useEffect(()=>()=>{
    const current=session.current;
    session.current=null;
    if (current) {
      current.window.removeEventListener('pagehide',current.dismiss);
      current.window.close();
    }
  },[]);

  return {container,blocked,open,close};
}
