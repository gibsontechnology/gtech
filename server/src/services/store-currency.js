import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';

export function storePaymentMethods(currency, mobileCurrency) {
  return {
    stripe:['USD','EUR','LRD'].includes(currency),
    paypal:['USD','EUR'].includes(currency),
    momo:currency===mobileCurrency,
  };
}

export function checkoutPaymentPolicy() {
  return {currency:config.PAYMENT_CURRENCY,methods:storePaymentMethods(config.PAYMENT_CURRENCY,config.MOMO_PAYMENT_CURRENCY)};
}

export function assertStorePaymentCurrency(provider,currency) {
  if (!storePaymentMethods(currency,config.MOMO_PAYMENT_CURRENCY)[provider]) {
    throw new HttpError(422,`This payment method cannot process ${currency} for the store.`);
  }
}
