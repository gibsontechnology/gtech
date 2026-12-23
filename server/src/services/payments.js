import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';

let stripe;
const stripeClient=()=>stripe??=new Stripe(config.STRIPE_SECRET_KEY||'sk_disabled');
export async function createStripeIntent(amount, metadata = {}, currency = config.PAYMENT_CURRENCY, idempotencyKey) {
  try {
    const intent = await stripeClient().paymentIntents.create({
      amount: Math.round(Number(amount) * 100),
      currency: currency.toLowerCase(),
      metadata,
      automatic_payment_methods: { enabled: true },
    }, { idempotencyKey, timeout: 7000, maxNetworkRetries: 0 });
    return { client_secret: intent.client_secret, payment_intent_id: intent.id };
  } catch (error) {
    throw new HttpError(400, error.message);
  }
}
export async function retrieveStripeIntent(id){try{return await stripeClient().paymentIntents.retrieve(id);}catch{throw new HttpError(400,'Could not verify payment with Stripe.');}}
export function verifyStripeWebhook(payload,signature){try{return stripeClient().webhooks.constructEvent(payload,signature,config.STRIPE_WEBHOOK_SECRET);}catch(error){throw new HttpError(400,`Webhook error: ${error.message}`);}}

export const stripeCheckout = {
  create: (options,key) => stripeClient().checkout.sessions.create(options,{idempotencyKey:key,timeout:7000,maxNetworkRetries:0}),
  retrieve: id => stripeClient().checkout.sessions.retrieve(id,{},{timeout:7000,maxNetworkRetries:0}),
  subscription: id=>stripeClient().subscriptions.retrieve(id,{expand:['latest_invoice']},{timeout:7000,maxNetworkRetries:0}),
  portal: params=>stripeClient().billingPortal.sessions.create(params,{timeout:7000,maxNetworkRetries:0}),
};

const paypalBase=()=>config.PAYPAL_MODE==='live'?'https://api-m.paypal.com':'https://api-m.sandbox.paypal.com';
async function paypalToken(){const auth=Buffer.from(`${config.PAYPAL_CLIENT_ID}:${config.PAYPAL_CLIENT_SECRET}`).toString('base64'),r=await fetch(`${paypalBase()}/v1/oauth2/token`,{method:'POST',headers:{authorization:`Basic ${auth}`,'content-type':'application/x-www-form-urlencoded'},body:'grant_type=client_credentials',signal:AbortSignal.timeout(10_000)});if(!r.ok)throw new HttpError(502,'PayPal auth failed');return(await r.json()).access_token;}
export async function createPayPalOrder(amount, orderId, currency = config.PAYMENT_CURRENCY) {
  const data = await paypalCheckoutRequest('/v2/checkout/orders', {
    method: 'POST', headers: { 'PayPal-Request-Id': orderId },
    body: JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [{ reference_id: orderId, amount: { currency_code: currency, value: Number(amount).toFixed(2) } }],
      application_context: {
        return_url: `${config.FRONTEND_URL}/store/checkout?paypal=success`,
        cancel_url: `${config.FRONTEND_URL}/store/checkout?resume=${orderId}`,
      },
    }),
  });
  return { paypal_order_id: data.id, approval_url: paypalApproval(data) };
}

export function paypalApproval(data) {
  return data.links?.find((link) => ['approve', 'payer-action'].includes(link.rel))?.href ?? null;
}

async function paypalCheckoutRequest(path, options = {}) {
  const token = await paypalToken();
  const response = await fetch(`${paypalBase()}${path}`, {
    ...options, signal: AbortSignal.timeout(7000),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...options.headers },
  });
  if (!response.ok) throw new HttpError(502, 'PayPal did not complete the payment request.');
  return response.json();
}

export const retrievePayPalOrder = (id) => paypalCheckoutRequest(`/v2/checkout/orders/${encodeURIComponent(id)}`);
export const capturePayPalOrder = (id) => paypalCheckoutRequest(`/v2/checkout/orders/${encodeURIComponent(id)}/capture`, {
  method: 'POST', headers: { 'PayPal-Request-Id': `capture-${id}`, Prefer: 'return=representation' }, body: '{}',
});

async function paypalRefundRequest(path, options = {}) {
  const token = await paypalToken();
  const response = await fetch(`${paypalBase()}${path}`, {
    ...options, signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${token}`, ...options.headers },
  });
  if (!response.ok) throw new Error('PayPal refund operation did not return a result.');
  return response.json();
}

const stripeRefundOut = (refund) => ({
  id: refund.id, amount: refund.amount, currency: refund.currency.toUpperCase(),
  requestId: refund.metadata?.gtech_refund_id,
  status: refund.status === 'succeeded' ? 'succeeded' : ['failed', 'canceled'].includes(refund.status) ? 'failed' : 'pending',
});
const paypalRefundOut = (refund) => ({
  id: refund.id, amount: Math.round(Number(refund.amount?.value) * 100), currency: refund.amount?.currency_code,
  requestId: refund.custom_id,
  status: refund.status === 'COMPLETED' ? 'succeeded' : ['FAILED', 'CANCELLED'].includes(refund.status) ? 'failed' : 'pending',
});

export const refundProviders = {
  stripe: {
    async payment(order) {
      const intent = await stripeClient().paymentIntents.retrieve(order.payment_intent_id, {}, { timeout: 10_000 });
      if (intent.status !== 'succeeded' || intent.metadata?.order_id !== order.order_id) {
        throw new Error('The Stripe payment could not be matched to this order.');
      }
      return { id: intent.id, amount: intent.amount_received, currency: intent.currency.toUpperCase() };
    },
    async create(refund) {
      return stripeRefundOut(await stripeClient().refunds.create({
        payment_intent: refund.provider_payment_id, amount: Math.round(Number(refund.amount) * 100),
        metadata: { gtech_refund_id: refund.id },
      }, { idempotencyKey: refund.id, timeout: 10_000 }));
    },
    async retrieve(reference) {
      return stripeRefundOut(await stripeClient().refunds.retrieve(reference, {}, { timeout: 10_000 }));
    },
    async recover(refund) {
      const refunds = stripeClient().refunds.list({ payment_intent: refund.provider_payment_id, limit: 100 }, { timeout: 10_000 });
      for await (const item of refunds) {
        if (item.metadata?.gtech_refund_id === refund.id) return stripeRefundOut(item);
      }
      return null;
    },
  },
  paypal: {
    async payment(order) {
      const payment = await paypalRefundRequest(`/v2/checkout/orders/${encodeURIComponent(order.payment_reference)}`);
      const captures = payment.purchase_units?.filter((unit) => unit.reference_id === order.order_id)
        .flatMap((unit) => unit.payments?.captures ?? []) ?? [];
      const [capture] = captures;
      if (captures.length !== 1 || !['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(capture.status)) {
        throw new Error('The PayPal capture could not be matched to this order.');
      }
      return { id: capture.id, amount: Math.round(Number(capture.amount.value) * 100), currency: capture.amount.currency_code };
    },
    async create(refund) {
      return paypalRefundOut(await paypalRefundRequest(`/v2/payments/captures/${encodeURIComponent(refund.provider_payment_id)}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'PayPal-Request-Id': refund.id, Prefer: 'return=representation' },
        body: JSON.stringify({ amount: { value: Number(refund.amount).toFixed(2), currency_code: refund.currency }, custom_id: refund.id }),
      }));
    },
    async retrieve(reference) {
      return paypalRefundOut(await paypalRefundRequest(`/v2/payments/refunds/${encodeURIComponent(reference)}`));
    },
  },
};

const momoHeaders=(token)=>({'Ocp-Apim-Subscription-Key':config.MOMO_SUBSCRIPTION_KEY,'X-Target-Environment':config.MOMO_ENVIRONMENT,...(token?{authorization:`Bearer ${token}`}:{})});
async function momoToken(){const auth=Buffer.from(`${config.MOMO_API_USER}:${config.MOMO_API_KEY}`).toString('base64'),r=await fetch(`${config.MOMO_BASE_URL}/collection/token/`,{method:'POST',signal:AbortSignal.timeout(7000),headers:{...momoHeaders(),authorization:`Basic ${auth}`}});if(!r.ok)throw new HttpError(502,'MOMO auth failed');return(await r.json()).access_token;}
export async function requestMomoPayment(amount,phone,orderId,currency=config.PAYMENT_CURRENCY,reference=randomUUID()){const token=await momoToken(),url=new URL(config.MOMO_CALLBACK_URL);if(!config.MOMO_CALLBACK_SECRET)throw new HttpError(503,'MoMo callback secret is not configured');url.searchParams.set('secret',config.MOMO_CALLBACK_SECRET);const r=await fetch(`${config.MOMO_BASE_URL}/collection/v1_0/requesttopay`,{method:'POST',signal:AbortSignal.timeout(7000),headers:{...momoHeaders(token),'X-Reference-Id':reference,'content-type':'application/json'},body:JSON.stringify({amount:String(amount),currency,externalId:reference,payer:{partyIdType:'MSISDN',partyId:phone},payerMessage:'Payment for order',payeeNote:`Order ${orderId}`,callbackUrl:url.toString()})});if(r.status!==202&&r.status!==409)throw new HttpError(502,'Mobile Money did not accept the payment request.');return reference;}
export async function getMomoStatus(reference){const token=await momoToken(),r=await fetch(`${config.MOMO_BASE_URL}/collection/v1_0/requesttopay/${encodeURIComponent(reference)}`,{headers:momoHeaders(token)});if(!r.ok)throw new HttpError(400,'MOMO status check failed');return r.json();}

export const paymentProbes = {
  stripe: { configured: () => Boolean(config.STRIPE_SECRET_KEY), check: async () => {
    await stripeClient().balance.retrieve({}, { timeout: 7000, maxNetworkRetries: 0 });
  } },
  paypal: { configured: () => Boolean(config.PAYPAL_CLIENT_ID && config.PAYPAL_CLIENT_SECRET), check: paypalToken },
  momo: { configured: () => Boolean(config.MOMO_SUBSCRIPTION_KEY && config.MOMO_API_USER && config.MOMO_API_KEY), check: momoToken },
};
