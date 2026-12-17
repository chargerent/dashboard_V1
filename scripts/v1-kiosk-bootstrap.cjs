'use strict';
const START = 'v1_profile_bootstrap_start_v1', CHECK = 'v1_profile_bootstrap_check_v1', ACK = 'v1_profile_bootstrap_ack_v1';
const checkSource = `
const kiosk = global.get('kiosk') || {}, ui = kiosk.ui || {}, expected = ui.profileBootstrap;
if (!kiosk.stationid || !kiosk.provisionid) return null;
if (!expected?.attemptId) return [null, {topic:'req/' + kiosk.stationid + '/v1-bootstrap',qos:1,retain:false,payload:{stationid:kiosk.stationid,provisionid:kiosk.provisionid,clientId:kiosk.info?.client,attemptId:''}}];
const languageData = ui.languages, locales = Object.keys(languageData?.locales || {});
const valid = languageData?.schemaVersion === 2 && locales.length && locales.every(code => languageData.locales[code]?.screens?.start) && languageData.locales[expected.defaultLocale]?.screens?.start;
const request = {topic: 'req/' + kiosk.stationid + '/v1-bootstrap', qos: 1, retain: false, payload: {stationid:kiosk.stationid, provisionid:kiosk.provisionid, clientId:kiosk.info?.client, attemptId:expected.attemptId}};
if (!valid || ui.profileId !== expected.profileId || Number(ui.profileVersion) !== expected.profileVersion) {
  node.status({fill:'yellow',shape:'ring',text:'requesting client profile and languages'});
  return [null, request];
}
const loaded = global.get('languages');
const same = JSON.stringify(loaded) === JSON.stringify(languageData);
const complete = global.get('v1BootstrapCompleted');
if (!msg.v1Startup && same && complete?.attemptId === expected.attemptId && global.get('selectedlanguage')?.screens?.start) {
  return msg.requestId === expected.attemptId ? [null, {topic:'ack/' + kiosk.stationid + '/v1-bootstrap',qos:1,retain:false,payload:complete}] : null;
}
global.set('languages', JSON.parse(JSON.stringify(languageData)));
global.set('language', expected.defaultLocale);
global.set('uiProfileId', ui.profileId); global.set('uiProfileVersion', Number(ui.profileVersion)); global.set('uiProfileHash', expected.profileHash);
global.set('v1BootstrapCompleted', null);
global.set('v1BootstrapPending', {attemptId:expected.attemptId, startedAt:Date.now()});
node.status({fill:'blue',shape:'dot',text:'initializing client screen'});
return [{v1BootstrapAttempt:expected.attemptId, languageCode:expected.defaultLocale, pricingTarget:'start', kiosk, payload:languageData}, null];
`;
const ackSource = `
const kiosk = global.get('kiosk') || {}, ui = kiosk.ui || {}, expected = ui.profileBootstrap;
const pending = global.get('v1BootstrapPending');
if (!expected?.attemptId || pending?.attemptId !== expected.attemptId || msg.v1BootstrapAttempt !== expected.attemptId) return null;
const languages = global.get('languages'), selected = global.get('selectedlanguage');
const locales = Object.keys(languages?.locales || {});
const valid = ui.profileId === expected.profileId && Number(ui.profileVersion) === expected.profileVersion &&
  languages?.schemaVersion === 2 && JSON.stringify(languages) === JSON.stringify(ui.languages) &&
  expected.locales.every(code => languages.locales?.[code]?.screens?.start) &&
  selected?.screens?.start && selected.meta?.code === expected.defaultLocale &&
  msg.uiLanguageValid === true && msg.pricingValid === true && msg.view?.screen === 'start';
if (!valid) {
  node.status({fill:'red',shape:'ring',text:'screen initialization incomplete'});
  return {topic:'ack/' + kiosk.stationid + '/v1-bootstrap',qos:1,retain:false,payload:{stationid:kiosk.stationid,provisionid:kiosk.provisionid,attemptId:expected.attemptId,status:'error',error:'Screen renderer did not validate the profile, languages and pricing'}};
}
const ack = {...expected, stationid:kiosk.stationid,provisionid:kiosk.provisionid,clientId:kiosk.info?.client,status:'ready',languagesLoaded:true,screenInitialized:true,schemaVersion:2,locales,defaultLocale:expected.defaultLocale,acknowledgedAt:new Date().toISOString(),startupCheckVersion:1};
global.set('v1BootstrapCompleted', ack); global.set('v1BootstrapPending', null);
node.status({fill:'green',shape:'dot',text:expected.profileId + ' v' + expected.profileVersion + ' ready'});
return {topic:'ack/' + kiosk.stationid + '/v1-bootstrap',qos:1,retain:false,payload:ack};
`;
function patchKioskFlows(input) {
  const flows = JSON.parse(JSON.stringify(input)), by = new Map(flows.map(n => [n.id, n]));
  const change = by.get('1be654ec.c9af3b'), start = by.get('c8a13f129b44d004'), renderer = by.get('c8a13f129b44d006');
  const broker = flows.find(n => n.type === 'mqtt-broker' && (n.id === '8597d2b7.ba618' || n.name === 'Mosquito Broker'));
  if (!change || !start || !renderer || !broker || !by.has('ui_global_language_resolver_fn') || !renderer.func?.includes('msg.pricingValid')) throw Error('V1 flow does not support the current schema-v2 screen renderer; update its base flow first');
  const z = change.z;
  const nodes = [
    {id:START,type:'inject',z,name:'Check client screen profile on startup',props:[{p:'v1Startup',v:'true',vt:'bool'}],repeat:'',once:true,onceDelay:'8',x:220,y:3300,wires:[[CHECK]]},
    {id:'v1_profile_bootstrap_retry_v1',type:'inject',z,name:'Retry incomplete client screen setup',props:[{p:'payload'}],repeat:'60',once:false,onceDelay:'',x:220,y:3340,wires:[[CHECK]]},
    {id:CHECK,type:'function',z,name:'Restore client profile + initialize languages',func:checkSource,outputs:2,noerr:0,initialize:'',finalize:'',libs:[],x:580,y:3300,wires:[['v1_profile_bootstrap_start_link_v1','v1_profile_bootstrap_init_link_v1'],['v1_profile_bootstrap_mqtt_v1']]},
    {id:'v1_profile_bootstrap_init_link_v1',type:'link out',z,name:'Load client start UI',mode:'link',links:['79d98e4bec5870ef'],x:845,y:3260,wires:[]},
    {id:'v1_profile_bootstrap_start_link_v1',type:'link out',z,name:'Initialize canonical start screen',mode:'link',links:['v1_profile_bootstrap_start_in_v1'],x:845,y:3300,wires:[]},
    {id:'v1_profile_bootstrap_start_in_v1',type:'link in',z:start.z,name:'Client bootstrap start screen',links:['v1_profile_bootstrap_start_link_v1'],x:150,y:3340,wires:[[start.id]]},
    {id:ACK,type:'function',z:renderer.z,name:'Acknowledge validated client screen initialization',func:ackSource,outputs:1,noerr:0,initialize:'',finalize:'',libs:[],x:700,y:3380,wires:[['v1_profile_bootstrap_ack_mqtt_v1']]},
    {id:'v1_profile_bootstrap_ack_mqtt_v1',type:'mqtt out',z:renderer.z,name:'Report validated client screen',topic:'',qos:'1',retain:'false',broker:broker.id,x:1090,y:3420,wires:[]},
    {id:'v1_profile_bootstrap_mqtt_v1',type:'mqtt out',z,name:'Client bootstrap requests and acknowledgements',topic:'',qos:'1',retain:'false',broker:broker.id,x:1090,y:3380,wires:[]},
  ];
  for (const n of nodes) {const index=flows.findIndex(x=>x.id===n.id);if(index<0)flows.push(n);else flows[index]=n;}
  const init = by.get('79d98e4bec5870ef');
  if (!init) throw Error('V1 screen initialization link is missing');
  init.links ||= []; if (!init.links.includes('v1_profile_bootstrap_init_link_v1')) init.links.push('v1_profile_bootstrap_init_link_v1');
  change.wires ||= [[]]; if (!change.wires[0].includes(CHECK)) change.wires[0].push(CHECK);
  renderer.wires ||= [[]]; if (!renderer.wires[0].includes(ACK)) renderer.wires[0].push(ACK);
  return flows;
}
module.exports = {patchKioskFlows, checkSource, ackSource, START, CHECK, ACK};
