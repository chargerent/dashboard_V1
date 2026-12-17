/* eslint-env node */
// A public QR search hint. This value never grants client or financial access.
function normalizeSupportClientId(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') return null;
  const clientId = value.trim().normalize('NFC').toUpperCase();
  return !clientId || /^[\p{L}\p{N}][\p{L}\p{N} ._&'()-]{0,99}$/u.test(clientId) ? clientId : null;
}
module.exports = {normalizeSupportClientId};
