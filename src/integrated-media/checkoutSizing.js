/** Card bounds and fitting use the selected panel's own policy. */
export function fitCheckoutContent(base,height,minimum) {
  const reference=Math.max(base.referenceHeight || 0,minimum);
  const fixed=base.template.card.heightPolicy==='fixed-fraction';
  const available=Math.max(0,Math.round(height-2*base.template.card.margin*base.scale));
  const expandedHeight=fixed?base.expandedHeight:Math.min(available,Math.max(base.expandedHeight,Math.ceil(reference)));
  return {...base,referenceHeight:reference,expandedHeight,contentScale:Math.min(1,expandedHeight/reference)};
}
