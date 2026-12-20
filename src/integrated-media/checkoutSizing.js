/** Card bounds and fitting use the selected panel's own policy. */
export function fitCheckoutContent(base,height,minimum) {
  const reference=Math.max(base.referenceHeight || 0,minimum);
  const fixed=base.template.card.heightPolicy==='fixed-fraction';
  if(base.template.model==='CK24') {
    // Match the kiosk: one expanded rectangle and type scale on every page.
    const referenceHeight=base.template.card.baseHeight*base.scale*Math.max(1,base.fontScale ?? 1);
    return {...base,referenceHeight,expandedHeight:base.requestedHeight,contentScale:Math.min(1,base.requestedHeight/referenceHeight)};
  }
  const available=Math.max(0,Math.round(height-2*base.template.card.margin*base.scale));
  const expandedHeight=fixed?base.expandedHeight:Math.min(available,Math.max(base.expandedHeight,Math.ceil(reference)));
  return {...base,referenceHeight:reference,expandedHeight,contentScale:Math.min(1,expandedHeight/reference)};
}
