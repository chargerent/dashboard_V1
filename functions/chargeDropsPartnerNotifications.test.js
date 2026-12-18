/* eslint-env node */

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildPartnerMessage,
  createChargeDropsPartnerNotifications,
  notificationId,
} = require("./chargeDropsPartnerNotifications");

const CLIENT = {
  clientId: "HUDSON",
  regionalPartnerUid: "partner-uid",
  regionalPartnerId: "PHOENIX",
  contact: {email: "client@example.com"},
  chargedrops: {
    city: {displayName: "Phoenix"},
    location: {venueName: "The Hudson Eatery & Bar"},
  },
};

const PARTNER = {
  clientId: "PHOENIX",
  role: "partner",
  active: true,
  username: "phoenix-partner",
  contact: {name: "Pat Partner", email: "partner@example.com"},
};

function mergeObjects(left, right) {
  const output = {...left};
  for (const [key, value] of Object.entries(right || {})) {
    if (value && typeof value === "object" && !Array.isArray(value) &&
        output[key] && typeof output[key] === "object" &&
        !Array.isArray(output[key])) {
      output[key] = mergeObjects(output[key], value);
    } else {
      output[key] = value;
    }
  }
  return output;
}

function fakeDb(seed = {}) {
  const records = new Map(Object.entries(structuredClone(seed)));
  const snapshot = (id, value) => ({
    id,
    exists: value !== undefined,
    data: () => value,
  });
  const collection = (name) => ({
    doc(id) {
      const key = `${name}/${id}`;
      return {
        id,
        async get() {
          return snapshot(id, records.get(key));
        },
        async set(value, options = {}) {
          const next = options.merge ?
            mergeObjects(records.get(key) || {}, value) : value;
          records.set(key, next);
        },
      };
    },
    where(field, operator, expected) {
      assert.equal(operator, "==");
      const query = {limit() {return query;},async get() {
        const docs=[];
        for(const [key,value]of records){if(!key.startsWith(`${name}/`))continue;const actual=field.split('.').reduce((v,k)=>v?.[k],value);if(actual===expected)docs.push(snapshot(key.slice(name.length+1),value));}
        return {docs};
      }};
      return query;
    },
  });
  let queue=Promise.resolve();
  const runTransaction=(callback)=>{const result=queue.then(()=>callback({get:ref=>ref.get(),set:(ref,value,options)=>ref.set(value,options)}));queue=result.catch(()=>{});return result;};
  return {collection, records, runTransaction};
}

const admin = {
  firestore: {
    FieldValue: {
      serverTimestamp: () => "server-time",
    },
  },
};

test("builds a status-only regional-partner message", () => {
  const message = buildPartnerMessage({
    eventType: "agreement_signed",
    clientProfile: CLIENT,
    partnerProfile: PARTNER,
    dashboardBaseUrl: "https://chargerentstations.com/portal/",
  });
  assert.match(message.subject, /The Hudson.*Agreement signed/);
  assert.match(message.body, /Current stage: Agreement signed/);
  assert.doesNotMatch(message.body, /secret-password|routing number|acct_/i);
  assert.match(message.body, /standard Chargerent dashboard/);
});

test("sends once and records an idempotent audit entry", async () => {
  const db = fakeDb({"users/partner-uid": PARTNER});
  const messages = [];
  const service = createChargeDropsPartnerNotifications({
    db,
    admin,
    async sendEmail(message) {
      messages.push(message);
      return {
        accepted: [message.to],
        rejected: [],
        messageId: "message-1",
      };
    },
  });
  const input = {
    clientUid: "client-uid",
    clientProfile: CLIENT,
    eventType: "payout_complete",
    eventKey: "acct_test:complete",
    actorUid: "stripe-webhook",
  };
  const first = await service.notify(input);
  const second = await service.notify(input);
  assert.equal(first.status, "sent");
  assert.equal(second.status, "sent");
  assert.equal(second.duplicate, true);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, "partner@example.com");
  const id = notificationId(
      "client-uid",
      "payout_complete",
      "acct_test:complete",
  );
  assert.equal(
      db.records.get(`chargeDropsPartnerNotifications/${id}`).status,
      "sent",
  );
});

test("skips safely when no partner email can be resolved", async () => {
  const db = fakeDb();
  const service = createChargeDropsPartnerNotifications({
    db,
    admin,
    async sendEmail() {
      throw new Error("should not send");
    },
  });
  const result = await service.notify({
    clientUid: "client-uid",
    clientProfile: {...CLIENT, regionalPartnerUid: "missing"},
    eventType: "onboarding_started",
    eventKey: "client-uid",
  });
  assert.equal(result.status, "skipped");
  assert.equal(result.reason, "partner-email-unavailable");
});

test("skips partner email for an Ocharge LLC company-managed location", async () => {
  const db = fakeDb();
  let sends = 0;
  const service = createChargeDropsPartnerNotifications({
    db,
    admin,
    async sendEmail() {
      sends += 1;
    },
  });
  const input = {
    clientUid: "company-client-uid",
    clientProfile: {
      ...CLIENT,
      regionalPartnerUid: "",
      regionalPartnerId: "OCHARGELLC",
      regionalPartnerType: "company_managed",
    },
    eventType: "onboarding_started",
    eventKey: "company-client-uid",
  };
  const result = await service.notify(input);
  assert.equal(result.status, "skipped");
  assert.equal(result.reason, "company-managed-location");
  assert.equal(sends, 0);
  assert.equal(
      db.records.get(`chargeDropsPartnerNotifications/${result.id}`).reason,
      "company-managed-location",
  );
});

test("retries only a definitely failed audited notification", async () => {
  const db = fakeDb({
    "users/partner-uid": PARTNER,
    "users/client-uid": CLIENT,
  });
  let shouldFail = true;
  let sends = 0;
  const service = createChargeDropsPartnerNotifications({
    db,
    admin,
    async sendEmail(message) {
      sends += 1;
      if (shouldFail) {
        const error = new Error("synthetic pre-send failure");
        error.notificationBeforeSend = true;
        throw error;
      }
      return {accepted: [message.to], rejected: [], messageId: "message-2"};
    },
    logger: {error() {}},
  });
  const input = {
    clientUid: "client-uid",
    clientProfile: CLIENT,
    eventType: "agreement_ready",
    eventKey: "agreement-1",
  };
  const failed = await service.notify(input);
  assert.equal(failed.status, "failed");

  shouldFail = false;
  const retried = await service.retry({notificationId: failed.id});
  const duplicate = await service.retry({notificationId: failed.id});
  assert.equal(retried.status, "sent");
  assert.equal(duplicate.status, "sent");
  assert.equal(duplicate.duplicate, true);
  assert.equal(sends, 2);
});

const ROUTING = {enabled:true,administratorEmails:['george@charge.rent'],partnerCoAssignments:{CYNVOE:['MARKO']}};
const CYNVOE = {...PARTNER,clientId:'CYNVOE',contact:{name:'CynVoe Team',email:'support@cynvoe.com'}};
const MARKO = {...PARTNER,clientId:'MARKO',contact:{name:'Marko',email:'markyhanoosh@gmail.com'}};
const SHARED_CLIENT = {...CLIENT,role:'user',product:'chargedrops',clientId:'HONEY',regionalPartnerUid:'cyn',regionalPartnerId:'CYNVOE',password:'never-send-client-password',chargedrops:{...CLIENT.chargedrops,payout:{bankSecret:'never-send-bank-details'}}};
function stakeholderSetup(send) {
 const db=fakeDb({'systemConfig/clientOnboardingNotifications':ROUTING,'users/cyn':CYNVOE,'users/marko':MARKO,'users/partner-uid':PARTNER});const messages=[];
 const service=createChargeDropsPartnerNotifications({db,admin,logger:{error(){}},async sendEmail(message){messages.push(message);return send?send(message,messages.length):{accepted:[message.to,...(message.cc||[])],rejected:[],messageId:'id-'+messages.length};}});
 return {db,messages,service};
}
test('each milestone notifies George and both shared partners without credentials or bank data',async()=>{
 const {service,messages}=stakeholderSetup();const {EVENT_DEFINITIONS}=require('./chargeDropsPartnerNotifications');
 for(const eventType of Object.keys(EVENT_DEFINITIONS)){const result=await service.notify({clientUid:'honey',clientProfile:SHARED_CLIENT,eventType,eventKey:eventType});assert.equal(result.status,'sent');}
 assert.equal(messages.length,Object.keys(EVENT_DEFINITIONS).length);
 for(const message of messages){assert.deepEqual(new Set([message.to,...message.cc]),new Set(['support@cynvoe.com','markyhanoosh@gmail.com','george@charge.rent']));assert.doesNotMatch(message.body+message.html,/never-send|acct_|verification code:|password:/i);}
});
test('other clients notify only their assigned partners and George, including shared location assignments',async()=>{
 const {db,service}=stakeholderSetup();
 const own={...SHARED_CLIENT,regionalPartnerUid:'marko',regionalPartnerId:'MARKO'};assert.deepEqual(new Set((await service.resolveRecipients(own)).emails),new Set(['markyhanoosh@gmail.com','george@charge.rent']));
 const other={...CLIENT,clientId:'OTHER',role:'user'};assert.deepEqual(new Set((await service.resolveRecipients(other)).emails),new Set(['partner@example.com','george@charge.rent']));
 db.records.set('kiosks/station1',{stationid:'US1',info:{client:'OTHER',rep:'CYNVOE'}});db.records.set('kioskAccess/US1',{clientId:'OTHER',repIds:['PHOENIX','MARKO']});const recipients=await service.resolveRecipients(other);assert.deepEqual(new Set(recipients.emails),new Set(['partner@example.com','markyhanoosh@gmail.com','george@charge.rent']));assert.ok(!recipients.emails.includes('support@cynvoe.com'));
});
test('concurrent completion callbacks claim one event atomically',async()=>{
 const {service,messages}=stakeholderSetup();const input={clientUid:'honey',clientProfile:SHARED_CLIENT,eventType:'payout_complete',eventKey:'account:complete'};const result=await Promise.all([service.notify(input),service.notify(input)]);assert.equal(messages.length,1);assert.ok(result.some(r=>r.duplicate));
});
test('partial recipient rejection retries only the rejected mailbox',async()=>{
 const {service,messages,db}=stakeholderSetup((message,count)=>count===1?{accepted:['support@cynvoe.com','george@charge.rent'],rejected:['markyhanoosh@gmail.com'],messageId:'partial'}:{accepted:[message.to,...(message.cc||[])],rejected:[],messageId:'retry'});
 const result=await service.notify({clientUid:'honey',clientProfile:SHARED_CLIENT,eventType:'agreement_signed',eventKey:'a'});assert.equal(result.status,'failed');db.records.set('users/honey',SHARED_CLIENT);const retry=await service.retry({notificationId:result.id});assert.equal(retry.status,'sent');assert.equal(messages.length,2);assert.equal(messages[1].to,'markyhanoosh@gmail.com');assert.deepEqual(messages[1].cc,undefined);
});
test('uncertain delivery is not automatically resent and recipient duplicates are removed',async()=>{
 const {service,messages}=stakeholderSetup(()=>({accepted:[],rejected:[]}));const input={clientUid:'honey',clientProfile:SHARED_CLIENT,eventType:'location_live',eventKey:'live'};const first=await service.notify(input);assert.equal(first.status,'unknown');assert.equal((await service.notify(input)).duplicate,true);assert.equal(messages.length,1);
 const x=stakeholderSetup();x.db.records.get('systemConfig/clientOnboardingNotifications').administratorEmails.push('SUPPORT@CYNVOE.COM');const emails=(await x.service.resolveRecipients(SHARED_CLIENT)).emails;assert.equal(emails.filter(e=>e==='support@cynvoe.com').length,1);
});
test('company-managed clients notify the administrator when the global policy is enabled',async()=>{
 const {service,messages}=stakeholderSetup();const result=await service.notify({clientUid:'house',clientProfile:{...SHARED_CLIENT,regionalPartnerId:'OCHARGELLC',regionalPartnerUid:'',regionalPartnerType:'company_managed'},eventType:'payout_complete',eventKey:'a'});assert.equal(result.status,'sent');assert.equal(messages[0].to,'george@charge.rent');assert.equal(messages[0].cc,undefined);
});

test('legacy venue self-reference is not an assigned partner', async () => {
  const db = fakeDb({
    'systemConfig/clientOnboardingNotifications': {enabled:true,administratorEmails:['george@example.test']},
    'users/venue': {clientId:'VENUE',role:'user'},
    'kiosks/station': {stationid:'US0001',info:{client:'VENUE',rep:'VENUE'}},
  });
  const service=createChargeDropsPartnerNotifications({db,admin,sendEmail:async()=>{throw Error('read only')}});
  const routing=await service.resolveRecipients({clientId:'VENUE',role:'user'});
  assert.deepEqual(routing.unresolvedPartnerIds,[]);
  assert.deepEqual(routing.emails,['george@example.test']);
});

test('prepared clients stay held in direct handlers and can notify after release', async () => {
  const db=fakeDb({'users/partner-uid':PARTNER});let count=0;
  const service=createChargeDropsPartnerNotifications({db,admin,sendEmail:async message=>{count++;return{accepted:[message.to],rejected:[]}}});
  const profile={...CLIENT,chargedrops:{...CLIENT.chargedrops,onboarding:{notificationsDeferred:true}}};
  const event={clientUid:'held-client',clientProfile:profile,eventType:'agreement_ready',eventKey:'a'};
  assert.equal((await service.notify(event)).reason,'onboarding-preparation-held');assert.equal(count,0);
  profile.chargedrops.onboarding.notificationsDeferred=false;
  assert.equal((await service.notify(event)).status,'sent');assert.equal(count,1);
});

test('ownership changes cannot notify a former venues partners through stale access or alias fields', async () => {
  const db=fakeDb({
    'systemConfig/clientOnboardingNotifications':{enabled:true,administratorEmails:['george@example.test']},
    'users/partner-uid':PARTNER,
    'users/former-partner':{clientId:'FORMER',role:'partner',contact:{email:'former@example.test'}},
    'kiosks/current':{stationid:'US1',info:{client:'CLIENT',rep:'PHOENIX'}},
    'kioskAccess/US1':{clientId:'FORMERCLIENT',repIds:['FORMER']},
    'kiosks/former':{stationid:'US2',info:{client:'SOMEONEELSE',clientId:'CLIENT',rep:'FORMER'}},
  });
  const service=createChargeDropsPartnerNotifications({db,admin,sendEmail:async()=>{throw Error('read only')}});
  const routing=await service.resolveRecipients({clientId:'CLIENT',role:'user'});
  assert.deepEqual(new Set(routing.emails),new Set(['partner@example.com','george@example.test']));
});
