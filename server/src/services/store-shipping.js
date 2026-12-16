import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export const money = (cents) => (cents / 100).toFixed(2);
export const cents = (amount) => Math.round(Number(amount) * 100);

function countryName(country) {
  return country.trim().replace(/\s+/g, ' ').replace(/^lr$/i, 'Liberia');
}

function cityName(city) {
  return city.trim().replace(/\s+/g, ' ');
}

const rateOut = (rate) => ({ ...rate, amount: money(cents(rate.amount)) });

export async function shippingOptions(db, { country = 'Liberia', city = '' }) {
  const [configuration] = await db.$queryRawUnsafe(
    `SELECT EXISTS(SELECT 1 FROM shipping_rates) configured,
       COALESCE((SELECT jsonb_agg(rate ORDER BY amount,service,id) FROM (
         SELECT id,country,city,service,amount FROM shipping_rates
         WHERE is_active AND LOWER(country)=LOWER($1) AND LOWER(city) IN ('',LOWER($2))
       ) rate),'[]'::jsonb) rates`, countryName(country), cityName(city),
  );
  const cityRates = configuration.rates.filter((rate) => rate.city);
  return {
    configured: configuration.configured,
    rates: (cityRates.length ? cityRates : configuration.rates).map(rateOut),
  };
}

export async function resolveShipping(db, address, selection) {
  const options = await shippingOptions(db, address);
  if (!options.configured && !selection) return { shippingAmount: 0, shippingMethod: null };
  const rate = options.rates.find(({ id }) => id === selection?.rate_id);
  if (!rate || cents(rate.amount) !== cents(selection.amount)) {
    throw new HttpError(409, 'Shipping options changed or are unavailable. Refresh rates for your address.');
  }
  return { shippingAmount: cents(rate.amount), shippingMethod: rate };
}

export async function listShippingRates() {
  const rows = await prisma.$queryRawUnsafe(
    'SELECT id,country,city,service,amount,is_active FROM shipping_rates ORDER BY country,city,service,id',
  );
  return rows.map(rateOut);
}

export async function saveShippingRate({ country, city, service, amount, is_active }, id) {
  const args = [countryName(country), cityName(city), service, money(cents(amount)), is_active, id ?? randomUUID()];
  try {
    const [row] = await prisma.$queryRawUnsafe(id
      ? `UPDATE shipping_rates SET country=$1,city=$2,service=$3,amount=$4::numeric,is_active=$5,updated_at=NOW()
         WHERE id=$6::uuid RETURNING id,country,city,service,amount,is_active`
      : `INSERT INTO shipping_rates(country,city,service,amount,is_active,id) VALUES($1,$2,$3,$4::numeric,$5,$6::uuid)
         RETURNING id,country,city,service,amount,is_active`, ...args);
    if (!row) throw new HttpError(404, 'Shipping rate not found.');
    return rateOut(row);
  } catch (error) {
    if (error.meta?.code === '23505') throw new HttpError(409, 'This service already exists for the destination.');
    throw error;
  }
}
