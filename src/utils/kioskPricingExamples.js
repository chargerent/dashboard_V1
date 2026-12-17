import {calculateRateArray} from './kioskPricing.js';

const samples = {authamount: 2, dailyprice: 5, buyprice: 30, leaseamount: 100, initialperiod: 3, overdue: 4, taxrate: 7};
const round = value => Number(value.toFixed(2));
const hourLabel = hours => `${Number(hours.toFixed(2))}h`;

// Examples follow the saved tier boundaries and V2 return-charge calculation.
// Sample values explain blank inputs without changing the form or saved rates.
export function pricingStructureExample(pricing = {}, text = pricing.text, hardware = {}, mobileCheckout = {}) {
  const sampleFields = [];
  const hourly = text === 'PURCHASE - HOURLY';
  const values = Object.fromEntries(Object.entries({...samples, ...(hourly ? {hourlyprice:3} : {})}).map(([key, fallback]) => {
    const raw = pricing[key], value = Number(raw);
    const missing = raw == null || raw === '' || !Number.isFinite(value) || value < 0;
    if (missing) sampleFields.push(key);
    return [key, missing ? fallback : value];
  }));
  const symbol = pricing.symbol || (pricing.currency === 'EUR' ? '€' : '$');
  const money = amount => `${symbol}${amount.toFixed(2)}`;
  const p = {...pricing, ...values, text};
  const rates = calculateRateArray(p);
  const validRates = rates.length > 0 && rates.every((tier, index) => Number.isFinite(tier.time) && tier.time >= 0 &&
    Number.isFinite(tier.price) && (index === 0 || tier.time > rates[index - 1].time));
  const comp = text === 'EVENT - COMP';
  const event = ['EVENT - SIMPLE', 'EVENT - COMP'].includes(text);
  const mixedPurchase = ['PURCHASE - MIXED DAILY', 'PURCHASE - MIXED DAY'].includes(text);
  const singleDay = ['PURCHASE SIMPLE 24 HRS', 'PURCHASE - MIXED DAY'].includes(text);
  const mixedLease = text === 'LEASE - MIXED DAILY';
  const A = money(p.authamount), D = money(p.dailyprice), B = money(p.buyprice), I = hourLabel(p.initialperiod);
  const withTax = amount => round(amount * (1 + p.taxrate / 100));
  const charge = hours => {
    if (!validRates) return null;
    const minutes = Math.floor(hours * 60);
    const tier = rates.find(value => minutes <= value.time);
    const subtotal = comp ? 0 : tier ? tier.price : p.buyprice;
    return {subtotal, total: withTax(subtotal)};
  };
  let rules;
  switch (text) {
  case 'PURCHASE - HOURLY': rules = [`Hourly Price: ${money(p.hourlyprice)} for each started hour.`, `Rental totals stop at Buy Price: ${B}.`, `Buy Price also applies if unreturned by day ${p.overdue}.`]; break;
  case 'PURCHASE - SIMPLE DAILY': rules = [`Daily Price: ${D} × each 24h tier, up to ${p.overdue} days.`, 'The first 24h is priced; I. Period is unused.', `Buy Price: ${B} if unreturned by day ${p.overdue}.`]; break;
  case 'PURCHASE - MIXED DAILY': rules = [`Auth Amount + I. Period: ${A} for the first ${I}.`, `Then Daily Price: ${D} × the elapsed daily tier, up to ${p.overdue} days.`, `Buy Price: ${B} if unreturned by day ${p.overdue}.`]; break;
  case 'PURCHASE SIMPLE 24 HRS': rules = [`Daily Price: ${D} covers the first 24h.`, `Buy Price: ${B} for a return after 24h.`, 'No second daily tier; I. Period does not change this plan.']; break;
  case 'PURCHASE - MIXED DAY': rules = [`Auth Amount + I. Period: ${A} for the first ${I}.`, `Daily Price: ${D} after ${I}, through 24h.`, `Buy Price: ${B} after 24h; no repeating daily tiers.`]; break;
  case 'LEASE - SIMPLE DAILY': rules = ['First 24h: no rental charge.', `Then Daily Price: ${D} per additional 24h tier, up to day ${p.overdue}.`, `Buy Price: ${B} if unreturned by day ${p.overdue}.`]; break;
  case 'LEASE - MIXED DAILY': rules = [`I. Period: the first ${I} is free.`, `Then Daily Price: ${D} × the elapsed daily tier, up to ${p.overdue} days.`, `Buy Price: ${B} if unreturned by day ${p.overdue}.`]; break;
  case 'EVENT - SIMPLE': rules = ['Guest instruction: return by end of day.', `Billing: first 24h free, then ${D} per daily tier.`, `Buy Price: ${B} if unreturned by day ${p.overdue}.`]; break;
  case 'EVENT - COMP': rules = ['Card authorization is released.', 'Daily Price and Buy Price are retained but not collected.', `Returned late or unreturned after ${p.overdue} days: ${money(0)}.`]; break;
  default: rules = ['Choose a pricing structure to see how its charges work.'];
  }
  const times = hourly ? [0.5, 1.5, Math.max(2, Math.ceil(p.buyprice / p.hourlyprice) + 1)] : singleDay ? text === 'PURCHASE - MIXED DAY' ? [1, 12, 25] : [1, 24, 25] :
    text === 'EVENT - SIMPLE' ? [12, 30, 54] : comp ? [1, Math.max(1, p.overdue) * 24 - 1, Math.max(1, p.overdue) * 24 + 1] :
      ['PURCHASE - SIMPLE DAILY', 'LEASE - SIMPLE DAILY'].includes(text) ? [1, 30, 54] : [1, 12, 30];
  const returns = times.map(hours => {
    const result = charge(hours);
    return {hours, label: hourLabel(hours), ...result, display: result ? money(result.total) : 'Check tier settings'};
  });
  const option = String(hardware.gatewayoptions || hardware.gatewayOptions || '').toUpperCase();
  const localEvent = event && hardware.checkoutExecution === 'local' && hardware.billingOwner === 'local_station_v1';
  const configuredMobileHold = mobileCheckout.authorizationSource === 'dashboard_authamount';
  const paymentHelp = configuredMobileHold && option === 'FULLPRICE' ? `Mobile checkout uses Auth Amount: a ${A} temporary card hold. Final rental charges follow the saved tiers, up to Buy Price (${B}).` : option === 'FULLPRICE' ? `FULL uses Buy Price: a ${B} temporary card hold. ${comp ? 'Event Comp releases it with no charge.' : 'The final rental charge is collected and the unused hold is released.'}` :
    option === 'INITIALPRICE' ? `INITIAL uses Auth Amount: ${A} ${localEvent ? 'as a temporary card hold' : 'charged upfront'}. ${comp ? 'Event Comp settles at zero.' : localEvent ? 'Only the final rental charge is collected.' : 'Settlement collects or refunds the difference from the final rental charge.'}` :
      `INITIAL uses Auth Amount (${A}); FULL uses Buy Price (${B}). ${option ? 'This payment mode uses its terminal-specific flow.' : 'Choose a payment mode above.'}`;
  const taxBase = comp ? 0 : rates.find(tier => tier.price > 0)?.price ?? p.buyprice;
  const taxTotal = withTax(taxBase);
  const fields = {
    authamount: configuredMobileHold ? `${A}: temporary mobile-checkout authorization. Rental fees follow the saved rate tiers.` : `${A}: used by INITIAL checkout.${mixedPurchase ? ` Also the rental price for the first ${I}.` : ' It does not set the daily rental tier.'}${comp ? ' Event Comp collects no final charge.' : ''}`,
    dailyprice: comp ? `${D} is saved, but Event Comp collects ${money(0)}.` :
      singleDay ? `${D} is the single daily tier through 24h. After it ends, Buy Price (${B}) applies.` :
        text === 'PURCHASE - SIMPLE DAILY' ? `${D} × the daily tier number, up to ${p.overdue} days. These are total prices before tax.` :
          mixedPurchase || mixedLease ? `${D} × the elapsed daily tier after the initial period, up to ${p.overdue} days. This replaces the initial tier price; it is not added on top.` :
            `After the first free 24h, each additional daily tier adds ${D}, until the configured tier limit.`,
    buyprice: comp ? `${B} is retained, but Event Comp charges ${money(0)} even if the charger is not returned.` :
      `${B} + ${p.taxrate}% tax = ${money(withTax(p.buyprice))} if unreturned by day ${p.overdue}.${singleDay ? ' A return after the final 24h tier also uses Buy Price.' : ' A return beyond the last tier also uses Buy Price.'}`,
    leaseamount: `${money(p.leaseamount)} is the station lease amount for lease revenue and commission reporting. It is not added to a guest’s rental charge.`,
    taxrate: `${money(taxBase)} + ${p.taxrate}% (${money(round(taxTotal - taxBase))}) = ${money(taxTotal)} final charge.${comp ? ' Event Comp settles at zero, so tax is zero.' : ''}`,
    initialperiod: mixedPurchase ? `${I}: a return within this period costs Auth Amount (${A}) before tax; the next tier uses Daily Price (${D}).` :
      mixedLease ? `${I} free; after this period the next tier is Daily Price (${D}) before tax.` :
        `${I} is saved but does not change this structure.${comp ? ' Event Comp has no final charge.' : ' This plan uses a fixed first 24h tier.'}`,
    overdue: comp ? `${p.overdue} days: Event Comp still settles at ${money(0)} if the charger is unreturned.` :
      `${p.overdue} days = ${p.overdue * 24}h. If unreturned by then, Buy Price (${B}) applies before tax.${singleDay ? ' This does not extend the plan’s single 24h pricing tier.' : ''}`,
  };
  if (hourly) {
    fields.hourlyprice = `${money(p.hourlyprice)} per started hour, capped at Buy Price (${B}). Auth Amount changes only the payment authorization.`;
    fields.dailyprice = 'Saved for compatibility; this hourly structure uses Hourly Price and Buy Price.';
    fields.initialperiod = 'Saved for compatibility; this hourly structure uses one-hour tiers.';
  }
  const paymentSample = sampleFields.includes(option === 'FULLPRICE' ? 'buyprice' : 'authamount');
  return {rules, returns, fields, paymentHelp: `${paymentSample ? 'Sample' : 'Example'}: ${paymentHelp}`, sampleFields, validRates, taxrate: p.taxrate};
}
