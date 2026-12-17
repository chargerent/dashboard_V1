import {CHECKOUT_RENDERING} from './checkoutRendering.generated.js';

/**
 * Geometry for the fixed-fraction templates. Android lays out the same card
 * with weighted LinearLayouts and rounds each inset to physical pixels.
 * Keeping the conversions here prevents cumulative spacing drift in CSS.
 */
export function nativeCardLayout(geometry, {stage, directTap, sectioned, centered, singleDivider, fontScale, typeScale}) {
  const density = geometry.scale * geometry.template.card.typographyScale * geometry.contentScale * 2;
  const dp = units => Math.floor(units * density);
  const scale = pixels => Math.round(pixels * geometry.scale);
  const shared = CHECKOUT_RENDERING.legacy;
  const receipt = stage === 'returned' || stage === 'succeeded';
  const information = stage === 'information';
  const balanced = stage === 'touch_ready';
  const bodySize = 18 * typeScale;
  const font = CHECKOUT_RENDERING.fontMetrics;
  const bodyLine = Math.round(bodySize * font.ascent / font.unitsPerEm)
    + Math.round(bodySize * font.descent / font.unitsPerEm);
  let x = dp(information ? 24 : 22);
  let y = dp(10);
  let bottom = dp(balanced ? 40 : 10);

  if (receipt && !(directTap && stage === 'succeeded')) {
    x = scale(32);
    y = scale(20);
    bottom = y;
  }

  const gap = dp(stage === 'review' || directTap ? 16 : 12);
  const divider = dp(shared.dividerWidth / 2) || 1;
  const dividerMargin = dp(shared.dividerMargin / 2);
  const separator = dividerMargin * 2 + divider;
  const qrColumn = dp(shared.helpWidth / 2);
  const columnsWidth = Math.round(geometry.expandedWidth) - 2 * x;
  const endInset = sectioned && !centered && !singleDivider ? dividerMargin : 0;
  const firstWeight = centered || singleDivider ? 1 : directTap || stage === 'review' ? 1.15 : shared.copyWeight / 100;
  const lastWeight = !sectioned && directTap && stage !== 'review' ? .75 : 1;
  const contentWidth = sectioned
    ? columnsWidth - (singleDivider ? separator : qrColumn + 2 * separator + endInset)
    : columnsWidth - gap;

  const px = value => `calc(var(--ms-preview-pixel) * ${value})`;
  const first = Math.trunc(contentWidth * firstWeight / (firstWeight + lastWeight));

  return Object.fromEntries(Object.entries({
    x, y, bottom, gap, separator, 'qr-column': qrColumn, 'first-column': first,
    'last-column': contentWidth - first, 'end-inset': endInset, 'label-pad': dp(3),
    'wide-label-pad': dp(5), 'button-gap': dp(5), 'row-gap': dp(6),
    'button-height': dp(Math.max(40, Math.ceil(13 * fontScale * 2.4 + 8))),
    'utility-height': dp(Math.max(36, Math.ceil(9 * fontScale * 2.4 + 8))),
    'done-height': Math.max(dp(36), Math.ceil(bodySize * 1.5 + dp(10))),
    'done-width': dp(250),
    'progress-height': dp(5), 'progress-gap': dp(8), 'progress-track': Math.max(1,dp(1)),
    'help-x': dp(8), 'help-y': dp(5), 'help-gap': dp(2),
    'help-qr': dp(directTap ? balanced ? 76 : 64 : 80),
    'receipt-qr': dp(directTap ? 64 : 80), 'qr-radius': dp(6), 'qr-padding': dp(4),
    'caption-gap': scale(8),
    'receipt-label-pad': scale(6),
    'info-button': dp(150), 'info-gap': dp(12), 'info-step-left': dp(11), 'info-step-right': dp(10),
    'info-step-header': dp(20), 'info-step-header-gap': dp(2), 'info-step-text-gap': dp(4),
    'info-title-min-height': Math.round(bodySize * 2.4),
    'return-gap': dp(6), 'return-instruction-gap': dp(4),
    'tap-footer-height': Math.round(bodySize * 2.5),
    'tap-footer-bottom': dp(10),
    'tap-footer-gap': dp(12),
    'body-line': bodyLine,
  }).map(([name, value]) => ['--nd-'+name, px(value)]));
}
