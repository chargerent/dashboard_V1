// Checkout presentation only. Coordinates and type sizes are in kiosk screen pixels.
const keyPattern = /^[a-zA-Z][a-zA-Z0-9_.:-]{0,79}$/;
const unsafeKeys = new Set(['constructor', 'prototype']);
export const CARD_PIXEL_LIMIT = 8192;
export const EXTRA_CARD_FIELD_LIMIT = 8;
export const CARD_FONT_STYLES = ['normal', 'bold', 'italic'];

function entries(value, max, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  const result = Object.entries(value);
  if (result.length > max || result.some(([key]) => !keyPattern.test(key) || unsafeKeys.has(key) || (allowed && !allowed.includes(key)))) invalid();
  return result;
}
function invalid() { throw Object.assign(new Error('Chargerent card layout settings are invalid.'),{status:400,code:'INVALID_STRIPE_UI'}); }
function integer(value, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) invalid();
}
function format(value, extra) {
  entries(value, 6, ['x','y','fontSize','style',extra ? 'locales' : 'hidden']);
  if (extra || value.x !== undefined) integer(value.x, 0, CARD_PIXEL_LIMIT);
  if (extra || value.y !== undefined) integer(value.y, 0, CARD_PIXEL_LIMIT);
  if (value.fontSize !== undefined) integer(value.fontSize, 8, 128);
  if (value.style !== undefined && !CARD_FONT_STYLES.includes(value.style)) invalid();
  if (value.hidden !== undefined && typeof value.hidden !== 'boolean') invalid();
  if (extra) {
    for (const [,text] of entries(value.locales, 3, ['en','fr','es'])) {
      // eslint-disable-next-line no-control-regex
      if (typeof text !== 'string' || text.length > 600 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) invalid();
    }
  }
}
export function validateCheckoutCardLayouts(value) {
  if (value === undefined) return;
  for (const [,card] of entries(value, 48)) {
    entries(card, 3, ['timeoutSeconds','fields','addedFields']);
    if (card.timeoutSeconds !== undefined) integer(card.timeoutSeconds, 10, 120);
    if (card.fields !== undefined) for (const [,field] of entries(card.fields, 100)) format(field, false);
    if (card.addedFields !== undefined) for (const [,field] of entries(card.addedFields, EXTRA_CARD_FIELD_LIMIT)) format(field, true);
  }
}

export function checkoutLayoutCardId(stage, pageId) {
  if (pageId) return `page:${pageId}`;
  return stage === 'touch_ready' ? 'ready' : stage;
}

export function checkoutCardTimeout(profile, card) {
  return profile.cardLayouts?.[card]?.timeoutSeconds ?? profile.screenTimeoutSeconds ?? 45;
}
