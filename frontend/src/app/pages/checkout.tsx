import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate, Link, useSearchParams } from 'react-router';
import { Lock, CreditCard, Smartphone, CheckCircle, ArrowLeft, ArrowRight, ShoppingBag } from 'lucide-react';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, CardElement, useStripe, useElements } from '@stripe/react-stripe-js';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { GlassCard } from '../components/glass-card';
import { useCartStore } from '../store/cartStore';
import { useAuthStore } from '../store/authStore';
import { api } from '../utils/api';
import { formatStoreAmount } from '../utils/store-money';
import { cn } from '../components/ui/utils';

const stripePromise = loadStripe(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ?? '');

type Step = 'billing' | 'payment' | 'confirm';
type Provider = 'stripe' | 'paypal' | 'momo';

interface OrderResponse {
  id: string;
  total: number;
  subtotal: string;
  tax: string;
  items: { id: string; product_name: string; variant_title?: string; quantity: number; total_price: string }[];
  status: string;
  payment_status: string;
  payment_provider?: Provider;
  payment_currency?: string;
  payment_under_review?: boolean;
  phone_number?: string | null;
  shipping_amount: string;
  shipping_method: ShippingRate | null;
  discount_amount: string;
  gift_card_amount?: string;
  promotion: Promotion | null;
}

type Promotion = { id: string; name: string; code: string | null };
type Pricing = { subtotal: string; discount: string; tax: string; total: string; promotion: Promotion | null };
type ShippingRate = { id: string; service: string; amount: string };
type ShippingOptions = { configured: boolean; rates: ShippingRate[] };

interface PaymentIntentResponse {
  order_id: string;
  provider: Provider;
  client_secret?: string;
  approval_url?: string;
  payment_reference?: string;
  payment_complete?: boolean;
  amount: number;
}

const STEPS: { id: Step; label: string }[] = [
  { id: 'billing', label: 'Billing' },
  { id: 'payment', label: 'Payment' },
  { id: 'confirm', label: 'Confirm' },
];

const CARD_ELEMENT_OPTIONS = {
  style: {
    base: {
      fontSize: '15px',
      color: '#1a1a1a',
      fontFamily: 'inherit',
      '::placeholder': { color: '#9ca3af' },
    },
    invalid: { color: '#ef4444' },
  },
};

function CheckoutInner() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { cart, fetchCart, clearCart } = useCartStore();
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated());

  const stripe = useStripe();
  const elements = useElements();

  const [step, setStep] = useState<Step>('billing');
  const [provider, setProvider] = useState<Provider>('stripe');
  const [currency, setCurrency] = useState('USD');
  const [methods, setMethods] = useState<Record<Provider,boolean>>({stripe:true,paypal:true,momo:true});
  const [billing, setBilling] = useState({
    email: user?.email ?? '',
    firstName: '',
    lastName: '',
    address: '',
    city: '',
    country: 'Liberia',
    zip: '',
    phone: '',
  });
  const [order, setOrder] = useState<OrderResponse | null>(null);
  const [intent, setIntent] = useState<PaymentIntentResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [cartReady, setCartReady] = useState(false);
  const [couponDraft, setCouponDraft] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [giftDraft, setGiftDraft] = useState('');
  const [gift, setGift] = useState<{ code:string; balance:string; currency:string }>();
  const [giftError, setGiftError] = useState('');
  const [giftBusy, setGiftBusy] = useState(false);
  const [pricing, setPricing] = useState<Pricing>();
  const [pricingLoading, setPricingLoading] = useState(true);
  const [pricingError, setPricingError] = useState('');
  const [pricingRefresh, setPricingRefresh] = useState(0);
  const [shipping, setShipping] = useState<{ key: string; options: ShippingOptions }>();
  const [rateId, setRateId] = useState('');
  const [shippingLoading, setShippingLoading] = useState(false);
  const [shippingError, setShippingError] = useState('');
  const [shippingRefresh, setShippingRefresh] = useState(0);
  const country = billing.country.trim();
  const city = billing.city.trim();
  const shippingKey = JSON.stringify([country, city]);
  const rates = shipping?.key === shippingKey ? shipping.options : undefined;
  const rate = rates?.rates.find((option) => option.id === rateId);
  const cartHasUnavailableItems = cart?.items.some((item) => item.available === false);
  const paypalToken = searchParams.get('token');
  const resumeOrderId = searchParams.get('resume');
  const isPaypalReturn = searchParams.get('paypal') === 'success' && Boolean(paypalToken);
  const formatAmount = (value: string | number) => formatStoreAmount(value, order?.payment_currency ?? cart?.currency ?? currency);

  useEffect(() => {
    if (!isAuthenticated || isPaypalReturn || resumeOrderId) return;
    let active=true;
    api.get<{currency:string;methods:Record<Provider,boolean>}>('/ecommerce/payment-methods').then(result=>{
      if (!active || !result?.methods) return;
      setCurrency(result.currency);
      setMethods(result.methods);
      setProvider(current=>result.methods[current] ? current : (Object.keys(result.methods) as Provider[]).find(value=>result.methods[value]) ?? current);
    }).catch(()=>{});
    return ()=>{active=false;};
  },[isAuthenticated,isPaypalReturn,resumeOrderId]);

  useEffect(() => {
    if (!isAuthenticated || isPaypalReturn || resumeOrderId) {
      setCartReady(true);
      return;
    }
    let active = true;
    fetchCart().finally(() => { if (active) setCartReady(true); });
    return () => { active = false; };
  }, [isAuthenticated, isPaypalReturn, resumeOrderId, fetchCart]);

  useEffect(() => {
    if (!isAuthenticated || !resumeOrderId) return;
    let active = true;
    setLoading(true);
    setError('');
    api.get<OrderResponse>(`/ecommerce/orders/${encodeURIComponent(resumeOrderId)}`)
      .then(existing => {
        if (!active) return;
        if (existing.payment_status === 'completed') { navigate('/store/orders', { replace: true }); return; }
        if (existing.status !== 'payment_pending' || existing.payment_status !== 'pending' || !existing.payment_provider) {
          throw new Error('This order is no longer awaiting payment.');
        }
        setOrder(existing);
        setProvider(existing.payment_provider);
        setBilling(current => ({ ...current, phone: existing.phone_number ?? '' }));
        setStep('payment');
      })
      .catch((failure: Error) => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isAuthenticated, resumeOrderId, navigate]);

  useEffect(() => {
    if (!isAuthenticated) navigate('/login', { replace: true });
  }, [isAuthenticated, navigate]);

  useEffect(() => {
    if (!isAuthenticated || !cartReady || isPaypalReturn || resumeOrderId || order) return;
    if (!cart || cart.items.length === 0) navigate('/store/cart', { replace: true });
  }, [isAuthenticated, cartReady, isPaypalReturn, resumeOrderId, cart, navigate, order]);

  useEffect(() => {
    if (!isAuthenticated || isPaypalReturn || country.length < 2 || city.length < 2) return;
    let active = true;
    setShippingLoading(true);
    setShippingError('');
    const timer = window.setTimeout(async () => {
      try {
        const query = new URLSearchParams({ country, city });
        const options = await api.get<ShippingOptions>(`/ecommerce/shipping/options?${query}`);
        if (!active) return;
        setShipping({ key: shippingKey, options });
        setRateId((current) => options.rates.some((option) => option.id === current)
          ? current : options.rates.length === 1 ? options.rates[0].id : '');
      } catch {
        if (active) setShippingError('Unable to load shipping rates.');
      } finally {
        if (active) setShippingLoading(false);
      }
    }, 400);
    return () => { active = false; window.clearTimeout(timer); };
  }, [isAuthenticated, isPaypalReturn, country, city, shippingKey, shippingRefresh]);

  useEffect(() => {
    if (!isAuthenticated || !isPaypalReturn || !paypalToken) return;
    let active = true;
    setLoading(true);
    setError('');
    api.post<{ status: string }>(`/payments/paypal/capture/${encodeURIComponent(paypalToken)}`, {})
      .then(({ status }) => {
        if (!active) return;
        if (status !== 'COMPLETED') throw new Error('PayPal is still processing this payment. Check Order History for updates.');
        navigate('/store/orders', { replace: true });
      })
      .catch((err: Error) => { if (active) setError(err.message || 'PayPal payment could not be confirmed.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isAuthenticated, isPaypalReturn, paypalToken, clearCart, navigate]);

  useEffect(() => {
    if (!isAuthenticated || !cartReady || !cart?.items.length || isPaypalReturn || order) return;
    let active = true;
    setPricingLoading(true);
    setPricingError('');
    setPricing(undefined);
    const query = couponCode ? '?' + new URLSearchParams({ code: couponCode }) : '';
    api.get<Pricing>('/ecommerce/cart/promotion' + query)
      .then((result) => { if (active) setPricing(result); })
      .catch((failure) => {
        if (active) setPricingError(failure instanceof Error ? failure.message : 'Unable to check promotions.');
      })
      .finally(() => { if (active) setPricingLoading(false); });
    return () => { active = false; };
  }, [isAuthenticated, cartReady, cart, isPaypalReturn, order, couponCode, pricingRefresh]);

  if (!isAuthenticated || !cartReady || isPaypalReturn || (!order && !cart?.items.length)) {
    return (
      <div className="min-h-screen pt-32 text-center">
        <p className="text-black/60">{error || (isPaypalReturn ? 'Confirming your PayPal payment…' : 'Loading checkout…')}</p>
      </div>
    );
  }

  const handleBillingChange = (e: React.ChangeEvent<HTMLInputElement>) =>
    setBilling((p) => ({ ...p, [e.target.id]: e.target.value }));

  const refreshPricing = (code: string) => {
    setPricing(undefined);
    setPricingLoading(true);
    setCouponCode(code);
    setPricingRefresh((current) => current + 1);
  };

  const grossQuote = pricing && rates && (!rates.configured || rate)
    ? Math.round(Number(pricing.total) * 100) + Math.round(Number(rate?.amount ?? 0) * 100) : null;
  const giftCredit = Math.min(grossQuote ?? 0,Math.round(Number(gift?.balance ?? 0)*100));
  const quoteTotal = grossQuote === null ? null : grossQuote - giftCredit;

  async function checkGiftCard() {
    const code = giftDraft.trim().toUpperCase();
    setGiftBusy(true);
    setGiftError('');
    setGift(undefined);
    try {
      const balance = await api.post<{balance:string;currency:string}>('/ecommerce/gift-cards/balance',{code});
      setGift({code,...balance});
    } catch (failure) {
      setGiftError(failure instanceof Error ? failure.message : 'Unable to verify the gift card.');
    } finally { setGiftBusy(false); }
  }

  // Step 1 → 2: create the order
  const handleBillingNext = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rates || (rates.configured && !rate) || cartHasUnavailableItems || !pricing || pricingLoading) return;
    setError('');
    setLoading(true);
    try {
      const created = await api.post<OrderResponse>('/ecommerce/orders/checkout', {
        payment_provider: provider,
        billing_email: billing.email,
        billing_name: `${billing.firstName} ${billing.lastName}`.trim(),
        phone_number: billing.phone || undefined,
        shipping_address: {
          address: billing.address,
          city: billing.city,
          postal_code: billing.zip,
          country,
        },
        shipping_selection: rate && { rate_id: rate.id, amount: rate.amount },
        coupon_code: couponCode || undefined,
        gift_card_code: gift?.code,
        expected_gift_credit: gift ? (giftCredit / 100).toFixed(2) : undefined,
        expected_pricing: {
          subtotal: pricing.subtotal, discount: pricing.discount, tax: pricing.tax,
          promotion_id: pricing.promotion?.id ?? null,
        },
      });
      setOrder(created);
      if(created.payment_under_review) { navigate('/store/orders'); return; }
      setStep(Number(created.total) === 0 && created.payment_status === 'completed' ? 'confirm' : 'payment');
    } catch (err: any) {
      setError(err.message || 'Failed to create order.');
    } finally {
      setLoading(false);
    }
  };

  // Step 2 → 3: create payment intent (and confirm for Stripe)
  const handlePaymentNext = async () => {
    if (!order) return;
    setError('');
    setLoading(true);
    try {
      if (provider === 'stripe') {
        if (!stripe || !elements) {
          setError('Payment service not ready. Please refresh the page.');
          return;
        }
        const cardEl = elements.getElement(CardElement);
        if (!cardEl) {
          setError('Card form not found. Please refresh the page.');
          return;
        }

        // 1. Create the PaymentIntent on the server
        const result = await api.post<PaymentIntentResponse>(`/payments/stripe/intent/${order.id}`, {});
        if (result.payment_complete) { setIntent(result); setStep('confirm'); return; }
        if (!result.client_secret) throw new Error('Card payment is temporarily unavailable.');

        // 2. Confirm the card payment client-side using the returned client_secret
        const { error: stripeError, paymentIntent } = await stripe.confirmCardPayment(
          result.client_secret!,
          { payment_method: { card: cardEl } }
        );

        if (stripeError) {
          setError(stripeError.message ?? 'Card payment failed. Please check your details.');
          return;
        }

        if (paymentIntent?.status === 'succeeded') {
          if (!resumeOrderId) clearCart();
          setIntent(result);
          setStep('confirm');
        } else {
          setError('Payment was not completed. Please try again.');
        }
      } else if (provider === 'paypal') {
        const result = await api.post<PaymentIntentResponse>(`/payments/paypal/intent/${order.id}`, {});
        if (result.approval_url) {
          window.location.href = result.approval_url;
          return;
        }
        if (!result.payment_complete) throw new Error('PayPal is still processing this payment.');
        setIntent(result);
        setStep('confirm');
      } else if (provider === 'momo') {
        if (!billing.phone) {
          setError('Phone number is required for Mobile Money.');
          return;
        }
        const result = await api.post<PaymentIntentResponse>(
          `/payments/momo/intent/${order.id}?phone_number=${encodeURIComponent(billing.phone)}`,
          {}
        );
        setIntent(result);
        setStep('confirm');
      }
    } catch (err: any) {
      setError(err.message || 'Payment initiation failed.');
    } finally {
      setLoading(false);
    }
  };

  // Step 3: navigate to orders (Stripe cart already cleared; MOMO/PayPal clear here)
  const handleConfirm = () => {
    if (!resumeOrderId) clearCart();
    navigate('/store/orders');
  };

  const stepIndex = STEPS.findIndex((s) => s.id === step);
  const summaryItems = order?.items ?? cart?.items.map((item) => ({
    id: item.id, product_name: item.product.name, variant_title: item.variant_title,
    quantity: item.quantity,
    total_price: (Number(item.unit_price ?? item.product.discounted_price ?? item.product.price) * item.quantity).toFixed(2),
  })) ?? [];

  return (
    <div className="min-h-screen pt-24 pb-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-4xl mx-auto">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>

          {/* Header */}
          <div className="text-center mb-8">
            <Lock className="w-10 h-10 text-primary mx-auto mb-3" />
            <h1 className="text-4xl mb-1">Secure Checkout</h1>
            <p className="text-black/50">SSL encrypted · Your data is safe</p>
          </div>

          {/* Step indicator */}
          <div className="flex items-center justify-center gap-0 mb-10">
            {STEPS.map((s, i) => (
              <div key={s.id} className="flex items-center">
                <div className={cn(
                  'flex items-center justify-center w-8 h-8 rounded-full text-sm font-medium transition-colors',
                  i < stepIndex ? 'bg-primary text-white' :
                  i === stepIndex ? 'bg-primary text-white ring-4 ring-primary/20' :
                  'bg-black/10 text-black/40'
                )}>
                  {i < stepIndex ? <CheckCircle className="w-4 h-4" /> : i + 1}
                </div>
                <span className={cn('ml-2 text-sm hidden sm:block', i === stepIndex ? 'text-black' : 'text-black/40')}>
                  {s.label}
                </span>
                {i < STEPS.length - 1 && (
                  <div className={cn('w-12 h-px mx-3', i < stepIndex ? 'bg-primary' : 'bg-black/10')} />
                )}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2">
              <AnimatePresence mode="wait">

                {/* ── Step 1: Billing ── */}
                {resumeOrderId && step === 'billing' && <GlassCard className="space-y-3 p-5">
                  <p role="status">{loading ? 'Loading order…' : error}</p>
                  <Link to="/store/orders" className="text-sm underline">Return to order history</Link>
                </GlassCard>}
                {step === 'billing' && !resumeOrderId && (
                  <motion.form
                    key="billing"
                    initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.3 }}
                    onSubmit={handleBillingNext}
                    className="space-y-5"
                  >
                    <GlassCard className="p-6">
                      <h2 className="text-xl mb-5">Contact Information</h2>
                      <div className="space-y-4">
                        <div>
                          <Label htmlFor="email">Email *</Label>
                          <Input id="email" type="email" className="mt-1.5" value={billing.email} onChange={handleBillingChange} required />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <Label htmlFor="firstName">First Name *</Label>
                            <Input id="firstName" className="mt-1.5" value={billing.firstName} onChange={handleBillingChange} required />
                          </div>
                          <div>
                            <Label htmlFor="lastName">Last Name *</Label>
                            <Input id="lastName" className="mt-1.5" value={billing.lastName} onChange={handleBillingChange} required />
                          </div>
                        </div>
                        <div>
                          <Label htmlFor="address">Address *</Label>
                          <Input id="address" className="mt-1.5" value={billing.address} onChange={handleBillingChange} required />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                          <div>
                            <Label htmlFor="city">City *</Label>
                            <Input id="city" className="mt-1.5" value={billing.city} onChange={handleBillingChange} required />
                          </div>
                          <div>
                          <Label htmlFor="zip">Postal code</Label>
                          <Input id="zip" className="mt-1.5" value={billing.zip} onChange={handleBillingChange} maxLength={30} />
                          </div>
                        </div>
                        <div>
                          <Label htmlFor="country">Country *</Label>
                          <Input id="country" autoComplete="country-name" className="mt-1.5" value={billing.country}
                            onChange={handleBillingChange} required minLength={2} maxLength={80} />
                        </div>
                        <div>
                          <Label htmlFor="phone">Phone (required for Mobile Money)</Label>
                          <Input id="phone" type="tel" className="mt-1.5" placeholder="+256700000000" value={billing.phone} onChange={handleBillingChange} />
                        </div>
                      </div>
                    </GlassCard>

                    <GlassCard className="p-6">
                      <h2 className="text-xl mb-3">Delivery</h2>
                      {(country.length < 2 || city.length < 2) && <p className="text-sm">Enter your city and country for delivery options.</p>}
                      {country.length >= 2 && city.length >= 2 && shippingLoading && <p role="status" className="text-sm">Checking delivery options…</p>}
                      {shippingError && country.length >= 2 && city.length >= 2 && <p role="alert" className="text-sm">{shippingError}</p>}
                      {rates && !shippingLoading && !shippingError && (rates.configured ? (
                        rates.rates.length ? <label className="text-sm">Delivery service
                          <select className="ml-2 rounded border p-2" value={rateId} onChange={(event) => setRateId(event.target.value)}>
                            <option value="">Select a service</option>
                            {rates.rates.map((option) => <option key={option.id} value={option.id}>{option.service} · ${option.amount}</option>)}
                          </select>
                        </label> : <p className="text-sm">Delivery is unavailable for this destination.</p>
                      ) : <p className="text-sm">No separate delivery charge.</p>)}
                      {country.length >= 2 && city.length >= 2 && <Button type="button" size="sm" variant="outline" className="mt-2"
                        disabled={shippingLoading} onClick={() => setShippingRefresh((current) => current + 1)}>Refresh delivery rates</Button>}
                    </GlassCard>

                    <GlassCard className="p-6">
                      <h2 className="text-xl mb-3">Promotions</h2>
                      <label htmlFor="coupon-code" className="text-sm font-medium">Coupon code</label>
                      <div className="mt-1 flex flex-wrap gap-2">
                        <Input id="coupon-code" value={couponDraft} maxLength={40} placeholder="Enter a code"
                          disabled={loading} className="max-w-60"
                          onChange={(event) => setCouponDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key !== 'Enter') return;
                            event.preventDefault();
                            if (!pricingLoading && /^[A-Z0-9-]{3,40}$/i.test(couponDraft.trim())) {
                              refreshPricing(couponDraft.trim().toUpperCase());
                            }
                          }} />
                        <Button type="button" variant="outline" disabled={loading || pricingLoading || !/^[A-Z0-9-]{3,40}$/i.test(couponDraft.trim())}
                          onClick={() => refreshPricing(couponDraft.trim().toUpperCase())}>Apply coupon</Button>
                        {couponCode && <Button type="button" variant="ghost" disabled={loading || pricingLoading} onClick={() => {
                          setCouponDraft('');
                          refreshPricing('');
                        }}>Remove coupon</Button>}
                      </div>
                      {pricingLoading && <p role="status" className="mt-2 text-sm">Checking promotions…</p>}
                      {pricingError && <p role="alert" className="mt-2 text-sm text-destructive">{pricingError}</p>}
                      {pricing?.promotion && <p className="mt-2 text-sm">{pricing.promotion.name} applied</p>}
                      {(pricingError || error) && <Button type="button" variant="ghost" size="sm" className="mt-1"
                        disabled={loading || pricingLoading} onClick={() => refreshPricing(couponCode)}>Refresh pricing</Button>}
                    </GlassCard>

                    <GlassCard className="space-y-2 p-6">
                      <label className="block">Gift card code
                        <Input autoComplete="off" maxLength={32} value={giftDraft} disabled={giftBusy}
                          onChange={event => { setGiftDraft(event.target.value); setGift(undefined); setGiftError(''); }} />
                      </label>
                      <Button type="button" variant="outline" disabled={giftBusy || !/^[a-f0-9]{32}$/i.test(giftDraft.trim())}
                        onClick={() => void checkGiftCard()}>{giftBusy ? 'Checking…' : 'Apply gift card'}</Button>
                      {gift && <p role="status" className="text-sm">{gift.currency} {gift.balance} available</p>}
                      {giftError && <p role="alert" className="text-sm text-destructive">{giftError}</p>}
                    </GlassCard>
                    {quoteTotal !== 0 && <GlassCard className="p-6">
                      <h2 className="text-xl mb-5">Payment Method</h2>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {([
                          { id: 'stripe', label: 'Credit / Debit Card', icon: CreditCard, desc: 'Visa, Mastercard, Amex' },
                          { id: 'paypal', label: 'PayPal', icon: CreditCard, desc: 'Pay with PayPal account' },
                          { id: 'momo', label: 'Mobile Money', icon: Smartphone, desc: 'MTN MoMo' },
                        ] as const).filter(method=>methods[method.id]).map((m) => {
                          const Icon = m.icon;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setProvider(m.id)}
                              className={cn(
                                'flex flex-col items-start p-4 rounded-xl border-2 text-left transition-all',
                                provider === m.id
                                  ? 'border-primary bg-primary/5'
                                  : 'border-black/10 hover:border-black/20'
                              )}
                            >
                              <Icon className={cn('w-5 h-5 mb-2', provider === m.id ? 'text-primary' : 'text-black/40')} />
                              <span className="text-sm font-medium">{m.label}</span>
                              <span className="text-xs text-black/40 mt-0.5">{m.desc}</span>
                            </button>
                          );
                        })}
                      </div>
                    </GlassCard>}

                    {error && <p className="text-sm text-red-500">{error}</p>}
                    {cartHasUnavailableItems && <p role="alert" className="text-sm">
                      <Link to="/store/cart" className="underline">Adjust unavailable cart items</Link> to continue.
                    </p>}
                    <Button type="submit" size="lg" className="w-full" disabled={loading || shippingLoading || Boolean(shippingError)
                      || !rates || (rates.configured && !rate) || cartHasUnavailableItems || pricingLoading || !pricing}>
                      {loading ? 'Creating order…' : quoteTotal === 0 ? 'Place order' : 'Continue to Payment'}
                      <ArrowRight className="ml-2 w-4 h-4" />
                    </Button>
                  </motion.form>
                )}

                {/* ── Step 2: Payment details ── */}
                {step === 'payment' && (
                  <motion.div
                    key="payment"
                    initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.3 }}
                    className="space-y-5"
                  >
                    <GlassCard className="p-6">
                      {provider === 'stripe' && (
                        <>
                          <h2 className="text-xl mb-2">Card Details</h2>
                          <p className="text-sm text-black/50 mb-5">
                            Enter your card information below. Your payment is secured by Stripe.
                          </p>
                          <div className="rounded-lg border border-black/15 bg-white px-4 py-3 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 transition-all">
                            <CardElement options={CARD_ELEMENT_OPTIONS} />
                          </div>
                          <div className="flex items-center gap-1.5 mt-3 text-xs text-black/40">
                            <Lock className="w-3 h-3" />
                            <span>256-bit TLS encryption · Powered by Stripe</span>
                          </div>
                        </>
                      )}
                      {provider === 'paypal' && (
                        <>
                          <h2 className="text-xl mb-2">PayPal</h2>
                          <p className="text-sm text-black/50 mb-5">
                            You will be redirected to PayPal to complete your payment securely.
                          </p>
                          <div className="bg-blue-50 rounded-lg p-4 border border-blue-100 text-sm text-blue-700">
                            Clicking "Continue to PayPal" will redirect you to PayPal's approval page.
                          </div>
                        </>
                      )}
                      {provider === 'momo' && (
                        <>
                          <h2 className="text-xl mb-2">MTN Mobile Money</h2>
                          <p className="text-sm text-black/50 mb-5">
                            A payment request will be sent to <strong>{billing.phone || 'your phone'}</strong>. Approve it on your phone to complete the payment.
                          </p>
                          {!billing.phone && (
                            <p className="text-sm text-red-500 mb-3">Please go back and enter your phone number.</p>
                          )}
                          <div className="bg-yellow-50 rounded-lg p-4 border border-yellow-100 text-sm text-yellow-700">
                            <Smartphone className="w-5 h-5 mb-1 text-yellow-600" />
                            You will receive a USSD push on <strong>{billing.phone || '—'}</strong>. Enter your MoMo PIN to confirm.
                          </div>
                        </>
                      )}
                    </GlassCard>

                    {error && <p className="text-sm text-red-500">{error}</p>}
                    <div className="flex gap-3">
                      <Button
                        className="flex-1"
                        size="lg"
                        onClick={handlePaymentNext}
                        disabled={loading || (provider === 'momo' && !billing.phone) || (provider === 'stripe' && !stripe)}
                      >
                        {loading ? 'Processing…' : provider === 'paypal' ? 'Continue to PayPal' : 'Pay Now'}
                        <ArrowRight className="ml-2 w-4 h-4" />
                      </Button>
                    </div>
                  </motion.div>
                )}

                {/* ── Step 3: Success ── */}
                {step === 'confirm' && (
                  <motion.div
                    key="confirm"
                    initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.3 }}
                    className="space-y-5"
                  >
                    <GlassCard className="p-6">
                      <div className="flex items-center gap-3 mb-4">
                        <CheckCircle className="w-6 h-6 text-green-500" />
                        <h2 className="text-xl">
                          {Number(order?.total) === 0 ? 'Order Confirmed' : provider === 'stripe' ? 'Payment Successful' :
                           provider === 'momo' ? 'Payment Request Sent' :
                           'Order Confirmed'}
                        </h2>
                      </div>

                      {Number(order?.total) === 0 && <p className="text-sm text-black/60">Your total was zero. Your order is now being processed.</p>}
                      {Number(order?.total) !== 0 && provider === 'stripe' && (
                        <div className="space-y-3 text-sm text-black/60">
                          <p>Your payment was confirmed successfully. Your order is now being processed.</p>
                          <p className="text-xs text-black/40">Order ID: {order?.id}</p>
                        </div>
                      )}

                      {provider === 'momo' && intent?.payment_reference && (
                        <div className="space-y-3 text-sm text-black/60">
                          <p>A payment request has been sent to <strong>{billing.phone}</strong>. Please check your phone and approve the MTN MoMo request.</p>
                          <div className="bg-yellow-50 rounded p-3 text-yellow-700 text-xs">
                            Reference: <strong>{intent.payment_reference}</strong>
                          </div>
                          <p className="text-xs text-black/40">Your order will be confirmed automatically once payment is received.</p>
                        </div>
                      )}
                    </GlassCard>

                    {error && <p className="text-sm text-red-500">{error}</p>}
                    <Button className="w-full" size="lg" onClick={handleConfirm}>
                      <ShoppingBag className="mr-2 w-4 h-4" />
                      View My Orders
                    </Button>
                  </motion.div>
                )}

              </AnimatePresence>
            </div>

            {/* Order summary sidebar */}
            <div className="lg:col-span-1">
              <GlassCard className="p-6 sticky top-24">
                <h2 className="text-xl mb-5">Order Summary</h2>
                <div className="space-y-3 mb-5">
                  {summaryItems.map((item) => (
                    <div key={item.id} className="flex justify-between text-sm">
                      <span className="text-black/70 truncate flex-1 mr-2">
                        {item.product_name}{item.variant_title && ` · ${item.variant_title}`} ×{item.quantity}
                      </span>
                      <span>{formatAmount(item.total_price)}</span>
                    </div>
                  ))}
                </div>
                <div className="border-t border-black/10 pt-3 space-y-2">
                  <div className="flex justify-between text-sm text-black/60">
                    <span>Subtotal</span><span>{formatAmount(order?.subtotal ?? pricing?.subtotal ?? cart?.subtotal ?? 0)}</span>
                  </div>
                  {Number(order?.discount_amount ?? pricing?.discount ?? 0) > 0 && <div className="flex justify-between gap-2 text-sm text-black/60">
                    <span>{order?.promotion?.name ?? pricing?.promotion?.name ?? 'Discount'}</span>
                    <span>−{formatAmount(order?.discount_amount ?? pricing?.discount ?? 0)}</span>
                  </div>}
                  <div className="flex justify-between text-sm text-black/60">
                    <span>Tax</span><span>{formatAmount(order?.tax ?? pricing?.tax ?? cart?.tax ?? 0)}</span>
                  </div>
                  <div className="flex justify-between text-sm text-black/60">
                    <span>{order?.shipping_method?.service ?? rate?.service ?? 'Delivery'}</span>
                    <span>{order || rate || rates?.configured === false
                      ? formatAmount(order?.shipping_amount ?? rate?.amount ?? 0) : 'Pending destination'}</span>
                  </div>
                  <div className="flex justify-between text-lg font-medium pt-1 border-t border-black/10">
                    <span>Total</span>
                    <span className="text-primary">{order || quoteTotal !== null
                      ? formatAmount(order?.total ?? (quoteTotal ?? 0) / 100) : 'Pending quote'}</span>
                  </div>
                  {Number(order?.gift_card_amount ?? giftCredit/100)>0 && <p className="text-sm">
                    Gift card applied · {formatAmount(order?.gift_card_amount ?? giftCredit/100)}
                  </p>}
                </div>
                <div className="mt-5 pt-4 border-t border-black/10">
                  <div className="flex items-center gap-2 text-xs text-black/40">
                    <Lock className="w-3 h-3" />
                    <span>256-bit SSL encryption</span>
                  </div>
                </div>
              </GlassCard>
            </div>
          </div>

        </motion.div>
      </div>
    </div>
  );
}

export function Checkout() {
  return (
    <Elements stripe={stripePromise}>
      <CheckoutInner />
    </Elements>
  );
}
