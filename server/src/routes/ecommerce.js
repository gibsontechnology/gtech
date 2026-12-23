import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { config } from '../config.js';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import { requirePermissions, requireUser } from '../auth/middleware.js';
import { asyncHandler, HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { cancelUnpaidOrder, createOrderFromCart } from '../services/order-lifecycle.js';
import { renderOrderDocument } from '../services/order-documents.js';
import { getStockAudit, reconcileStoreStock } from '../services/store-inventory.js';
import { reminderPreference, saveReminderPreference } from '../services/store-cart-reminders.js';
import { disableGiftCard, issueGiftCard, listGiftCards, viewGiftCardBalance } from '../services/store-gift-cards.js';
import { approveReferralReward, claimReferral, referralAccount } from '../services/store-referrals.js';
import { checkoutPaymentPolicy } from '../services/store-currency.js';
import { addStoreDownload, getOrderDownload, listOrderDownloads, listStoreDownloads, maxDownloadBytes, retireStoreDownload } from '../services/store-downloads.js';
import { addToStoreCart, cartResponse, readCart, removeFromStoreCart, updateStoreCart } from '../services/store-cart.js';
import { listProductVariants, saveProductVariant } from '../services/store-variants.js';
import { listShippingRates, saveShippingRate, shippingOptions } from '../services/store-shipping.js';
import { limit10, orderActivityLimiter } from '../middleware/security.js';
import { getOrderTimeline } from '../services/order-timeline.js';
import { afterSales, requestReturn } from '../services/order-returns.js';
import { searchStore, suggestStoreProducts } from '../services/store-search.js';
import {
  clearStoreProductViews, guestViewedProducts, recentlyViewedProducts, recordStoreProductView, relatedStoreProducts,
} from '../services/store-discovery.js';
import { listStorePromotions, quoteStorePromotion, saveStorePromotion } from '../services/store-promotions.js';
import {
  listSavedCarts, listWishlist, removeSavedCart, removeWishlistProduct,
  restoreOrderCart, restoreSavedCart, saveCurrentCart, saveWishlistProduct, wishlistIncludes,
} from '../services/store-saved-shopping.js';

export const ecommerceRouter=Router();
ecommerceRouter.get('/payment-methods',limit10,(_q,s)=>s.json(checkoutPaymentPolicy()));
ecommerceRouter.get('/cart/reminders', requireUser, limit10, asyncHandler(async (q,s) => {
  s.set('Cache-Control','private, no-store').json(await reminderPreference(String(q.user.id)));
}));
ecommerceRouter.put('/cart/reminders', requireUser, limit10, asyncHandler(async (q,s) => {
  const { enabled } = z.object({ enabled: z.boolean() }).parse(q.body);
  s.set('Cache-Control','private, no-store').json(await saveReminderPreference(String(q.user.id), enabled));
}));
const admin=requirePermissions('manage_ecommerce'),uuid=z.string().uuid().transform((id) => id.toLowerCase());
const categoryOut=(x)=>x?{id:String(x.category_id??x.id),name:x.category_name??x.name,slug:x.category_slug??x.slug,description:x.category_description??x.description}:null;
const productFields=['id','name','description','price','original_price','discounted_price','category_id','image_url','image_urls','in_stock','stock_quantity','is_active','sku','brand','tags','bullet_points','specifications','weight','dimensions','condition'];
const productOut=(x)=>{const o=Object.fromEntries(productFields.map((k)=>[k,x[k]]));for(const k of ['price','original_price','discounted_price'])o[k]=x[k]==null?null:String(x[k]);let images=[...(x.image_urls??[])];if(x.image_url&&!images.includes(x.image_url))images.unshift(x.image_url);if(images.length&&!o.image_url)o.image_url=images[0];o.image_urls=images;o.category=x.category_id?categoryOut(x):null;o.avg_rating=Number(x.avg_rating??0);o.rating_count=Number(x.rating_count??0);o.has_variants=Boolean(x.has_variants);if(x.has_variants){o.in_stock=x.variant_in_stock??o.in_stock;o.variant_start_price=x.variant_start_price==null?null:String(x.variant_start_price);}return o;};
const productSelect = `SELECT p.*,c.name category_name,c.slug category_slug,c.description category_description,
  COALESCE((SELECT AVG(r.rating) FROM product_ratings r WHERE r.product_id=p.id),0) avg_rating,
  (SELECT COUNT(*)::int FROM product_ratings r WHERE r.product_id=p.id) rating_count,
  EXISTS(SELECT 1 FROM product_variants v WHERE v.product_id=p.id) has_variants,
  (SELECT MIN(COALESCE(v.price,p.discounted_price,p.price)) FROM product_variants v
   WHERE v.product_id=p.id AND v.is_active) variant_start_price,
  EXISTS(SELECT 1 FROM product_variants v WHERE v.product_id=p.id AND v.is_active AND v.stock_quantity>0) variant_in_stock
  FROM products p LEFT JOIN categories c ON c.id=p.category_id`;
const productFieldsSchema=z.object({name:z.string().trim().min(1),description:z.string().trim().min(1),price:z.coerce.number().min(0),original_price:z.coerce.number().min(0).nullable().default(null),discounted_price:z.coerce.number().min(0).nullable().default(null),category_id:uuid.nullable().default(null),image_url:z.string().nullable().default(null),image_urls:z.array(z.string()).default([]),in_stock:z.boolean().default(true),stock_quantity:z.number().int().min(0).default(0),is_active:z.boolean().default(true),sku:z.string().nullable().default(null),brand:z.string().nullable().default(null),tags:z.string().nullable().default(null),bullet_points:z.array(z.string()).nullable().default(null),specifications:z.array(z.record(z.string(),z.unknown())).nullable().default(null),weight:z.string().nullable().default(null),dimensions:z.string().nullable().default(null),condition:z.enum(['new','used','refurbished']).default('new')});
const productSchema=productFieldsSchema.superRefine((x,c)=>{if(x.original_price!=null&&x.discounted_price!=null&&x.discounted_price>x.original_price)c.addIssue({code:'custom',message:'Discounted price cannot be greater than original price'});if(x.in_stock&&x.stock_quantity===0)c.addIssue({code:'custom',message:'In-stock products must have positive stock'});});
const productPatchSchema = productFieldsSchema.partial();
const getProduct=async(id,active=false)=>{const rows=await prisma.$queryRawUnsafe(`${productSelect} WHERE p.id=$1::uuid${active?' AND p.is_active=TRUE':''}`,id);if(!rows.length)throw new HttpError(404,'Product not found');return rows[0];};

ecommerceRouter.get('/categories',asyncHandler(async(_q,s)=>s.json((await prisma.$queryRawUnsafe('SELECT id,name,slug,description FROM categories')).map(categoryOut))));
ecommerceRouter.get('/categories/slug/:slug', limit10, asyncHandler(async (q,s) => {
  const slug = z.string().trim().min(1).max(150).parse(q.params.slug);
  const [category] = await prisma.$queryRawUnsafe('SELECT id,name,slug,description FROM categories WHERE slug=$1', slug);
  if (!category) throw new HttpError(404, 'Store category not found.');
  s.json(categoryOut(category));
}));
ecommerceRouter.post('/categories',...admin,asyncHandler(async(q,s)=>{const b=z.object({name:z.string(),slug:z.string(),description:z.string().nullable().default(null)}).parse(q.body),rows=await prisma.$queryRawUnsafe('INSERT INTO categories(id,name,slug,description,created_at) VALUES($1::uuid,$2,$3,$4,NOW()) RETURNING id,name,slug,description',randomUUID(),b.name,b.slug,b.description);s.status(201).json(categoryOut(rows[0]));}));
ecommerceRouter.patch('/categories/:id',...admin,asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.id),b=z.object({name:z.string().optional(),slug:z.string().optional(),description:z.string().nullable().optional()}).parse(q.body),e=Object.entries(b);if(!e.length)throw new HttpError(422,'At least one category field is required');const v=e.map(([,x])=>x);v.push(id);const rows=await prisma.$queryRawUnsafe(`UPDATE categories SET ${e.map(([k],i)=>`${k}=$${i+1}`).join(',')} WHERE id=$${v.length}::uuid RETURNING id,name,slug,description`,...v);if(!rows.length)throw new HttpError(404,'Category not found');s.json(categoryOut(rows[0]));}));
ecommerceRouter.delete('/categories/:id',...admin,asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM categories WHERE id=$1::uuid',uuid.parse(q.params.id));if(!n)throw new HttpError(404,'Category not found');s.status(204).end();}));
ecommerceRouter.get('/products',asyncHandler(async(q,s)=>{const skip=z.coerce.number().int().default(0).parse(q.query.skip),limit=z.coerce.number().int().default(50).parse(q.query.limit),cat=q.query.category_id?uuid.parse(q.query.category_id):null;const rows=await prisma.$queryRawUnsafe(`${productSelect} WHERE p.is_active=TRUE AND ($1::uuid IS NULL OR p.category_id=$1::uuid) OFFSET $2 LIMIT $3`,cat,skip,limit);s.json(rows.map(productOut));}));
ecommerceRouter.post('/products',...admin,asyncHandler(async(q,s)=>{const b=productSchema.parse(q.body);if(b.image_url&&!b.image_urls.includes(b.image_url))b.image_urls.unshift(b.image_url);if(b.image_urls.length&&!b.image_url)b.image_url=b.image_urls[0];const keys=Object.keys(b),vals=keys.map((k)=>['image_urls','bullet_points','specifications'].includes(k)?JSON.stringify(b[k]):b[k]),marks=keys.map((k,i)=>`$${i+2}${['image_urls','bullet_points','specifications'].includes(k)?'::jsonb':''}`);const id=randomUUID();await prisma.$executeRawUnsafe(`INSERT INTO products(id,${keys.join(',')},created_at,updated_at) VALUES($1::uuid,${marks.join(',')},NOW(),NOW())`,id,...vals);s.status(201).json(productOut(await getProduct(id)));}));
const catalogLimit = rateLimit({
  windowMs: 60_000, limit: 45, standardHeaders: true, legacyHeaders: false,
  message: { detail: 'Too many catalog requests. Try again shortly.' },
});
const searchTerm = z.string().trim().max(120).transform((value) => value.replace(/\s+/g, ' '));
const priceBound = z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/).optional();
const catalogQuery = z.object({
  q: searchTerm.default(''),
  category: z.union([z.enum(['all', 'uncategorized']), uuid]).default('all'),
  availability: z.enum(['all', 'in_stock', 'out_of_stock']).default('all'),
  min_price: priceBound,
  max_price: priceBound,
  sort: z.enum(['relevance', 'newest', 'price_asc', 'price_desc']).default('relevance'),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  page_size: z.coerce.number().int().min(1).max(50).default(18),
}).refine(({ min_price, max_price }) => min_price === undefined || max_price === undefined ||
  Number(min_price) <= Number(max_price), { path: ['max_price'], message: 'Maximum price must be at least the minimum price.' });

ecommerceRouter.get('/products/search', catalogLimit, asyncHandler(async (q, s) => {
  const { min_price, max_price, page_size, ...query } = catalogQuery.parse(q.query);
  const result = await searchStore({ ...query, minPrice: min_price, maxPrice: max_price, pageSize: page_size });
  s.json({ ...result, currency: config.PAYMENT_CURRENCY });
}));
ecommerceRouter.get('/products/suggestions', catalogLimit, asyncHandler(async (q, s) => {
  const { q: term } = z.object({ q: searchTerm.refine((value) => value.length >= 2, 'Enter at least two characters.') }).parse(q.query);
  s.json(await suggestStoreProducts(term));
}));
ecommerceRouter.get('/products/:id/related', catalogLimit, asyncHandler(async (q, s) => {
  s.json((await relatedStoreProducts(uuid.parse(q.params.id))).map(withStoreCurrency));
}));
ecommerceRouter.get('/product-summaries', catalogLimit, asyncHandler(async (q, s) => {
  const ids = z.string().max(739).transform((value) => value.split(','))
    .pipe(z.array(uuid).min(1).max(20)).parse(q.query.ids);
  s.json((await guestViewedProducts([...new Set(ids)])).map(withStoreCurrency));
}));
ecommerceRouter.get('/recently-viewed', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  s.set('Cache-Control', 'private, no-store').json((await recentlyViewedProducts(String(q.user.id))).map(withStoreCurrency));
}));
ecommerceRouter.put('/recently-viewed/:id', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  await recordStoreProductView(String(q.user.id), uuid.parse(q.params.id));
  s.set('Cache-Control', 'private, no-store').status(204).end();
}));
ecommerceRouter.delete('/recently-viewed', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  await clearStoreProductViews(String(q.user.id));
  s.set('Cache-Control', 'private, no-store').status(204).end();
}));
function withStoreCurrency(product) {
  return { ...product, currency: config.PAYMENT_CURRENCY };
}

ecommerceRouter.get('/products/:id', asyncHandler(async (q, s) => {
  const id = uuid.parse(q.params.id);
  const product = await getProduct(id, true);
  s.json({ ...withStoreCurrency(productOut(product)), variants: await listProductVariants(id) });
}));
ecommerceRouter.patch('/products/:id',...admin,asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.id),old=await getProduct(id),b=Object.fromEntries(Object.entries(productPatchSchema.parse(q.body)).filter(([key]) => Object.hasOwn(q.body, key))),original=Object.hasOwn(b,'original_price')?b.original_price:(old.original_price==null?null:Number(old.original_price)),discount=Object.hasOwn(b,'discounted_price')?b.discounted_price:(old.discounted_price==null?null:Number(old.discounted_price));if(original!=null&&discount!=null&&discount>original)throw new HttpError(422,'Discounted price cannot be greater than original price');if(b.image_urls){if(b.image_url&&!b.image_urls.includes(b.image_url))b.image_urls.unshift(b.image_url);if(b.image_urls.length&&b.image_url===undefined)b.image_url=b.image_urls[0];if(!b.image_urls.length&&b.image_url===undefined)b.image_url=null;}else if(b.image_url){b.image_urls=[b.image_url,...(old.image_urls??[]).filter((x)=>x!==b.image_url)];}const stock=b.stock_quantity??old.stock_quantity??0;if((b.in_stock??old.in_stock)&&stock===0)throw new HttpError(422,'In-stock products must have positive stock');const e=Object.entries(b),vals=e.map(([k,v])=>['image_urls','bullet_points','specifications'].includes(k)?JSON.stringify(v):v),sets=e.map(([k],i)=>`${k}=$${i+1}${['image_urls','bullet_points','specifications'].includes(k)?'::jsonb':''}`);vals.push(id);await prisma.$executeRawUnsafe(`UPDATE products SET ${sets.join(',')}${sets.length?',':''}updated_at=NOW() WHERE id=$${vals.length}::uuid`,...vals);s.json(productOut(await getProduct(id)));}));
ecommerceRouter.delete('/products/:id',...admin,asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM products WHERE id=$1::uuid',uuid.parse(q.params.id));if(!n)throw new HttpError(404,'Product not found');s.status(204).end();}));

const priceInput = z.union([
  z.string().trim().regex(/^\d{1,8}(?:\.\d{1,2})?$/),
  z.number().min(0).max(99_999_999.99).refine((value) => Number(value.toFixed(2)) === value),
]);
const variantBody = z.object({
  sku: z.string().trim().min(1).max(100),
  title: z.string().trim().min(1).max(120),
  price: priceInput.nullable(),
  stock_quantity: z.number().int().min(0).max(2_147_483_647),
  is_active: z.boolean(),
});
const destination = z.object({
  country: z.string().trim().min(2).max(80).default('Liberia'),
  city: z.string().trim().max(100).default(''),
});
const rateBody = destination.extend({
  service: z.string().trim().min(1).max(100),
  amount: priceInput,
  is_active: z.boolean(),
});
const quantity = z.number().int().min(1).max(1000);
const shippingOptionsLimit = rateLimit({
  windowMs: 60_000, limit: 45, keyGenerator: (q) => String(q.user.id),
  standardHeaders: true, legacyHeaders: false,
  message: { detail: 'Too many delivery rate requests. Try again shortly.' },
});

ecommerceRouter.get('/admin/products', ...admin, limit10, asyncHandler(async (q, s) => {
  const { skip, limit } = z.object({
    skip: z.coerce.number().int().min(0).max(1_000_000).default(0),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }).parse(q.query);
  const rows = await prisma.$queryRawUnsafe(`${productSelect} ORDER BY p.name,p.id OFFSET $1 LIMIT $2`, skip, limit);
  s.set('Cache-Control', 'private, no-store').json(rows.map((row) => ({
    ...productOut(row), in_stock: row.in_stock,
  })));
}));
ecommerceRouter.get('/admin/products/:id/variants', ...admin, limit10, asyncHandler(async (q, s) => {
  const id = uuid.parse(q.params.id);
  await getProduct(id);
  s.set('Cache-Control', 'private, no-store').json(await listProductVariants(id, { includeInactive: true }));
}));
ecommerceRouter.get('/admin/products/:id/inventory', ...admin, limit10, asyncHandler(async (q,s) => {
  s.set('Cache-Control', 'private, no-store').json(await getStockAudit(uuid.parse(q.params.id)));
}));
const stockCount = z.number().int().min(0).max(2_147_483_647);
const countBody = z.object({
  variant_id: uuid.nullable(), current_stock: stockCount, counted_stock: stockCount, reason: z.string().trim().min(3).max(300),
});
ecommerceRouter.post('/admin/products/:id/inventory/reconcile', ...admin, limit10, asyncHandler(async (q,s) => {
  await reconcileStoreStock(uuid.parse(q.params.id), String(q.user.id), countBody.parse(q.body));
  s.status(204).end();
}));
ecommerceRouter.post('/admin/products/:id/variants', ...admin, limit10, asyncHandler(async (q, s) => {
  s.status(201).json(await saveProductVariant(uuid.parse(q.params.id), variantBody.parse(q.body)));
}));
ecommerceRouter.put('/admin/products/:id/variants/:variantId', ...admin, limit10, asyncHandler(async (q, s) => {
  const body = variantBody.extend({ revision: z.number().int().min(0).max(2_147_483_646) }).parse(q.body);
  s.json(await saveProductVariant(uuid.parse(q.params.id), body, uuid.parse(q.params.variantId)));
}));
ecommerceRouter.get('/shipping/options', requireUser, shippingOptionsLimit, asyncHandler(async (q, s) => {
  s.set('Cache-Control', 'private, no-store').json(await shippingOptions(prisma, destination.parse(q.query)));
}));
ecommerceRouter.get('/admin/shipping/rates', ...admin, limit10, asyncHandler(async (_q, s) => {
  s.set('Cache-Control', 'private, no-store').json(await listShippingRates());
}));
ecommerceRouter.post('/admin/shipping/rates', ...admin, limit10, asyncHandler(async (q, s) => {
  s.status(201).json(await saveShippingRate(rateBody.parse(q.body)));
}));
ecommerceRouter.put('/admin/shipping/rates/:id', ...admin, limit10, asyncHandler(async (q, s) => {
  s.json(await saveShippingRate(rateBody.parse(q.body), uuid.parse(q.params.id)));
}));

const savedCartBody = z.object({ id: uuid, name: z.string().trim().min(1).max(80) });

ecommerceRouter.get('/wishlist', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  s.set('Cache-Control', 'private, no-store').json(await listWishlist(String(q.user.id)));
}));
ecommerceRouter.get('/wishlist/:id', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  const saved = await wishlistIncludes(String(q.user.id), uuid.parse(q.params.id));
  s.set('Cache-Control', 'private, no-store').json({ saved });
}));
ecommerceRouter.put('/wishlist/:id', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  await saveWishlistProduct(String(q.user.id), uuid.parse(q.params.id));
  s.status(204).end();
}));
ecommerceRouter.delete('/wishlist/:id', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  await removeWishlistProduct(String(q.user.id), uuid.parse(q.params.id));
  s.status(204).end();
}));
ecommerceRouter.get('/saved-carts', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  s.set('Cache-Control', 'private, no-store').json(await listSavedCarts(String(q.user.id)));
}));
ecommerceRouter.post('/saved-carts', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  const saved = await saveCurrentCart(String(q.user.id), savedCartBody.parse(q.body));
  s.status(201).set('Cache-Control', 'private, no-store').json(saved);
}));
ecommerceRouter.post('/saved-carts/:id/restore', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  const { rows, skipped, restored } = await restoreSavedCart(String(q.user.id), uuid.parse(q.params.id));
  s.set('Cache-Control', 'private, no-store').json({ cart: cartResponse(rows, productOut), skipped, restored });
}));
ecommerceRouter.delete('/saved-carts/:id', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  await removeSavedCart(String(q.user.id), uuid.parse(q.params.id));
  s.status(204).end();
}));

ecommerceRouter.get('/cart', requireUser, asyncHandler(async (q, s) => {
  s.set('Cache-Control', 'private, no-store').json(cartResponse(await readCart(prisma, String(q.user.id)), productOut));
}));
ecommerceRouter.post('/cart', requireUser, asyncHandler(async (q, s) => {
  const body = z.object({ product_id: uuid, variant_id: uuid.optional(), quantity: quantity.default(1) }).parse(q.body);
  s.status(201).json(cartResponse(await addToStoreCart(String(q.user.id), body), productOut));
}));
ecommerceRouter.patch('/cart/:id', requireUser, asyncHandler(async (q, s) => {
  const body = z.object({ quantity }).parse(q.body);
  s.json(cartResponse(await updateStoreCart(String(q.user.id), uuid.parse(q.params.id), body.quantity), productOut));
}));
ecommerceRouter.delete('/cart/:id', requireUser, asyncHandler(async (q, s) => {
  s.json(cartResponse(await removeFromStoreCart(String(q.user.id), uuid.parse(q.params.id)), productOut));
}));
ecommerceRouter.delete('/cart', requireUser, asyncHandler(async (q, s) => {
  await removeFromStoreCart(String(q.user.id));
  s.status(204).end();
}));

export const orderOut=async(order,db=prisma)=>{const items=await db.$queryRawUnsafe('SELECT id,product_id,product_name,variant_id,variant_title,sku,quantity,unit_price,total_price,discount_amount FROM order_items WHERE order_id=$1::uuid',String(order.id));return{id:order.id,status:order.status,subtotal:String(order.subtotal),tax:String(order.tax),gift_card_amount:String(order.gift_card_amount??0),discount_amount:String(order.discount_amount??0),promotion:order.promotion??null,shipping_amount:String(order.shipping_amount??0),shipping_method:order.shipping_method??null,total:String(order.total),payment_provider:order.payment_provider,payment_status:order.payment_status,payment_under_review:Boolean(order.payment_review_required&&!order.payment_reviewed_at),payment_currency:order.payment_currency??config.PAYMENT_CURRENCY,can_cancel:!order.payment_started_at&&!order.payment_reference&&!order.payment_intent_id,billing_email:order.billing_email,billing_name:order.billing_name,phone_number:order.phone_number,shipping_address:order.shipping_address,tracking_number:order.tracking_number,shipping_carrier:order.shipping_carrier,created_at:order.created_at,updated_at:order.updated_at,shipped_at:order.shipped_at,delivered_at:order.delivered_at,items:items.map((x)=>({...x,unit_price:String(x.unit_price),total_price:String(x.total_price),discount_amount:String(x.discount_amount??0)}))};};
ecommerceRouter.get('/orders',requireUser,asyncHandler(async(q,s)=>{const rows=await prisma.$queryRawUnsafe('SELECT * FROM orders WHERE user_id=$1::uuid ORDER BY created_at DESC',String(q.user.id));s.json(await Promise.all(rows.map((x)=>orderOut(x))));}));
ecommerceRouter.get('/orders/:id',requireUser,asyncHandler(async(q,s)=>{const rows=await prisma.$queryRawUnsafe('SELECT * FROM orders WHERE id=$1::uuid AND user_id=$2::uuid',uuid.parse(q.params.id),String(q.user.id));if(!rows.length)throw new HttpError(404,'Order not found');s.json(await orderOut(rows[0]));}));
ecommerceRouter.post('/orders/:id/reorder', requireUser, orderActivityLimiter, asyncHandler(async (q,s) => {
  const { rows, skipped, restored } = await restoreOrderCart(String(q.user.id), uuid.parse(q.params.id));
  s.set('Cache-Control', 'private, no-store').json({ cart: cartResponse(rows, productOut), skipped, restored });
}));
ecommerceRouter.post('/orders/:id/cancel', requireUser, orderActivityLimiter, asyncHandler(async (q,s) => {
  const order = await cancelUnpaidOrder(uuid.parse(q.params.id), String(q.user.id), { ownerOnly: true });
  s.set('Cache-Control', 'private, no-store').json(await orderOut(order));
}));
ecommerceRouter.get('/orders/:id/document', requireUser, orderActivityLimiter, asyncHandler(async (q,s) => {
  const id = uuid.parse(q.params.id);
  const { html, filename } = await renderOrderDocument(String(q.user.id), id);
  s.set('Cache-Control', 'private, no-store').attachment(filename).type('html').send(html);
}));
const downloadUpload = multer({
  storage: multer.memoryStorage(), limits: { fileSize: maxDownloadBytes, files: 1, fields: 0, parts: 2 },
}).single('file');
ecommerceRouter.get('/admin/products/:id/downloads', ...admin, limit10, asyncHandler(async (q,s) => {
  s.set('Cache-Control', 'private, no-store').json(await listStoreDownloads(uuid.parse(q.params.id)));
}));
ecommerceRouter.post('/admin/products/:id/downloads', ...admin, limit10, (q,s,next) => {
  downloadUpload(q,s,(error) => next(error instanceof multer.MulterError
    ? new HttpError(error.code === 'LIMIT_FILE_SIZE' ? 413 : 422, 'Upload one file up to 10 MB.') : error));
}, asyncHandler(async (q,s) => {
  s.status(201).json(await addStoreDownload(uuid.parse(q.params.id), String(q.user.id), q.file));
}));
ecommerceRouter.delete('/admin/products/:id/downloads/:fileId', ...admin, limit10, asyncHandler(async (q,s) => {
  await retireStoreDownload(uuid.parse(q.params.id), uuid.parse(q.params.fileId));
  s.status(204).end();
}));
ecommerceRouter.get('/orders/:id/downloads', requireUser, orderActivityLimiter, asyncHandler(async (q,s) => {
  s.set('Cache-Control', 'private, no-store').json(await listOrderDownloads(String(q.user.id), uuid.parse(q.params.id)));
}));
ecommerceRouter.get('/orders/:id/downloads/:fileId', requireUser, orderActivityLimiter, asyncHandler(async (q,s) => {
  const file = await getOrderDownload(String(q.user.id), uuid.parse(q.params.id), uuid.parse(q.params.fileId));
  s.set('Cache-Control', 'private, no-store').attachment(file.filename).type('application/octet-stream')
    .send(Buffer.from(file.content));
}));
ecommerceRouter.get('/orders/:id/timeline', requireUser, limit10, asyncHandler(async (q, s) => {
  const timeline = await getOrderTimeline(uuid.parse(q.params.id), String(q.user.id));
  s.set('Cache-Control', 'private, no-store').json(timeline);
}));
ecommerceRouter.get('/orders/:id/returns', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  s.set('Cache-Control', 'private, no-store').json(await afterSales(uuid.parse(q.params.id), String(q.user.id)));
}));
ecommerceRouter.post('/orders/:id/returns', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  const id = uuid.parse(q.params.id);
  const userId = String(q.user.id);
  const body = z.object({
    request_id: uuid, order_item_id: uuid, quantity, reason: z.string().trim().min(3).max(500),
  }).parse(q.body);
  await requestReturn(id, userId, body);
  s.status(201).set('Cache-Control', 'private, no-store').json(await afterSales(id, userId));
}));
const couponCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,40}$/);
const promotionBody = z.object({
  name: z.string().trim().min(1).max(120),
  code: couponCode.nullable(),
  discount_type: z.enum(['percent', 'fixed']),
  discount_value: priceInput.refine((value) => Number(value) > 0),
  minimum_subtotal: priceInput.default('0'),
  minimum_units: z.number().int().min(1).max(10000).nullable().default(null),
  required_products: z.array(z.object({ product_id: uuid, quantity })).max(20).default([])
    .refine(rows => new Set(rows.map(row => row.product_id)).size === rows.length, 'Select different products.'),
  starts_at: z.iso.datetime({ offset: true }).nullable().default(null),
  ends_at: z.iso.datetime({ offset: true }).nullable().default(null),
  max_uses: z.number().int().min(1).max(2_147_483_647).nullable().default(null),
  max_uses_per_customer: z.number().int().min(1).max(2_147_483_647).nullable().default(null),
  is_active: z.boolean().default(true),
}).refine((body) => body.discount_type !== 'percent' || Number(body.discount_value) <= 100, {
  path: ['discount_value'], message: 'Percentage cannot exceed 100.',
}).refine((body) => !body.starts_at || !body.ends_at || Date.parse(body.starts_at) < Date.parse(body.ends_at), {
  path: ['ends_at'], message: 'End time must be after start time.',
});

ecommerceRouter.get('/admin/promotions', ...admin, orderActivityLimiter, asyncHandler(async (_q, s) => {
  s.set('Cache-Control', 'private, no-store').json(await listStorePromotions());
}));
ecommerceRouter.post('/admin/promotions', ...admin, orderActivityLimiter, asyncHandler(async (q, s) => {
  s.status(201).json(await saveStorePromotion(promotionBody.parse(q.body)));
}));
ecommerceRouter.put('/admin/promotions/:id', ...admin, orderActivityLimiter, asyncHandler(async (q, s) => {
  s.json(await saveStorePromotion(promotionBody.parse(q.body), uuid.parse(q.params.id)));
}));
ecommerceRouter.get('/cart/promotion', requireUser, orderActivityLimiter, asyncHandler(async (q, s) => {
  const { code } = z.object({ code: couponCode.optional() }).parse(q.query);
  s.set('Cache-Control', 'private, no-store').json(await quoteStorePromotion(String(q.user.id), code));
}));

const giftCode = z.string().trim().toUpperCase().regex(/^[A-F0-9]{32}$/);
ecommerceRouter.post('/gift-cards/balance',requireUser,limit10,asyncHandler(async (q,s) => {
  const { code } = z.object({ code:giftCode }).parse(q.body);
  s.set('Cache-Control','private, no-store').json(await viewGiftCardBalance(code,String(q.user.id)));
}));
ecommerceRouter.get('/referrals',requireUser,limit10,asyncHandler(async(q,s) => {
  s.set('Cache-Control','private, no-store').json(await referralAccount(String(q.user.id)));
}));
ecommerceRouter.post('/referrals/claim',requireUser,limit10,asyncHandler(async(q,s) => {
  const { code } = z.object({code:z.string().trim().toUpperCase().regex(/^[A-F0-9]{24}$/)}).parse(q.body);
  s.status(201).json(await claimReferral(String(q.user.id),code));
}));
ecommerceRouter.post('/admin/orders/:id/referral-reward',...admin,limit10,asyncHandler(async(q,s) => {
  s.status(201).json(await approveReferralReward(uuid.parse(q.params.id),String(q.user.id)));
}));
ecommerceRouter.get('/admin/gift-cards',...admin,limit10,asyncHandler(async (_q,s) => {
  s.set('Cache-Control','private, no-store').json(await listGiftCards());
}));
ecommerceRouter.post('/admin/gift-cards',...admin,limit10,asyncHandler(async (q,s) => {
  const { amount_cents,expires_at } = z.object({
    amount_cents:z.number().int().min(1).max(10000000),
    expires_at:z.iso.datetime({offset:true}).refine(value => Date.parse(value)>Date.now()).nullable().default(null),
  }).parse(q.body);
  s.set('Cache-Control','private, no-store').status(201).json(await issueGiftCard(String(q.user.id),amount_cents,expires_at));
}));
ecommerceRouter.delete('/admin/gift-cards/:id',...admin,limit10,asyncHandler(async (q,s) => {
  await disableGiftCard(uuid.parse(q.params.id));
  s.status(204).end();
}));
const checkoutBody = z.object({
  payment_provider: z.enum(['stripe', 'paypal', 'momo']),
  billing_email: z.string().trim().email().max(255),
  billing_name: z.string().trim().min(1).max(255),
  phone_number: z.string().trim().min(7).max(30).nullable().optional(),
  shipping_address: destination.extend({
    address: z.string().trim().min(3).max(255),
    city: z.string().trim().min(2).max(100),
    postal_code: z.string().trim().max(30).default(''),
  }),
  shipping_selection: z.object({ rate_id: uuid, amount: priceInput }).optional(),
  coupon_code: couponCode.optional(),
  gift_card_code: giftCode.optional(),
  expected_gift_credit: priceInput.optional(),
  expected_pricing: z.object({
    subtotal: priceInput, discount: priceInput, tax: priceInput, promotion_id: uuid.nullable(),
  }).optional(),
});
ecommerceRouter.post('/orders/checkout', requireUser, limit10, asyncHandler(async (q, s) => {
  const body = checkoutBody.parse(q.body);
  const order = await createOrderFromCart({
    userId: String(q.user.id), paymentProvider: body.payment_provider, billingEmail: body.billing_email,
    billingName: body.billing_name, phoneNumber: body.phone_number, shippingAddress: body.shipping_address,
    shippingSelection: body.shipping_selection, couponCode: body.coupon_code, expectedPricing: body.expected_pricing,
    giftCardCode:body.gift_card_code, expectedGiftCredit:body.expected_gift_credit,
  });
  s.status(201).json(await orderOut(order));
}));

const ratingOut=(x)=>({id:x.id,user_id:x.user_id,product_id:x.product_id,rating:x.rating,review:x.review,author_name:x.author_name??'',created_at:x.created_at,updated_at:x.updated_at});
ecommerceRouter.get('/products/:id/ratings/summary',asyncHandler(async(q,s)=>{const rows=await prisma.$queryRawUnsafe('SELECT rating,COUNT(*)::int count FROM product_ratings WHERE product_id=$1::uuid GROUP BY rating',uuid.parse(q.params.id)),count=rows.reduce((a,x)=>a+x.count,0),sum=rows.reduce((a,x)=>a+x.rating*x.count,0),dist={};for(const x of rows)dist[x.rating]=x.count;s.json({avg_rating:count?Math.round(sum/count*10)/10:0,rating_count:count,distribution:dist});}));
ecommerceRouter.get('/products/:id/ratings',asyncHandler(async(q,s)=>{const skip=z.coerce.number().int().default(0).parse(q.query.skip),limit=z.coerce.number().int().default(20).parse(q.query.limit),rows=await prisma.$queryRawUnsafe("SELECT r.*,COALESCE(u.full_name,'Anonymous') author_name FROM product_ratings r LEFT JOIN users u ON u.id=r.user_id WHERE r.product_id=$1::uuid ORDER BY r.created_at DESC OFFSET $2 LIMIT $3",uuid.parse(q.params.id),skip,limit);s.json(rows.map(ratingOut));}));
ecommerceRouter.get('/products/:id/ratings/me',requireUser,asyncHandler(async(q,s)=>{const rows=await prisma.$queryRawUnsafe('SELECT r.*,$3::text author_name FROM product_ratings r WHERE product_id=$1::uuid AND user_id=$2::uuid',uuid.parse(q.params.id),String(q.user.id),q.user.full_name);s.json(rows.length?ratingOut(rows[0]):null);}));
ecommerceRouter.post('/products/:id/rate',requireUser,asyncHandler(async(q,s)=>{const productId=uuid.parse(q.params.id);await getProduct(productId);const b=z.object({rating:z.number().int().min(1).max(5),review:z.string().nullable().default(null)}).parse(q.body),rows=await prisma.$queryRawUnsafe('INSERT INTO product_ratings(id,user_id,product_id,rating,review,created_at,updated_at) VALUES($1::uuid,$2::uuid,$3::uuid,$4,$5,NOW(),NOW()) ON CONFLICT(user_id,product_id) DO UPDATE SET rating=EXCLUDED.rating,review=EXCLUDED.review,updated_at=NOW() RETURNING *',randomUUID(),String(q.user.id),productId,b.rating,b.review);s.json(ratingOut({...rows[0],author_name:q.user.full_name}));}));
ecommerceRouter.delete('/products/:id/rate',requireUser,asyncHandler(async(q,s)=>{await prisma.$executeRawUnsafe('DELETE FROM product_ratings WHERE product_id=$1::uuid AND user_id=$2::uuid',uuid.parse(q.params.id),String(q.user.id));s.status(204).end();}));
