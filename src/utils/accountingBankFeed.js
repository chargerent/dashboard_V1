let sdkPromise;
export function loadBankStripe() {
  if (window.Stripe) return Promise.resolve(window.Stripe);
  if (!sdkPromise) sdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script'); script.src = 'https://js.stripe.com/v3/'; script.async = true;
    script.onload = () => window.Stripe ? resolve(window.Stripe) : reject(new Error('Stripe bank sign-in could not load.'));
    script.onerror = () => {sdkPromise = null; script.remove(); reject(new Error('Stripe bank sign-in could not load. Please try again.'));};
    document.head.append(script);
  });
  return sdkPromise;
}
export const bankSessionKey = 'chargerent-accounting-bank-session';
export function isBankReturn() { return typeof window !== 'undefined' && new URL(window.location.href).searchParams.get('bankReturn') === '1'; }
export function bankSyncStart(workspace, bankAccountId) {
  const bank = workspace.bankAccounts.find((item) => item.id === bankAccountId);
  return [bank?.openingDate, bank?.reconciledThrough, ...workspace.bankTransactions.filter((row) => row.bankAccountId === bankAccountId).map((row) => row.postedDate)].filter(Boolean).sort().at(-1) || '';
}
