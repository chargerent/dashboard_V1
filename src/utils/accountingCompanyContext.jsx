import {createContext, useContext} from 'react';

export const AccountingCompanyContext = createContext({baseCurrency: 'USD', timezone: 'America/Phoenix'});
export const useAccountingCompany = () => useContext(AccountingCompanyContext);
export function accountingMoney(value, currency = 'USD') {
  return new Intl.NumberFormat(currency === 'CAD' ? 'en-CA' : 'en-US', {style: 'currency', currency}).format((value || 0) / 100);
}
export function useAccountingMoney() {
  const company = useAccountingCompany();
  return (value) => accountingMoney(value, company.baseCurrency);
}
