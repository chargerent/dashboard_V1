import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import QrCheckoutCustomizer from './QrCheckoutCustomizer.jsx';

// This wrapper adds the QR editor to the verified published checkout cards.
// It preserves that release's other controls and React/context instances.
export default function QrCheckoutLiveBridge({Original,qrUser,qrScope,qrTarget,...props}) {
  const host=useRef(null),[target,setTarget]=useState(null);
  useEffect(()=>{
    const root=host.current;
    const sync=()=>{const input=root?.querySelector('input[data-checkout-method="qr"],input[aria-label="QR code"]');const card=input?.closest('[data-checkout-card="qr"]')||input?.closest('label')?.parentElement;const next=input?.checked&&card?card:null;setTarget(previous=>previous===next?previous:next);};
    const observer=new MutationObserver(sync);if(root)observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['checked']});
    root?.addEventListener('change',sync,true);const frame=requestAnimationFrame(sync);
    return()=>{cancelAnimationFrame(frame);observer.disconnect();root?.removeEventListener('change',sync,true);};
  },[qrScope,qrTarget]);
  return <div ref={host}><Original {...props}/>{target&&createPortal(<QrCheckoutCustomizer currentUser={qrUser} scope={qrScope} targetId={qrTarget}/>,target)}</div>;
}
