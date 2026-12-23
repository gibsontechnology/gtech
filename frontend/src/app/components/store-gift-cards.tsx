import { useState } from 'react';
import { api } from '../utils/api';
import { Button } from './ui/button';
import { Input } from './ui/input';

type GiftCard = { id:string; suffix:string; currency:string; balance_cents:number; disabled_at:string | null };

export function StoreGiftCards() {
  const path='/ecommerce/admin/gift-cards';
  const [cards,setCards]=useState<GiftCard[]>();
  const [issued,setIssued]=useState('');
  const [amount,setAmount]=useState('');
  const [expiry,setExpiry]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [disableId,setDisableId]=useState('');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch(failure) { setError(failure instanceof Error ? failure.message : 'Unable to update gift cards.'); }
    finally { setBusy(false); }
  }

  async function refresh() { setCards(await api.get<GiftCard[]>(path)); }

  return <details className="my-5 space-y-3 rounded border p-4" onToggle={event => {
    if (event.currentTarget.open && !cards) void run(refresh);
  }}>
    <summary className="cursor-pointer font-semibold">Gift cards</summary>
    <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
      event.preventDefault();
      void run(async () => {
        const card=await api.post<{code:string}>(path,{
          amount_cents:Math.round(Number(amount)*100),expires_at:expiry ? new Date(expiry).toISOString() : null,
        });
        setIssued(card.code);
        setAmount('');setExpiry('');
        await refresh();
      });
    }}>
      <label>Value in store currency<Input required type="number" min={0.01} max={100000} step={0.01} value={amount}
        onChange={event => setAmount(event.target.value)} /></label>
      <label>Expiration (optional)<Input type="datetime-local" value={expiry}
        onChange={event => setExpiry(event.target.value)} /></label>
      <Button type="submit" disabled={busy}>Issue gift card</Button>
    </form>
    {issued && <p role="status" className="break-all"><strong>Copy this code now</strong> <code>{issued}</code></p>}
    {cards?.map(card => <div className="flex flex-wrap items-center gap-2 border-t py-2 text-sm" key={card.id}>
      <span>Ending in {card.suffix} · {card.currency} {(card.balance_cents/100).toFixed(2)} remaining</span>
      {card.disabled_at ? <span>Disabled</span> : <Button type="button" size="sm" variant="outline"
        disabled={busy} onClick={() => setDisableId(card.id)}>Disable</Button>}
      {disableId===card.id && <>
        <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => void run(async () => {
          await api.delete(`${path}/${card.id}`);setDisableId('');await refresh();
        })}>Confirm disable</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setDisableId('')}>Keep card</Button>
      </>}
    </div>)}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </details>;
}
