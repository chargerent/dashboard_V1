'use strict';
const TERMS_VERSION = 'chargedrops-mobile-2026-11-23-v2';
const SUPPORT_PHONE = '+18189969991';
function pricingDetails(offer) {
  const p=offer.pricingSnapshot, gross=n=>Math.round(Number(n)*(1+Number(p.taxrate||0)/100)*100);
  const tiers=p.rate.map(t=>({minutes:Number(t.time),cents:gross(t.price)}));
  const capCents=gross(p.buyprice), first=tiers[0];
  const hourly=first?.cents>0 && tiers.every((t,i)=>t.minutes===(i+1)*60 && t.cents===Math.min(first.cents*(i+1),capCents));
  return {currency:offer.currency,hourlyCents:hourly?first.cents:null,capCents,
    authorizationCents:offer.amountCents,authorizationOnly:offer.gatewayOption==='FULLPRICE',
    overdueDays:Number(p.overdue),taxRate:Number(p.taxrate||0),tiers};
}
function publicStationInfo(kiosk,offer) {
  const slug=String(kiosk.mobileCheckout?.publicCitySlug||'');
  const cables=kiosk.mobileCheckout?.cables;
  return {stationId:kiosk.stationid,name:kiosk.info?.place||'ChargeDrops',location:kiosk.info?.location||'',
    address:[kiosk.info?.address,kiosk.info?.city,kiosk.info?.state,kiosk.info?.zip].filter(Boolean).join(', '),
    supportPhone:SUPPORT_PHONE,termsVersion:TERMS_VERSION,
    returnMapUrl:/^[a-z][a-z0-9-]{1,60}$/.test(slug)?`/map/${slug}`:'/',
    cables:Array.isArray(cables)?cables.filter(c=>['usb_c','lightning','micro_usb'].includes(c)):[],
    pricing:offer?pricingDetails(offer):null};
}
function paymentTerms(offer,language) {
  if(language!=='es')return offer.paymentTerms;
  const amount=new Intl.NumberFormat('es-US',{style:'currency',currency:offer.currency}).format(offer.amountCents/100);
  return offer.gatewayOption==='FULLPRICE'?[
    `Se requiere una autorización temporal de ${amount} en tu tarjeta. Solo se cobra el importe final del alquiler.`,
    'El cargo final se cobra cuando se confirma la devolución o al vencer el plazo indicado. Se libera la autorización no utilizada; tu banco determina cuándo desaparece.',
    'Nos autorizas a guardar tu método de pago y cobrar el importe final indicado cuando corresponda, incluso si caduca la autorización temporal.'
  ]:[`Se cobra un pago inicial de ${amount}.`,'Autorizas el importe final indicado, incluido cualquier cargo adicional pendiente mediante tu método de pago guardado.'];
}
module.exports={TERMS_VERSION,SUPPORT_PHONE,pricingDetails,publicStationInfo,paymentTerms};
