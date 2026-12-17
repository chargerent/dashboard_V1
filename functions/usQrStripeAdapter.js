'use strict';

// Present a PaymentIntent to the proven rental state machine as a payment
// session. Unlike hosted Checkout, Elements need not require an email when the
// owner has disabled the pre-payment customer form.
function createUsQrStripeAdapter(stripe) {
  function session(intent) {
    const id = intent.metadata?.chargerent_mobile_checkout;
    if (!/^pi_[A-Za-z0-9]+$/.test(intent.id || '') || !/^[a-f0-9-]{36}$/.test(id || '')) throw new Error('us-payment-identity');
    return {id:intent.id, client_reference_id:id, metadata:{chargerent_mobile_checkout:id}, livemode:intent.livemode,
      status:intent.status==='canceled'?'expired':['requires_capture','succeeded'].includes(intent.status)?'complete':'open',
      ui_mode:'elements', client_secret:intent.client_secret, customer_email:intent.receipt_email || null, payment_intent:intent};
  }
  return {accounts:stripe.accounts, customers:stripe.customers, paymentIntents:stripe.paymentIntents,
    paymentMethods:stripe.paymentMethods, refunds:stripe.refunds,
    checkout:{sessions:{
      async create(params, options) {
        const id=params.client_reference_id, details=params.usCustomerDetails;
        const metadata={...params.payment_intent_data.metadata, checkout_brand:'chargerent', billing_owner:'mobile_checkout_v1'};
        if (!/^US8\d{3}$/.test(metadata.chargerent_station_id || '') || params.payment_intent_data.capture_method!=='manual') throw new Error('us-payment-configuration');
        const customer=await stripe.customers.create({metadata:{chargerent_mobile_checkout:id,checkout_brand:'chargerent'},
          ...(details?{email:details.email,name:`${details.firstName} ${details.lastName}`,phone:details.phone}:{})},
        {idempotencyKey:`${options.idempotencyKey}:customer`});
        const intent=await stripe.paymentIntents.create({...params.payment_intent_data,
          amount:params.line_items[0].price_data.unit_amount,currency:params.line_items[0].price_data.currency,
          customer:customer.id,payment_method_types:['card'],metadata,
          ...(details?{receipt_email:details.email}:{})}, {idempotencyKey:`${options.idempotencyKey}:intent`});
        return session(intent);
      },
      async retrieve(id) {return session(await stripe.paymentIntents.retrieve(id,{expand:['latest_charge']}));},
      async expire(id) {
        const intent=await stripe.paymentIntents.retrieve(id);
        if(intent.status==='canceled')return session(intent);
        return session(await stripe.paymentIntents.cancel(id,{}, {idempotencyKey:`us-qr-expire-${id}`}));
      },
    }},
  };
}
module.exports={createUsQrStripeAdapter};
