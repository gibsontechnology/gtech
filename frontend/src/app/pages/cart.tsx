import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Link } from 'react-router';
import { Trash2, ShoppingBag, ArrowRight } from 'lucide-react';
import { Button } from '../components/ui/button';
import { GlassCard } from '../components/glass-card';
import { SavedCarts } from '../components/saved-carts';
import { useCartStore } from '../store/cartStore';
import { useAuthStore } from '../store/authStore';
import { api } from '../utils/api';
import { formatStoreAmount } from '../utils/store-money';

function CartReminders() {
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function apply() {
    setBusy(true);
    setError('');
    try {
      const path = '/ecommerce/cart/reminders';
      const state = enabled === undefined ? await api.get<{ enabled: boolean }>(path)
        : await api.put<{ enabled: boolean }>(path, { enabled: !enabled });
      setEnabled(state.enabled);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to update reminders.');
    } finally { setBusy(false); }
  }

  return <details className="mb-5 rounded border p-3 text-sm">
    <summary className="cursor-pointer font-medium">Email reminders</summary>
    <p className="my-2">Choose whether to receive an email when items are left in your cart.</p>
    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void apply()}>
      {enabled === undefined ? 'Load preference' : enabled ? 'Turn off reminders' : 'Turn on reminders'}
    </Button>
    {enabled !== undefined && <p role="status" className="mt-2">Cart reminders are {enabled ? 'on' : 'off'}.</p>}
    {error && <p role="alert" className="mt-2 text-destructive">{error}</p>}
  </details>;
}

export function Cart() {
  const userId = useAuthStore((s) => s.user?.id);
  const { cart, loading, fetchCart, updateItem, removeItem } = useCartStore();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function changeCart(action: () => Promise<void>) {
    setSaving(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to update the cart.'); }
    finally { setSaving(false); }
  }

  useEffect(() => {
    if (isAuthenticated) fetchCart();
  }, [fetchCart, isAuthenticated, userId]);

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen pt-24 pb-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-4xl mx-auto text-center">
          <ShoppingBag className="w-24 h-24 text-primary/50 mx-auto mb-6" />
          <h1 className="text-4xl mb-4">Sign In to View Cart</h1>
          <p className="text-black/60 mb-8">Please sign in to manage your cart.</p>
          <Link to="/login"><Button size="lg">Sign In</Button></Link>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen pt-24 flex items-center justify-center">
        <p className="text-black/40">Loading cart…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen pt-24 pb-20 px-4 sm:px-6 lg:px-8">
      <div className="max-w-6xl mx-auto">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-5xl">Shopping Cart</h1>
            <Button variant="outline" asChild><Link to="/store/wishlist">Wishlist</Link></Button>
          </div>
          <CartReminders key={userId} />
          {cart?.items.length ? <>
          <p className="text-black/60 mb-12">
            {cart.items.length} {cart.items.length === 1 ? 'item' : 'items'} in your cart
          </p>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* Cart Items */}
            <div className="lg:col-span-2 space-y-4">
              {error && <p role="alert" className="text-destructive">{error}</p>}
              {cart.items.map((item) => (
                <GlassCard key={item.id} className="p-6">
                  <div className="flex items-center gap-6">
                    <div className="w-24 h-24 bg-gradient-to-br from-primary/20 to-primary/5 rounded-lg flex-shrink-0" />
                    <div className="flex-1">
                      <h3 className="text-xl mb-1">{item.product.name}</h3>
                      {item.variant_title && <p className="text-sm">{item.variant_title} · {item.sku}</p>}
                      {item.available === false && <p className="text-sm text-destructive">This selection is unavailable in the requested quantity.</p>}
                      <p className="text-sm text-black/50 mb-2">{item.product.category?.name}</p>
                      <div className="flex items-center gap-2">
                        <p className="text-lg text-primary">{formatStoreAmount(item.unit_price ?? item.product.discounted_price ?? item.product.price, cart.currency)}</p>
                        {!item.variant_id && item.product.original_price != null && Number(item.product.original_price) > Number(item.product.discounted_price ?? item.product.price) && (
                          <p className="text-sm text-black/40 line-through">{formatStoreAmount(item.product.original_price, cart.currency)}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-4">
                      <label htmlFor={`qty-${item.id}`} className="sr-only">Quantity for {item.product.name}</label>
                      <select
                        id={`qty-${item.id}`}
                        value={item.quantity}
                        disabled={saving}
                        onChange={(e) => {
                          const quantity = Number(e.target.value);
                          void changeCart(() => updateItem(item.id, quantity));
                        }}
                        className="bg-black/5 border border-black/10 rounded px-3 py-2"
                      >
                        {[...new Set([1, 2, 3, 4, 5, item.quantity])].map((num) => (
                          <option key={num} value={num}>{num}</option>
                        ))}
                      </select>
                      <Button variant="ghost" size="icon" aria-label={`Remove ${item.product.name} ${item.variant_title ?? ''}`}
                        disabled={saving} onClick={() => void changeCart(() => removeItem(item.id))}>
                        <Trash2 className="w-5 h-5 text-destructive" />
                      </Button>
                    </div>
                  </div>
                </GlassCard>
              ))}
            </div>

            {/* Order Summary */}
            <div className="lg:col-span-1">
              <GlassCard className="p-6 sticky top-24">
                <h2 className="text-2xl mb-6">Order Summary</h2>
                <div className="space-y-3 mb-6">
                  <div className="flex justify-between text-black/60">
                    <span>Subtotal</span>
                    <span>{formatStoreAmount(cart.subtotal, cart.currency)}</span>
                  </div>
                  <div className="flex justify-between text-black/60">
                    <span>Tax</span>
                    <span>{formatStoreAmount(cart.tax, cart.currency)}</span>
                  </div>
                  <div className="border-t border-black/10 pt-3">
                    <div className="flex justify-between text-xl">
                      <span>Total</span>
                      <span className="text-primary">{formatStoreAmount(cart.total, cart.currency)}</span>
                    </div>
                  </div>
                </div>
                {cart.items.some((item) => item.available === false)
                  ? <p className="text-sm">Adjust or remove unavailable items to continue.</p>
                  : saving ? <Button disabled size="lg" className="w-full">Proceed to Checkout</Button>
                  : <Button asChild size="lg" className="w-full group">
                      <Link to="/store/checkout">Proceed to Checkout
                        <ArrowRight className="ml-2 w-5 h-5 group-hover:translate-x-1 transition-transform" />
                      </Link>
                    </Button>}
                <Link to="/store">
                  <Button variant="ghost" className="w-full mt-3">Continue Shopping</Button>
                </Link>
              </GlassCard>
            </div>
          </div>
          </> : <div className="rounded-lg border p-6 text-center">
            <p className="mb-3">Your cart is empty.</p>
            <Button asChild><Link to="/store">Browse store</Link></Button>
          </div>}
          <SavedCarts key={userId} canSave={Boolean(cart?.items.length)} busy={saving} onBusyChange={setSaving} />
        </motion.div>
      </div>
    </div>
  );
}
