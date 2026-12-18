export const hardwareNumbers = [
  {name:'boardCount',label:'Board count',min:1,max:12},
  {name:'slotsPerBoard',label:'Slots per board',min:1,max:48},
  {name:'power',label:'Dispense power level (%)',min:0,max:100},
  {name:'volume',label:'Volume (%)',min:0,max:100},
  {name:'port',label:'Port',min:1,max:65535},
  {name:'quarantineTime',label:'Quarantine time',min:0,max:9999},
];

export const hardwareChoices = [
  {name:'audio',label:'Audio',options:['on','off']},
  {name:'screen',label:'Screen size',options:['7','10','16','21','24','32','49','NO SCREEN']},
  {name:'hrate',label:'Heartbeat interval',options:['20','40','60']},
  {name:'quarantineUnit',label:'Quarantine unit',options:['min','hours','days']},
  {name:'gatewayoptions',label:'Payment mode',options:['FULLPRICE','INITIALPRICE'],labels:{FULLPRICE:'Full price',INITIALPRICE:'Initial price'}},
];

export const hardwareText = [
  {name:'modversion',label:'Module version'},
  {name:'server',label:'Server'},
];

export const pricingFields = [
  {name:'authamount',label:'Authorization amount',min:0,max:10000,step:0.01},
  {name:'dailyprice',label:'Daily price',min:0,max:10000,step:0.01},
  {name:'hourlyprice',label:'Hourly price',min:0.01,max:10000,step:0.01},
  {name:'buyprice',label:'Non-return charge',min:0,max:10000,step:0.01},
  {name:'leaseamount',label:'Lease amount',min:0,max:10000,step:0.01},
  {name:'initialperiod',label:'Initial period (hours)',min:1,max:720,step:1},
  {name:'overdue',label:'Rental limit (days)',min:1,max:365,step:1},
  {name:'taxrate',label:'Tax rate (%)',min:0,max:100,step:0.01},
];

export const serialPorts = {besiter:['/dev/ttySMT7','/dev/ttyS7'],lita:['/dev/ttyS1','/dev/ttyS0']};
