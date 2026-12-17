import rules from './assets/checkout_borrow_wording.generated.js';

/** Same ordered, Unicode word-boundary replacements as Android CheckoutWording. */
export function checkoutWording(value, language='en', offer={}) {
  const mode=offer.kioskMode ?? offer.pricing?.kioskMode ?? offer.pricingSnapshot?.kioskmode;
  const lease=mode!=null?String(mode).toUpperCase()==='LEASE':String(offer.planCode ?? offer.pricing?.planCode ?? '').toUpperCase().startsWith('LEASE');
  if(!lease || /^https?:\/\//.test(value))return value;
  return (rules[language] || rules.en).reduce((text,[from,to])=>{
    const escaped=from.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    return text.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`,'giu'),match=>
      match===match.toUpperCase()?to.toUpperCase():match[0]===match[0].toUpperCase()?to[0].toUpperCase()+to.slice(1):to);
  },value);
}
