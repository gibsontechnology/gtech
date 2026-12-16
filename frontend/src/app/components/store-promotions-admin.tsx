import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../utils/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { GlassCard } from './glass-card';

type Promotion = {
  id: string; name: string; code: string | null; discount_type: 'percent' | 'fixed'; discount_value: string;
  minimum_subtotal: string; starts_at: string | null; ends_at: string | null; is_active: boolean;
  minimum_units?: number | null;
  required_products?: Array<{ product_id: string; quantity: number }>;
  max_uses: number | null; max_uses_per_customer: number | null; uses: number;
};

const endpoint = '/ecommerce/admin/promotions';
const empty = { id: '', name: '', code: '', type: 'percent', value: '', minimum: '0', starts: '', ends: '',
  active: true, max: '', perCustomer: '', units: '', products: [] as Array<{ product_id: string; quantity: number }> };

function localTime(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function inputValues(promotion: Promotion) {
  return {
    id: promotion.id, name: promotion.name, code: promotion.code ?? '', type: promotion.discount_type,
    value: String(promotion.discount_value), minimum: String(promotion.minimum_subtotal),
    starts: localTime(promotion.starts_at), ends: localTime(promotion.ends_at), active: promotion.is_active,
    max: String(promotion.max_uses ?? ''), perCustomer: String(promotion.max_uses_per_customer ?? ''),
    units: String(promotion.minimum_units ?? ''),
    products: promotion.required_products ?? [],
  };
}

export function StorePromotionsAdmin({ products = [] }: { products?: Array<{ id: string; name: string }> }) {
  const [promotions, setPromotions] = useState<Promotion[]>();
  const [draft, setDraft] = useState(empty);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [productId, setProductId] = useState('');
  const [productUnits, setProductUnits] = useState('1');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.get<Promotion[]>(endpoint)
      .then((result) => { if (active) setPromotions(result); })
      .catch(() => { if (active) setError('Unable to load promotions.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);

  function field(key: keyof typeof draft, value: string | boolean) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const starts = draft.starts ? new Date(draft.starts) : null;
    const ends = draft.ends ? new Date(draft.ends) : null;
    if (starts && ends && starts >= ends) {
      setError('End time must be after start time.');
      return;
    }
    setSaving(true);
    setError('');
    const body = {
      name: draft.name, code: draft.code.trim().toUpperCase() || null, discount_type: draft.type,
      discount_value: Number(draft.value), minimum_subtotal: Number(draft.minimum),
      minimum_units: draft.units ? Number(draft.units) : null,
      required_products: draft.products,
      starts_at: starts?.toISOString() ?? null, ends_at: ends?.toISOString() ?? null,
      max_uses: draft.max ? Number(draft.max) : null, max_uses_per_customer: draft.perCustomer ? Number(draft.perCustomer) : null,
      is_active: draft.active,
    };
    try {
      const saved = draft.id ? await api.put<Promotion>(endpoint + '/' + draft.id, body)
        : await api.post<Promotion>(endpoint, body);
      setDraft(inputValues(saved));
      setRefresh((current) => current + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save promotion.');
    } finally {
      setSaving(false);
    }
  }

  return <GlassCard className="mt-6 space-y-4 p-5">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-xl font-semibold">Store promotions</h2>
      <Button size="sm" variant="outline" disabled={loading || saving} onClick={() => setRefresh((n) => n + 1)}>Refresh promotions</Button>
    </div>
    {loading && <p role="status" className="text-sm">Loading promotions…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {promotions?.length === 0 && <p className="text-sm">No promotions yet.</p>}
    <ul className="divide-y">
      {promotions?.map((entry) => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
        <span>{entry.name} · {entry.code ?? 'Automatic'} · {entry.discount_type === 'percent'
          ? `${Number(entry.discount_value)}%` : `$${Number(entry.discount_value).toFixed(2)}`}
          {' · '}{entry.uses}{entry.max_uses ? ` of ${entry.max_uses}` : ''} uses{entry.is_active ? '' : ' · Inactive'}
        </span>
        <Button size="sm" variant="outline" disabled={saving || loading} onClick={() => {
          setDraft(inputValues(entry)); setError('');
        }}>Edit promotion</Button>
      </li>)}
    </ul>
    <form className="space-y-3" onSubmit={(event) => void save(event)}>
      <fieldset className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3" disabled={saving || loading}>
        <legend className="mb-2 font-semibold">{draft.id ? 'Edit promotion' : 'New promotion'}</legend>
        <label>Promotion name<Input value={draft.name} required maxLength={120} onChange={(event) => field('name', event.target.value)} /></label>
        <label>Coupon code<Input value={draft.code} minLength={3} maxLength={40} pattern={'[A-Za-z0-9\\-]{3,40}'}
          placeholder="Leave blank for automatic" onChange={(event) => field('code', event.target.value)} /></label>
        <label>Discount type<select className="block h-9 w-full rounded border px-2" value={draft.type}
          onChange={(event) => field('type', event.target.value)}>
          <option value="percent">Percentage</option><option value="fixed">Fixed amount</option>
        </select></label>
        <label>{draft.type === 'percent' ? 'Discount (%)' : 'Discount amount'}
          <Input type="number" value={draft.value} min="0.01" max={draft.type === 'percent' ? '100' : '99999999.99'} step="0.01"
            required onChange={(event) => field('value', event.target.value)} /></label>
        <label>Minimum merchandise subtotal<Input type="number" value={draft.minimum} min="0" max="99999999.99" step="0.01"
          required onChange={(event) => field('minimum', event.target.value)} /></label>
        <label>Minimum total units<Input type="number" value={draft.units} min="1" max="10000" step="1"
          placeholder="Any quantity" onChange={(event) => field('units', event.target.value)} /></label>
        <label>Total use limit<Input type="number" min="1" max="2147483647" step="1" value={draft.max}
          placeholder="Unlimited" onChange={(event) => field('max', event.target.value)} /></label>
        <label>Limit per customer<Input type="number" min="1" max="2147483647" step="1" value={draft.perCustomer}
          placeholder="Unlimited" onChange={(event) => field('perCustomer', event.target.value)} /></label>
        <label>Starts (local time)<Input type="datetime-local" value={draft.starts} onChange={(event) => field('starts', event.target.value)} /></label>
        <label>Ends (local time)<Input type="datetime-local" value={draft.ends} onChange={(event) => field('ends', event.target.value)} /></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={draft.active}
          onChange={(event) => field('active', event.target.checked)} /> Active</label>
      </fieldset>
      <fieldset className="space-y-2 rounded border p-3 text-sm" disabled={saving || loading}>
        <legend className="px-1 font-medium">Required bundle products</legend>
        {draft.products.map(row => <div key={row.product_id} className="flex flex-wrap items-center gap-2">
          <span>{products.find(product => product.id === row.product_id)?.name ?? row.product_id} × {row.quantity}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(current => ({
            ...current, products: current.products.filter(product => product.product_id !== row.product_id),
          }))}>Remove</Button>
        </div>)}
        {products.length > 0 && <div className="flex flex-wrap items-end gap-2">
          <label>Product<select className="mt-1 block rounded border p-2" value={productId}
            onChange={event => setProductId(event.target.value)}>
            <option value="">Select a product</option>
            {products.filter(product => !draft.products.some(row => row.product_id === product.id))
              .map(product => <option value={product.id} key={product.id}>{product.name}</option>)}
          </select></label>
          <label>Units<Input type="number" min={1} max={1000} value={productUnits}
            onChange={event => setProductUnits(event.target.value)} /></label>
          <Button type="button" size="sm" variant="outline"
            disabled={!productId || draft.products.length >= 20 || !Number.isInteger(Number(productUnits)) || Number(productUnits) < 1 || Number(productUnits) > 1000}
            onClick={() => {
              setDraft(current => ({ ...current, products: [...current.products, { product_id: productId, quantity: Number(productUnits) }] }));
              setProductId('');
              setProductUnits('1');
            }}>Add requirement</Button>
        </div>}
      </fieldset>
      <Button type="submit" disabled={saving || loading}>Save promotion</Button>
      {draft.id && <Button type="button" variant="ghost" disabled={saving} onClick={() => {
        setDraft(empty); setError('');
      }}>Create another</Button>}
    </form>
  </GlassCard>;
}
