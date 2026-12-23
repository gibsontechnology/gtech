import { useState } from 'react';
import { api } from '../utils/api';
import { Button } from './ui/button';
import { Input } from './ui/input';

type Account = { code:string; invited:number; rewarded:number; reward_cents:number; currency:string;
  available:Array<{ code:string;suffix:string;currency:string;amount_cents:number }> };

export function StoreReferrals() {
  const [account,setAccount]=useState<Account>();
  const [code,setCode]=useState('');
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  async function run(action:()=>Promise<void>) {
    setBusy(true);setError('');setMessage('');
    try {await action();}
    catch(failure){setError(failure instanceof Error?failure.message:'Unable to update referrals.');}
    finally{setBusy(false);}
  }
  return <details className="my-4 space-y-3 rounded border p-3" onToggle={event=>{
    if(event.currentTarget.open && !account) void run(async()=>setAccount(await api.get<Account>('/ecommerce/referrals')));
  }}>
    <summary className="cursor-pointer font-semibold">Store referrals</summary>
    {account && <>
      {account.reward_cents>0 && <>
        <p>Your invite code <code className="break-all">{account.code}</code></p>
        <p>{account.invited} referred accounts · {account.rewarded} rewards issued</p>
        <form className="flex flex-wrap items-end gap-2" onSubmit={event=>{
          event.preventDefault();
          void run(async()=>{
            await api.post('/ecommerce/referrals/claim',{code});
            setCode('');setMessage('Referral saved for your first eligible order.');
          });
        }}>
          <label>Referral code from a friend<Input required maxLength={24} value={code} onChange={event=>setCode(event.target.value)} /></label>
          <Button type="submit" size="sm" disabled={busy}>Claim referral</Button>
        </form>
      </>}
      {account.reward_cents===0 && <p>The referral program is currently closed.</p>}
      {account.available.map(card=><p key={card.code} className="break-all text-sm">
        Referral gift card · <code>{card.code}</code>
      </p>)}
    </>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </details>;
}
