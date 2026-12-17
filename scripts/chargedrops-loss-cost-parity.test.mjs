import test from 'node:test';import assert from 'node:assert/strict';import{createRequire}from'node:module';import{rentalRevenueBasis as browserBasis}from'../src/utils/chargeDropsRevenue.js';
const require=createRequire(import.meta.url);const{rentalRevenueBasis:serverBasis}=require('../functions/chargeDropsRevenue.js');
test('portal and server agree on actual captured revenue, refunds, taxes and charger cost',()=>{
 for(const rental of [{status:'purchased',totalCharged:35},{status:'returned',returnTime:'2026-12-17T00:00:00Z',totalCharged:3,paymentAmountCents:3500,paymentSettlement:{status:'completed',finalChargeCents:300,refundCents:0}},{status:'purchased',refundAmount:'full',paymentAmountCents:3500,paymentSettlement:{status:'completed',finalChargeCents:0,refundCents:3500}},{status:'rented',paymentAmountCents:3500,paymentSettlement:{status:'pending'}}]){
  const server=serverBasis(rental,{deductMissingChargers:true}),client=browserBasis(rental);assert.equal(client.gross*100,server.grossCents);assert.equal(client.refunds*100,server.refundCents);assert.equal(client.taxes*100,server.taxCents);assert.equal(client.missingChargerCost*100,server.missingChargerCostCents);
 }
});

test('portal recovers the whole USD 18 cost from pooled revenue and counts each missing asset once',async()=>{
 const {aggregateChargeDropsRevenue}=await import('../src/utils/chargeDropsRevenue.js');
 const result=aggregateChargeDropsRevenue([{id:'a',chargerid:'bank',status:'purchased',totalCharged:5},{id:'duplicate',chargerid:'bank',status:'purchased',totalCharged:5},{id:'returned',status:'returned',returnTime:'2026-12-17T00:00:00Z',totalCharged:100}]);
 assert.equal(result.missingChargerCost,18);assert.equal(result.qualifying,92);
});
