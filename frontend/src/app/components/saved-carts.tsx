import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../utils/api';
import { useCartStore, type CartData } from '../store/cartStore';
import { GlassCard } from './glass-card';
import { Button } from './ui/button';
import { Input } from './ui/input';

type SavedItem = {
  product_id: string; variant_id: string | null; product_name: string;
  variant_title: string | null; sku: string | null; quantity: number;
};
type SavedCart = { id: string; name: string; items: SavedItem[] };
type RestoreResult = { cart: CartData; skipped: SavedItem[]; restored: number };
const endpoint = '/ecommerce/saved-carts';

function itemLabel(item: SavedItem) {
  return [item.product_name, item.variant_title, item.sku].filter(Boolean).join(' · ');
}

export function SavedCarts({ canSave, busy, onBusyChange }: {
  canSave: boolean; busy: boolean; onBusyChange: (busy: boolean) => void;
}) {
  const [carts, setCarts] = useState<SavedCart[]>();
  const [name, setName] = useState('');
  const [saveId, setSaveId] = useState<string>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [skipped, setSkipped] = useState<SavedItem[]>([]);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    api.get<SavedCart[]>(endpoint)
      .then((result) => { if (active) { setCarts(result); setError(''); } })
      .catch(() => { if (active) setError('Unable to load saved carts.'); });
    return () => { active = false; };
  }, [refresh]);

  async function change(action: () => Promise<void>) {
    onBusyChange(true);
    setError('');
    setNotice('');
    setSkipped([]);
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to update saved carts.'); }
    finally { onBusyChange(false); }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    const id = saveId ?? crypto.randomUUID();
    setSaveId(id);
    void change(async () => {
      const next = await api.post<SavedCart>(endpoint, { id, name: name.trim() });
      setCarts((current) => [next, ...(current ?? []).filter((cart) => cart.id !== next.id)]);
      setNotice(`${next.name} saved.`);
      setName('');
      setSaveId(undefined);
    });
  }

  function restore(id: string) {
    return change(async () => {
      const result = await api.post<RestoreResult>(`${endpoint}/${id}/restore`, {});
      useCartStore.setState({ cart: result.cart });
      setSkipped(result.skipped);
      if (result.restored) setNotice('Your active cart was updated with current prices.');
      else if (!result.skipped.length) setNotice('These quantities are already in your active cart.');
    });
  }

  function remove(id: string) {
    return change(async () => {
      await api.delete(`${endpoint}/${id}`);
      setCarts((current) => current?.filter((cart) => cart.id !== id));
      setNotice('Saved cart removed.');
    });
  }

  return <GlassCard className="mt-8 space-y-4 p-5">
    <h2 className="text-xl font-semibold">Saved carts</h2>
    {canSave && <form className="flex flex-wrap items-end gap-2" onSubmit={save}>
      <label className="text-sm">Cart name
        <Input value={name} required maxLength={80} disabled={busy || !carts} onChange={(event) => {
          setName(event.target.value); setSaveId(undefined);
        }} />
      </label>
      <Button type="submit" disabled={busy || !carts || !name.trim()}>Save current cart</Button>
    </form>}
    {error && <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-destructive">{error}</p>
      {!carts && <Button size="sm" variant="outline" disabled={busy} onClick={() => {
        setError(''); setRefresh((current) => current + 1);
      }}>Retry load</Button>}
    </div>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {skipped.length > 0 && <div role="status" className="text-sm">
      <p>These selections are unavailable in the requested quantities.</p>
      <ul className="list-disc pl-5">{skipped.map((item) => <li key={`${item.product_id}:${item.variant_id}`}>
        {itemLabel(item)} × {item.quantity}
      </li>)}</ul>
    </div>}
    {!carts && !error && <p role="status" className="text-sm">Loading saved carts…</p>}
    {carts?.length === 0 && <p className="text-sm text-black/60">You have no saved carts.</p>}
    <ul className="divide-y">
      {carts?.map((cart) => <li key={cart.id} className="space-y-2 py-3">
        <h3 className="font-medium">{cart.name}</h3>
        <ul className="text-sm text-black/60">
          {cart.items.map((item) => <li key={`${item.product_id}:${item.variant_id}`}>{itemLabel(item)} × {item.quantity}</li>)}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void restore(cart.id)}>Restore {cart.name}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove(cart.id)}>Delete {cart.name}</Button>
        </div>
      </li>)}
    </ul>
  </GlassCard>;
}
