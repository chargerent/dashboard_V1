import test from 'node:test';import assert from 'node:assert/strict';
import {groupRentalActivity, summarizeRental, validDispense, rentalEventLabel, activityMillis, isReaderStandby, latestConfirmedRental} from '../src/utils/activityRentalSummary.js';
import {normalizeKioskData} from '../src/utils/helpers.js';
const uuid='2f6588dd-e785-4a66-87f9-767804c0c45b',pi='pi_payment';
const event=(id,state,extra={})=>({id,stationId:'US8010',category:'interaction',type:'checkout_state_changed',source:'android',transactionId:uuid,occurredAt:`2026-10-18T15:49:${String(id).padStart(2,'0')}.000Z`,severity:'info',details:{localState:state,sequence:Number(id)},...extra});
const rented={id:pi,localTransactionId:uuid,rentalStationid:'US8010',status:'rented',rentalTime:'2026-10-18T15:49:20Z',rentalModuleid:'module',rentalSlotid:5,chargerid:'45705586',vendState:'dispensed',vendConfirmationSource:'local_correlated_ack_and_absence',vendAttempts:[{status:'succeeded',chargerId:'45705586'}],gatewayoptions:'FULLPRICE',currency:'usd',amountCents:100,paymentResolution:'authorized',totalCharged:0};
test('native, Stripe, rental and return identities produce one entry with every state',()=>{
 const events=[event(1,'creating'),event(2,'dispense_succeeded'),event(3,'', {type:'charger_rented',transactionId:pi,details:{localTransactionId:uuid,rentalId:pi}}),event(4,'', {type:'charger_returned',transactionId:pi,interactionKind:'return',details:{localTransactionId:uuid,rentalId:pi}})];
 const groups=groupRentalActivity(events,events,{[pi]:rented});assert.equal(groups.length,1);assert.equal(groups[0].events.length,4);assert.equal(groups[0].rentalRecord.id,pi);
});
test('identical transaction text at different stations never merges',()=>assert.equal(groupRentalActivity([event(1,'creating'),event(2,'creating',{stationId:'US8011'})]).length,2));
test('a verified release is an active rental, with a $1 hold and $0 charged',()=>{
 const s=summarizeRental([event(2,'dispense_succeeded')],rented);assert.equal(s.label,'Rented — awaiting return');assert.equal(s.physical.confirmed,true);assert.equal(s.payment.heldCents,100);assert.equal(s.payment.chargedCents,0);assert.equal(s.reference,'7804C0C45B');
});
test('controller acknowledgement alone never becomes a valid dispense',()=>{
 assert.equal(validDispense(null,[event(1,'dispense_acknowledged')]).confirmed,false);
 assert.equal(validDispense({...rented,vendConfirmationSource:'unknown',rentalEvents:[]},[]).confirmed,false);
 assert.equal(validDispense({status:'rented',rentalEvents:[{eventtype:'vend_succeeded',occurredat:'2026-10-18'}]},[]).confirmed,false);
});
test('returned and released hold amounts come from the confirmed settlement, not computed rental fees',()=>{
 const r={...rented,status:'returned',returnTime:'2026-10-18T15:49:30Z',paymentResolution:'released',totalCharged:55,paymentSettlement:{status:'completed',finalChargeCents:0,releasedCents:100,refundCents:0}};
 const s=summarizeRental([],r);assert.equal(s.label,'Returned');assert.equal(s.payment.chargedCents,0);assert.equal(s.payment.releasedCents,100);assert.equal(s.physical.confirmed,true);
});
test('pending settlement does not turn a calculated amount into a confirmed charge',()=>{
 const s=summarizeRental([],{...rented,status:'returned',returnTime:'2026-10-18T15:49:30Z',paymentResolution:'pending',totalCharged:55});assert.equal(s.payment.chargedCents,null);assert.equal(s.payment.pending,true);
});
test('refund and release are separate amounts',()=>{
 const s=summarizeRental([],{...rented,status:'returned',returnTime:'2026-10-18',paymentSettlement:{status:'completed',finalChargeCents:200,refundCents:100,releasedCents:0}});assert.equal(s.payment.chargedCents,200);assert.equal(s.payment.refundedCents,100);assert.equal(s.payment.releasedCents,0);
});
test('normalization preserves diagnostics, and idle reader preparation is ready rather than a rental',()=>{
 const raw={stationid:'US8010',hardware:{checkoutExecution:'local'},localCheckout:{transactionId:uuid,currentValue:'waiting_for_input'},localController:{idleCardCollection:true},localHeartbeatAt:'2026-10-18T15:49:00Z',modules:[]};
 const normalized=normalizeKioskData([raw])[0];assert.deepEqual(normalized.localCheckout,raw.localCheckout);assert.deepEqual(normalized.localController,raw.localController);assert.equal(normalized.localHeartbeatAt,raw.localHeartbeatAt);
 const s=summarizeRental([event(1,'waiting_for_input')],null,normalized);assert.equal(s.label,'Ready — waiting for a card');assert.equal(s.physical.confirmed,false);
});
test('unknown money is pending, and numeric strings are not accepted as confirmed cents',()=>{
 const s=summarizeRental([],{...rented,paymentResolution:'pending',status:'returned',returnTime:'2026-10-18',paymentSettlement:{status:'completed',finalChargeCents:'0',releasedCents:100}});assert.equal(s.payment.chargedCents,null);assert.equal(s.payment.releasedCents,null);
});
test('older Rental paid labels are corrected for authorization-only rentals',()=>assert.equal(rentalEventLabel({type:'rental_paid'},rented),'Card hold authorized'));
test('a recovered interrupted checkout retains its failure details',()=>{
 const events=[event(1,'failed',{type:'checkout_failed',severity:'error',details:{localState:'failed',failure:{code:'APP_RESTART_DURING_CHECKOUT'}}}),event(2,'payment_voided')];const s=summarizeRental(events,null);assert.equal(s.label,'Recovered');assert.equal(s.failure.code,'APP_RESTART_DURING_CHECKOUT');
});
test('an old completed return marker cannot hide confirmed payment settlement totals',()=>{
 const s=summarizeRental([],{...rented,status:'returned',returnTime:'2026-10-19',paymentResolution:'released',
 stripeReturnSettlement:{status:'completed',reason:'local_owner'},paymentSettlement:{status:'completed',finalChargeCents:0,releasedCents:100,refundCents:0}});
 assert.equal(s.payment.chargedCents,0);assert.equal(s.payment.releasedCents,100);assert.equal(s.payment.pending,false);
});
test('state duration handles Firestore Timestamp objects',()=>{
 const date=Date.parse('2026-10-19T00:00:00Z');assert.equal(activityMillis({toMillis:()=>date,toDate:()=>new Date(date)}),date);
});
test('standby requires an unused waiting reader and never hides a financial result or failure',()=>{
 const kiosk={localController:{idleCardCollection:true},localCheckout:{transactionId:uuid,currentValue:'waiting_for_input',details:{money:'pending'}}};
 assert.equal(isReaderStandby(kiosk),true);
 for(const patch of [{currentValue:'processing'},{currentValue:'dispensing'},{details:{money:'authorized'}},{details:{failure:{code:'READER_ERROR'}}}])
  assert.equal(isReaderStandby({...kiosk,localCheckout:{...kiosk.localCheckout,...patch}}),false);
 assert.equal(isReaderStandby({...kiosk,localController:{idleCardCollection:false}}),false);
 assert.equal(summarizeRental([event(1,'waiting_for_input')],null,kiosk).idle,true);
 assert.equal(summarizeRental([event(1,'processing'),event(2,'waiting_for_input')],null,kiosk).idle,false);
 assert.equal(summarizeRental([event(1,'approved')],null,kiosk).idle,false);
 assert.equal(summarizeRental([event(1,'waiting_for_input')],rented,kiosk).idle,false);
 const reporting=event(2,'reporting_failed',{severity:'error',details:{localState:'reporting_failed',failure:{stage:'backend_reporting',code:'UnknownHostException'}}});
 const standby=summarizeRental([event(1,'waiting_for_input'),reporting],null,kiosk);
 assert.equal(standby.idle,true);assert.equal(standby.label,'Ready — waiting for a card');assert.equal(standby.failure.code,'UnknownHostException');
});
test('latest customer reference comes from the most recent confirmed dispense rather than a waiting session or older return',()=>{
 const next='cc41e7f4-dfea-4ffc-aaf7-0ccfeeb61613',actual='ddeb159a-e389-4dff-ac75-a58fe9ab585c';
 const groups=[{type:'interaction',key:'waiting',occurredAt:9999999999999,events:[event(3,'waiting_for_input',{transactionId:next})]},
 {type:'interaction',key:'older-return',occurredAt:9999999999999,events:[event(4,'return_recorded')],rentalRecord:{...rented,status:'returned',rentalTime:'2026-10-18T15:00:00Z'}},
 {type:'interaction',key:'actual',occurredAt:1,events:[event(5,'dispense_succeeded',{transactionId:actual,occurredAt:'2026-10-18T16:52:56Z'})]}];
 const latest=latestConfirmedRental(groups);assert.equal(latest.key,'actual');assert.equal(latest.summary.reference,'8FE9AB585C');
 assert.equal(latestConfirmedRental(groups.slice(0,1)),null);
});

test('reserved customer references override the UUID ending in rental records and state events', () => {
  assert.equal(summarizeRental([], {...rented, customerReference:'R1234567'}).reference, 'R1234567');
  assert.equal(summarizeRental([event(2,'dispense_succeeded',{details:{customerReference:'R1234568'}})], null).reference,'R1234568');
  assert.equal(summarizeRental([], rented).reference, '7804C0C45B');
});
