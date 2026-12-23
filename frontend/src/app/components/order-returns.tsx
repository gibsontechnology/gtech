import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../utils/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';

type Item = { id: string; product_name: string; variant_title?: string | null; quantity: number };
type ReturnEntry = {
  id: string; order_item_id: string; quantity: number; reason: string;
  status: 'requested' | 'approved' | 'rejected' | 'received'; restocked_quantity: number | null;
};
type Refund = {
  id: string; return_id: string | null; amount: string; currency: string; provider_reference: string | null;
  provider?: string;
  status: 'queued' | 'pending' | 'review' | 'succeeded' | 'failed';
};
type AfterSales = {
  status: string; payment_status: string; payment_provider: string | null; payment_currency: string | null;
  can_return: boolean; remaining: string; gift_remaining?: string; returns: ReturnEntry[]; refunds: Refund[];
};

const refundLabels: Record<Refund['status'], string> = {
  queued: 'Queued', pending: 'Awaiting provider', review: 'Needs staff review', succeeded: 'Refunded', failed: 'Failed',
};

function itemName(item?: Item) {
  return item ? [item.product_name, item.variant_title].filter(Boolean).join(' · ') : 'Order item';
}

export function OrderReturns({ orderId, items, staff = false, canRefund = false }: {
  orderId: string; items: Item[]; staff?: boolean; canRefund?: boolean;
}) {
  const prefix = staff ? '/admin' : '/ecommerce';
  const path = `${prefix}/orders/${orderId}`;
  const [data, setData] = useState<AfterSales>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.get<AfterSales>(`${path}/returns`)
      .then((result) => { if (active) setData(result); })
      .catch(() => { if (active) setError('Unable to load returns and refunds.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [path, refresh]);

  async function save(action: () => Promise<AfterSales>) {
    setSaving(true);
    setError('');
    try {
      setData(await action());
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save this update.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  const findItem = (id: string) => items.find((item) => item.id === id);
  const eligibleItems = items.map((item) => ({
    ...item,
    remaining: item.quantity - (data?.returns ?? []).reduce((used, entry) =>
      entry.order_item_id === item.id && entry.status !== 'rejected' ? used + entry.quantity : used, 0),
  })).filter((item) => item.remaining > 0);

  return <section aria-label="Returns and refunds" className="space-y-3 rounded-lg border p-4">
    <h3 className="font-semibold">Returns and refunds</h3>
    {loading && <p role="status" className="text-sm">Loading returns and refunds…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {data && <>
      {data.returns.length + data.refunds.length === 0 && <p className="text-sm">No returns or refunds yet.</p>}
      {data.returns.map((entry) => <div key={entry.id} className="border-b pb-2 text-sm">
        <p>{entry.quantity} × {itemName(findItem(entry.order_item_id))} · <span className="capitalize">{entry.status}</span></p>
        <p className="break-words text-black/60">{entry.reason}</p>
        {staff && entry.status === 'received' && <p>{entry.restocked_quantity} put back in stock</p>}
        {staff && entry.status === 'requested' && <div className="mt-2 flex gap-2">
          {(['approved', 'rejected'] as const).map((status) => <Button key={status} size="sm" variant="outline"
            disabled={saving || loading} onClick={() => void save(() => api.patch(`${path}/returns/${entry.id}`, { status }))}>
            {status === 'approved' ? 'Approve return' : 'Reject return'}
          </Button>)}
        </div>}
        {staff && entry.status === 'approved' && <ReceiveReturn entry={entry} disabled={saving || loading}
          receive={(restock_quantity) => save(() => api.patch(`${path}/returns/${entry.id}`, { status: 'received', restock_quantity }))} />}
      </div>)}
      {data.refunds.map((refund) => <div key={refund.id} className="border-b pb-2 text-sm">
        <p>{refund.currency} {refund.amount} · {refund.status === 'review' && !staff ? 'Awaiting confirmation' : refundLabels[refund.status]}</p>
        {staff && refund.provider_reference && <p>Reference {refund.provider_reference}</p>}
        {refund.provider === 'gift_card' && <p>Restored to the original gift card</p>}
        {canRefund && refund.status === 'review' && <ReconcileRefund initialReference={refund.provider_reference}
          disabled={saving || loading} verify={(reference) => save(() => api.patch(`${path}/refunds/${refund.id}`, { reference }))} />}
      </div>)}
      {!staff && data.can_return && !!eligibleItems.length && <ReturnRequest items={eligibleItems} disabled={saving || loading}
        submit={(body) => save(() => api.post(`${path}/returns`, body))} />}
      {canRefund && data.payment_status === 'completed' &&
        ['delivered', 'completed'].includes(data.status) && (Number(data.remaining) > 0 || Number(data.gift_remaining) > 0) && <RefundRequest data={data}
          disabled={saving || loading} submit={(body) => save(() => api.post(`${path}/refunds`, body))} />}
    </>}
    <Button type="button" size="sm" variant="outline" disabled={saving || loading} onClick={() => setRefresh((n) => n + 1)}>
      Refresh returns and refunds
    </Button>
  </section>;
}

type ReturnBody = { request_id: string; order_item_id: string; quantity: number; reason: string };

function ReturnRequest({ items, disabled, submit }: {
  items: (Item & { remaining: number })[]; disabled: boolean; submit: (body: ReturnBody) => Promise<boolean>;
}) {
  const [selected, setSelected] = useState('');
  const [units, setUnits] = useState('1');
  const [reason, setReason] = useState('');
  const [requestId, setRequestId] = useState<string>();
  const item = items.find(({ id }) => id === selected);
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!item) return;
    const id = requestId ?? crypto.randomUUID();
    setRequestId(id);
    if (await submit({ request_id: id, order_item_id: item.id, quantity: Number(units), reason })) {
      setSelected('');
      setUnits('1');
      setReason('');
      setRequestId(undefined);
    }
  }
  return <form onSubmit={(event) => void send(event)} className="space-y-2">
    <fieldset disabled={disabled} className="grid gap-2 text-sm sm:grid-cols-2">
      <legend className="mb-2 font-semibold">Request a return</legend>
      <label>Order item
        <select required className="mt-1 block w-full rounded border p-2" value={selected} onChange={(event) => {
          setSelected(event.target.value);
          setUnits('1');
          setRequestId(undefined);
        }}>
          <option value="">Choose an item</option>
          {items.map((item) => <option key={item.id} value={item.id}>{itemName(item)} ({item.remaining} eligible)</option>)}
        </select>
      </label>
      <label>Quantity<Input value={units} type="number" min="1" max={item?.remaining ?? 1} required
        onChange={(event) => { setUnits(event.target.value); setRequestId(undefined); }} /></label>
      <label className="sm:col-span-2">Return reason<Textarea value={reason} minLength={3} maxLength={500} required
        onChange={(event) => { setReason(event.target.value); setRequestId(undefined); }} /></label>
    </fieldset>
    <Button type="submit" size="sm" disabled={disabled || !item}>Submit return request</Button>
  </form>;
}

function ReceiveReturn({ entry, disabled, receive }: {
  entry: ReturnEntry; disabled: boolean; receive: (count: number) => Promise<boolean>;
}) {
  const [count, setCount] = useState('0');
  return <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => {
    event.preventDefault();
    void receive(Number(count));
  }}>
    <label>Sellable units to restock
      <Input type="number" min="0" max={entry.quantity} required value={count} disabled={disabled}
        onChange={(event) => setCount(event.target.value)} />
    </label>
    <Button type="submit" size="sm" disabled={disabled}>Mark received</Button>
  </form>;
}

type RefundBody = {
  request_id: string; amount: string; reason: string; return_id?: string; manual_reference?: string; currency?: string; gift_card?: boolean;
};

function RefundRequest({ data, disabled, submit }: { data: AfterSales; disabled: boolean; submit: (body: RefundBody) => Promise<boolean> }) {
  const [draft, setDraft] = useState({ amount: '', reason: '', returnId: '', reference: '', currency: '' });
  const [requestId, setRequestId] = useState<string>();
  const [destination, setDestination] = useState<'payment' | 'gift_card'>('payment');
  const hasPayment = Number(data.remaining) > 0;
  const hasGift = Number(data.gift_remaining) > 0;
  const restoreGift = hasGift && (!hasPayment || destination === 'gift_card');
  const manual = !restoreGift && data.payment_provider === 'momo';
  const eligible = data.returns.filter((entry) => entry.status === 'received' &&
    !data.refunds.some((refund) => refund.return_id === entry.id && refund.status !== 'failed' &&
      (refund.provider === 'gift_card') === restoreGift));
  function field(key: keyof typeof draft, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    setRequestId(undefined);
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    const id = requestId ?? crypto.randomUUID();
    setRequestId(id);
    if (await submit({
      request_id: id, amount: draft.amount, reason: draft.reason, return_id: draft.returnId || undefined,
      ...(manual && { manual_reference: draft.reference }),
      ...(restoreGift && { gift_card: true }),
      currency: data.payment_currency ?? (draft.currency || undefined),
    })) {
      setDraft({ amount: '', reason: '', returnId: '', reference: '', currency: '' });
      setRequestId(undefined);
    }
  }
  return <form onSubmit={(event) => void send(event)} className="space-y-2">
    <fieldset disabled={disabled} className="grid gap-2 text-sm sm:grid-cols-2">
      <legend className="mb-2 font-semibold">Issue refund</legend>
      {hasGift && hasPayment && <label>Refund to
        <select className="mt-1 block w-full rounded border p-2" value={destination} onChange={(event) => {
          setDestination(event.target.value === 'gift_card' ? 'gift_card' : 'payment');
          setDraft((current) => ({ ...current, amount: '', returnId: '' }));
          setRequestId(undefined);
        }}>
          <option value="payment">Original payment method</option>
          <option value="gift_card">Original gift card</option>
        </select>
      </label>}
      <label>Amount<Input type="number" min="0.01" max={restoreGift ? data.gift_remaining : data.remaining} step="0.01" value={draft.amount}
        required onChange={(event) => field('amount', event.target.value)} /></label>
      <label>Linked return (optional)
        <select className="mt-1 block w-full rounded border p-2" value={draft.returnId} onChange={(event) => field('returnId', event.target.value)}>
          <option value="">Order adjustment</option>
          {eligible.map((entry) => <option key={entry.id} value={entry.id}>{entry.quantity} units · {entry.id.slice(0, 8)}</option>)}
        </select>
      </label>
      {!data.payment_currency && <label>Original payment currency
        <select className="mt-1 block w-full rounded border p-2" value={draft.currency} required
          onChange={(event) => field('currency', event.target.value)}>
          <option value="">Select currency</option><option value="USD">USD</option><option value="EUR">EUR</option><option value="LRD">LRD</option>
        </select>
      </label>}
      {manual && <label>Confirmed refund reference<Input value={draft.reference} minLength={3} maxLength={255}
        required onChange={(event) => field('reference', event.target.value)} /></label>}
      <label className="sm:col-span-2">Refund reason<Textarea value={draft.reason} minLength={3} maxLength={500} required
        onChange={(event) => field('reason', event.target.value)} /></label>
    </fieldset>
    <Button type="submit" size="sm" disabled={disabled}>{restoreGift ? 'Restore gift card credit' : manual ? 'Record refund' : 'Queue refund'}</Button>
  </form>;
}

function ReconcileRefund({ initialReference, disabled, verify }: {
  initialReference: string | null; disabled: boolean; verify: (reference: string) => Promise<boolean>;
}) {
  const [reference, setReference] = useState(initialReference ?? '');
  return <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(event) => {
    event.preventDefault();
    void verify(reference.trim());
  }}>
    <label>Provider refund reference<Input required value={reference} minLength={3} maxLength={255} disabled={disabled}
      onChange={(event) => setReference(event.target.value)} /></label>
    <Button type="submit" size="sm" disabled={disabled}>Verify with provider</Button>
  </form>;
}
