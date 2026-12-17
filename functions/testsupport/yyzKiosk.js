'use strict';
// Read-only YYZ audit, December 17, 2026: all eight CK48s have these rates.
// Test/design data only; production always resolves the current station offer.
const yyzKiosk = (stationid = 'CA8000', provisionid = 'fixture-ca') => ({
  stationid, provisionid, active: true, enabled: true,
  info: {client: 'SDI', country: 'CA', location: 'YYZ', place: stationid === 'CA8000' ? 'GATE D31' : 'GATE D24'},
  hardware: {type: 'CK48', gateway: 'STRIPE', gatewayoptions: 'FULLPRICE'},
  pricing: {profile: 'OCHARGELLC', text: 'LEASE - SIMPLE DAILY', kioskmode: 'LEASE', currency: 'CAN', symbol: '$',
    authamount: 35, buyprice: 35, dailyprice: 35, initialperiod: 24, overdue: 1, taxrate: 0,
    webapp: true, mobileapp: true, checkoutMethods: ['qr'], qrCheckout: true, cardCheckout: false,
    rate: [{time: 1440, price: 0}]},
  mobileCheckout: {enabled: false, cables: ['micro_usb', 'usb_c', 'lightning']}, modules: [],
});
module.exports = {yyzKiosk};
