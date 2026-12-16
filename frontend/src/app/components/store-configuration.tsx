import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../utils/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { GlassCard } from './glass-card';
import { ProductDownloadsAdmin } from './store-downloads';
import { StoreInventory } from './store-inventory';

type Product = { id: string; name: string };
type Variant = {
  id: string; sku: string; title: string; price: string | null;
  stock_quantity: number; is_active: boolean; revision: number;
};
type Rate = { id: string; country: string; city: string; service: string; amount: string; is_active: boolean };
const variantsPath = (id: string) => `/ecommerce/admin/products/${id}/variants`;
const ratesPath = '/ecommerce/admin/shipping/rates';
const blankVariant: Variant = { id: '', sku: '', title: '', price: null, stock_quantity: 0, is_active: true, revision: 0 };
const blankRate: Rate = { id: '', country: 'Liberia', city: '', service: '', amount: '', is_active: true };

export function ProductVariantsAdmin({ products }: { products: Product[] }) {
  const [productId, setProductId] = useState('');
  const [variants, setVariants] = useState<Variant[]>([]);
  const [draft, setDraft] = useState(blankVariant);
  const [stock, setStock] = useState('0');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const selected = products.find(({ id }) => id === productId);

  useEffect(() => {
    setDraft(blankVariant);
    setStock('0');
    setVariants([]);
    setError('');
    if (!productId) return;
    let active = true;
    setLoading(true);
    api.get<Variant[]>(variantsPath(productId))
      .then((rows) => { if (active) setVariants(rows); })
      .catch((failure: Error) => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [productId, reload]);

  function edit(variant: Variant) {
    setDraft(variant);
    setStock(String(variant.stock_quantity));
    setError('');
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { id, ...fields } = draft;
      const payload = { ...fields, stock_quantity: Number(stock) };
      const row = id ? await api.put<Variant>(`${variantsPath(productId)}/${id}`, payload)
        : await api.post<Variant>(variantsPath(productId), payload);
      setVariants((current) => id ? current.map((variant) => variant.id === id ? row : variant) : [...current, row]);
      edit(row);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save the product option.');
    } finally {
      setSaving(false);
    }
  }

  return <GlassCard className="mt-6 p-5">
    <h2 className="mb-3 text-xl font-semibold">Product variants</h2>
    <label className="block text-sm">Product
      <select className="ml-2 max-w-full rounded border p-2" value={productId} disabled={saving}
        onChange={(event) => setProductId(event.target.value)}>
        <option value="">Select a product</option>
        {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
      </select>
    </label>
    {error && <p role="alert" className="mt-3 text-destructive">{error}</p>}
    {selected && <div className="mt-3 space-y-4">
      {loading && <p role="status">Loading variants…</p>}
      <ul className="divide-y">
        {variants.map((variant) => <li key={variant.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <span>{variant.title} · {variant.sku} · {variant.stock_quantity} available{variant.is_active ? '' : ' · Inactive'}</span>
          <Button size="sm" variant="outline" disabled={saving || loading} onClick={() => edit(variant)}>Edit</Button>
        </li>)}
      </ul>
      <form onSubmit={(event) => void save(event)} className="space-y-3">
        <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" disabled={saving || loading}>
          <legend className="mb-2 font-semibold">{draft.id ? 'Edit variant' : 'Add variant'}</legend>
          <label className="text-sm">Option name<Input value={draft.title} maxLength={120} required
            onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
          <label className="text-sm">SKU<Input value={draft.sku} maxLength={100} required
            onChange={(event) => setDraft({ ...draft, sku: event.target.value })} /></label>
          <label className="text-sm">Price override (USD)<Input type="number" min="0" max="99999999.99" step="0.01"
            value={draft.price ?? ''} placeholder="Use product price"
            onChange={(event) => setDraft({ ...draft, price: event.target.value || null })} /></label>
          <label className="text-sm">Available units<Input type="number" min="0" max="2147483647" step="1" value={stock} required
            onChange={(event) => setStock(event.target.value)} /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.is_active}
            onChange={(event) => setDraft({ ...draft, is_active: event.target.checked })} /> Active</label>
        </fieldset>
        <p className="text-sm text-black/60">Adding a variant makes option selection required. Enter stock available for new orders.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={saving || loading}>Save variant</Button>
          {draft.id && <Button type="button" variant="outline" disabled={saving} onClick={() => edit(blankVariant)}>New variant</Button>}
          <Button type="button" variant="outline" disabled={saving || loading} onClick={() => setReload((current) => current + 1)}>Reload variants</Button>
        </div>
      </form>
      <ProductDownloadsAdmin productId={selected.id} />
      <StoreInventory key={selected.id} productId={selected.id} onCountSaved={() => setReload((current) => current + 1)} />
    </div>}
  </GlassCard>;
}

export function ShippingRatesAdmin() {
  const [rates, setRates] = useState<Rate[]>([]);
  const [draft, setDraft] = useState(blankRate);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api.get<Rate[]>(ratesPath)
      .then((rows) => { if (active) setRates(rows); })
      .catch((failure: Error) => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const { id, ...payload } = draft;
      const row = id ? await api.put<Rate>(`${ratesPath}/${id}`, payload) : await api.post<Rate>(ratesPath, payload);
      setRates((current) => id ? current.map((rate) => rate.id === id ? row : rate) : [...current, row]);
      setDraft(row);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save the shipping rate.');
    } finally {
      setSaving(false);
    }
  }

  return <GlassCard className="mt-6 p-5">
    <h2 className="mb-3 text-xl font-semibold">Shipping zones and rates</h2>
    <p className="text-sm text-black/60">Leave city blank for a country-wide rate. Active city rates take priority for that city.</p>
    {loading && <p role="status">Loading shipping rates…</p>}
    {error && <p role="alert" className="mt-3 text-destructive">{error}</p>}
    <ul className="my-3 divide-y">
      {rates.map((rate) => <li key={rate.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
        <span>{rate.country}{rate.city && `, ${rate.city}`} · {rate.service} · ${rate.amount}{rate.is_active ? '' : ' · Inactive'}</span>
        <Button size="sm" variant="outline" disabled={saving} onClick={() => { setDraft(rate); setError(''); }}>Edit</Button>
      </li>)}
    </ul>
    <form onSubmit={(event) => void save(event)} className="space-y-3">
      <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" disabled={saving || loading}>
        <legend className="mb-2 font-semibold">{draft.id ? 'Edit rate' : 'Add rate'}</legend>
        <label className="text-sm">Country<Input value={draft.country} required minLength={2} maxLength={80}
          onChange={(event) => setDraft({ ...draft, country: event.target.value })} /></label>
        <label className="text-sm">City<Input value={draft.city} maxLength={100}
          onChange={(event) => setDraft({ ...draft, city: event.target.value })} /></label>
        <label className="text-sm">Delivery service<Input value={draft.service} required maxLength={100}
          onChange={(event) => setDraft({ ...draft, service: event.target.value })} /></label>
        <label className="text-sm">Rate (USD)<Input type="number" min="0" max="99999999.99" step="0.01" value={draft.amount} required
          onChange={(event) => setDraft({ ...draft, amount: event.target.value })} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.is_active}
          onChange={(event) => setDraft({ ...draft, is_active: event.target.checked })} /> Active</label>
      </fieldset>
      {!rates.length && !loading && <p className="text-sm text-black/60">Saving the first rate turns on destination-based delivery for checkout.</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving || loading}>Save rate</Button>
        {draft.id && <Button type="button" variant="outline" disabled={saving} onClick={() => { setDraft(blankRate); setError(''); }}>New rate</Button>}
      </div>
    </form>
  </GlassCard>;
}
