// Keep aligned with functions/accountingAccess.js; the backend enforces this policy.
export const ACCOUNTING_ADMIN_UID = 'yfVaQAuxjhWPzXQhnNYGkxA4qPB3';
export function canAccessAccounting(user) {
  return (user?.uid === ACCOUNTING_ADMIN_UID && user?.isAdmin === true && String(user?.username || '').trim().toLowerCase() === 'chargerent') || (user?.uid === 'pJb85a6E9abAHreluabMAgwwazA3' && String(user?.username || '').trim().toLowerCase() === 'wade');
}
