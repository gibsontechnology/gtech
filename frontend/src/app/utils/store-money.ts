export function formatStoreAmount(value: string | number, currency = 'USD') {
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency, currencyDisplay: currency === 'USD' ? 'symbol' : 'code',
  }).format(Number(value));
}
