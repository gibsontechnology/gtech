import { useState } from 'react';
import { api } from '../utils/api';
import { Button } from './ui/button';
import { Input } from './ui/input';

type Balance = { variant_id: string | null; title: string; sku: string | null; current_stock: number; ledger_stock: number | null };
type Audit = { balances: Balance[]; movements: Array<{
  id: string; variant_id: string | null; stock_before: number | null; stock_after: number; reason: string; recorded_at: string;
}> };

export function StoreInventory({ productId, onCountSaved }: { productId: string; onCountSaved: () => void }) {
  const path = `/ecommerce/admin/products/${productId}/inventory`;
  const [audit, setAudit] = useState<Audit>();
  const [sku, setSku] = useState('base');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selected = audit?.balances.find(balance => (balance.variant_id ?? 'base') === sku);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to load inventory.'); }
    finally { setBusy(false); }
  }

  return <section className="space-y-2 border-t pt-3">
    <h3 className="font-semibold">Count and reconcile inventory</h3>
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => {
      setAudit(await api.get<Audit>(path));
    })}>{audit ? 'Refresh ledger' : 'Load inventory ledger'}</Button>
    {audit && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
      event.preventDefault();
      if (!selected) return;
      void run(async () => {
        await api.post(`${path}/reconcile`, {
          variant_id: selected.variant_id, counted_stock: Number(quantity), current_stock: selected.current_stock, reason,
        });
        setReason('');
        setQuantity('');
        onCountSaved();
        setAudit(await api.get<Audit>(path));
      });
    }}>
      <label className="text-sm">SKU
        <select value={sku} onChange={(event) => { setSku(event.target.value); setQuantity(''); }}
          className="mt-1 block rounded border p-2">
          {audit.balances.map(balance => <option key={balance.variant_id ?? 'base'} value={balance.variant_id ?? 'base'}>
            {balance.sku || balance.title} ({balance.current_stock} available)
          </option>)}
        </select>
      </label>
      <label className="text-sm">Counted available stock<Input type="number" min={0} max={2147483647} required value={quantity}
        onChange={event => setQuantity(event.target.value)} /></label>
      <label className="text-sm">Reason<Input required minLength={3} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <Button type="submit" size="sm" disabled={busy}>Record count</Button>
    </form>}
    {selected && selected.ledger_stock !== selected.current_stock && <p role="alert">The current balance differs from the ledger.</p>}
    {audit && <ul className="max-h-64 divide-y overflow-y-auto text-sm" aria-label="Stock movements">
      {audit.movements.filter(movement => movement.variant_id === selected?.variant_id).map(movement => <li key={movement.id} className="py-1">
        {new Date(movement.recorded_at).toLocaleString()} · {movement.reason} · {movement.stock_before ?? 'Opening'} → {movement.stock_after}
      </li>)}
    </ul>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}
