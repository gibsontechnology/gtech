import { useEffect, useState } from 'react';
import { PackageCheck, RefreshCw, Truck } from 'lucide-react';
import { api } from '../utils/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { GlassCard } from './glass-card';
import { OrderTimeline } from './order-timeline';
import { OrderReturns } from './order-returns';
import { useAuthStore } from '../store/authStore';

type OrderStatus='pending'|'payment_pending'|'paid'|'processing'|'shipped'|'delivered'|'completed'|'cancelled'|'refunded';
type OrderItem={id:string;product_name:string;quantity:number;unit_price:string;total_price:string;variant_title?:string;sku?:string};
type Order={id:string;status:OrderStatus;payment_status:string;payment_provider:string|null;payment_currency?:string;payment_under_review?:boolean;billing_name:string|null;billing_email:string|null;phone_number:string|null;shipping_address:Record<string,string>|null;tracking_number:string|null;shipping_carrier:string|null;total:string;created_at:string;updated_at?:string;items:OrderItem[];shipping_method?:{service:string}|null;shipping_amount?:string};
type Operations = { days: number; metrics: Array<{
  currency: string; checkouts: number; paid: number; cancelled: number; failed_payment: number;
  average_order_value: string; net: string; paying_customers: number; net_per_buyer: string;
}>; providers: Array<{ provider: string; pending: number; awaiting_review: number }>;
  lifetime: Array<{ currency: string; customers: number; repeat_customers: number; lifetime_net_per_customer: string }>;
};
type Health = { provider: string; status: string; checked_at: string; latency_ms: number };
type Indicators = { recent_checkouts: number; recent_failed_orders: number; recent_open_orders: number; repeated_reference: boolean };
const pageSize = 50;

const nextStatuses:Partial<Record<OrderStatus,OrderStatus[]>>={
  payment_pending:['cancelled'],pending:['cancelled'],paid:['processing'],processing:['shipped','completed'],shipped:['delivered'],delivered:['completed'],
};

function OrderPaymentIndicators({ orderId }: { orderId: string }) {
  const [data, setData] = useState<Indicators>();
  const [error, setError] = useState('');
  return <details className="mt-3 rounded border p-2 text-sm" onToggle={event => {
    if (!event.currentTarget.open) return;
    setError('');
    api.get<Indicators>(`/admin/orders/${orderId}/payment/indicators`).then(setData)
      .catch(failure => setError(failure instanceof Error ? failure.message : 'Unable to load review indicators.'));
  }}>
    <summary className="cursor-pointer font-medium">Payment review indicators</summary>
    {data && <div className="mt-2">
      <p>Customer activity in the last 24 hours: {data.recent_checkouts} checkouts, {data.recent_failed_orders} with failures,
        {' '}{data.recent_open_orders} awaiting payment.</p>
      {data.repeated_reference && <p role="alert">Another order uses the same provider reference.</p>}
    </div>}
    {error && <p role="alert">{error}</p>}
  </details>;
}

export function AdminOrdersTab(){
  const canRefund = useAuthStore((state) => Boolean(state.user?.is_admin));
  const [orders,setOrders]=useState<Order[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [filter,setFilter]=useState('all'),[saving,setSaving]=useState<string|null>(null);
  const [payment, setPayment] = useState('all');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [operations, setOperations] = useState<Operations>();
  const [metricsError, setMetricsError] = useState('');
  const [health, setHealth] = useState<Health[]>();
  const [reconcileMessage, setReconcileMessage] = useState('');
  const [timelineId,setTimelineId]=useState<string|null>(null);
  const [drafts,setDrafts]=useState<Record<string,{status:string;tracking_number:string;shipping_carrier:string}>>({});

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ limit: String(pageSize), skip: String(pageSize * page) });
    if (filter !== 'all') query.set('status', filter);
    if (payment !== 'all') query.set('payment', payment);
    if (search) query.set('search', search);
    setLoading(true);
    setError('');
    api.get<Order[]>(`/admin/orders?${query}`)
      .then(rows => { if (active) setOrders(rows); })
      .catch(failure => { if (active) setError(failure.message || 'Unable to load orders.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filter, payment, search, page, revision]);

  async function loadOperations() {
    setMetricsError('');
    try {
      const [summary, providers] = await Promise.all([
        api.get<Operations>('/admin/orders/operations'), api.get<Health[]>('/admin/orders/provider-health'),
      ]);
      setOperations(summary);
      setHealth(providers);
    }
    catch (failure) { setMetricsError(failure instanceof Error ? failure.message : 'Unable to load store metrics.'); }
  }

  async function reconcile(orderId: string) {
    setSaving(orderId);
    setReconcileMessage('');
    try {
      const result = await api.post<{ status: string; outcome: string }>(`/admin/orders/${orderId}/payment/reconcile`, {});
      setReconcileMessage(`Provider status ${result.status} · ${result.outcome.replace('_', ' ')}`);
      setRevision(current => current + 1);
    } catch (failure) {
      setReconcileMessage(failure instanceof Error ? failure.message : 'Unable to reconcile payment.');
    } finally { setSaving(null); }
  }

  const update=async(order:Order)=>{
    const draft=drafts[order.id],status=draft?.status as OrderStatus|undefined;
    if(!status)return;
    setSaving(order.id);setError('');
    try{
      const updated=await api.patch<Order>(`/admin/orders/${order.id}/status`,{status,tracking_number:draft.tracking_number||undefined,shipping_carrier:draft.shipping_carrier||undefined});
      setOrders((current)=>current.map((item)=>item.id===updated.id?updated:item));
      setDrafts((current)=>{const next={...current};delete next[order.id];return next;});
      setRevision(current => current + 1);
    }catch(e:any){setError(e.message||'Unable to update order.');}finally{setSaving(null);}
  };

  const visible=loading || error ? [] : orders;
  return <div>
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
      <div><h1 className="text-4xl">Orders & Fulfillment</h1><p className="text-black/50 mt-2">Process paid orders and record shipment tracking.</p></div>
      <div className="flex gap-2">
        <Select value={filter} onValueChange={value => { setFilter(value); setPage(0); }}><SelectTrigger className="w-44" aria-label="Order status"><SelectValue /></SelectTrigger><SelectContent>{['all','pending','payment_pending','paid','processing','shipped','delivered','completed','cancelled','refunded'].map((status)=><SelectItem key={status} value={status}>{status === 'all' ? 'All order statuses' : status.replace('_',' ')}</SelectItem>)}</SelectContent></Select>
        <Button variant="outline" onClick={() => setRevision(current => current + 1)} disabled={loading}><RefreshCw className={`w-4 h-4 mr-2 ${loading?'animate-spin':''}`}/>Refresh</Button>
      </div>
    </div>
    <form className="mb-4 flex flex-wrap items-end gap-2" onSubmit={event => {
      event.preventDefault();
      const value = searchDraft.trim();
      if (value.length === 1) return;
      setSearch(value);
      setPage(0);
    }}>
      <label className="text-sm">Find an order<Input value={searchDraft} maxLength={100} placeholder="Order ID, email or customer"
        onChange={event => setSearchDraft(event.target.value)} /></label>
      <label className="text-sm">Payment status
        <select className="mt-1 block rounded border p-2" value={payment} onChange={event => { setPayment(event.target.value); setPage(0); }}>
          <option value="all">All payments</option>
          {['pending','completed','failed','refunded'].map(value => <option value={value} key={value}>{value}</option>)}
        </select>
      </label>
      <Button variant="outline" type="submit">Search</Button>
    </form>
    <details className="mb-4 space-y-2 rounded-lg border p-4" onToggle={event => {
      if (event.currentTarget.open && !operations) void loadOperations();
    }}>
      <summary className="cursor-pointer font-semibold">Store metrics</summary>
      {metricsError && <p role="alert">{metricsError}</p>}
      {!!operations && <>
        <p className="text-sm">Orders placed in the last {operations.days} days</p>
        {!operations.metrics.length && <p className="text-sm">No orders in this period.</p>}
        {operations.metrics.map(row => <div key={row.currency} className="rounded border p-3 text-sm">
          <h3 className="font-medium">{row.currency}</h3>
          <p>{row.paid} paid of {row.checkouts} checkouts ({Math.round(row.paid / row.checkouts * 100)}%)</p>
          <p>{row.cancelled} cancelled · {row.failed_payment} with recorded payment failure</p>
          <p>{row.currency} {row.average_order_value} average paid order · {row.currency} {row.net} net collected</p>
          <p>{row.paying_customers} paying customers · {row.currency} {row.net_per_buyer} net per customer during this period</p>
        </div>)}
        {operations.providers.map(row => <p key={row.provider} className="text-sm">
          {row.provider}: {row.pending} pending · {row.awaiting_review} started over 24 hours ago
        </p>)}
        {operations.lifetime.map(row => <p key={row.currency} className="text-sm">
          {row.currency} {row.lifetime_net_per_customer} average historical net per customer across {row.customers} customers.
          {' '}{row.repeat_customers} made repeat purchases.
        </p>)}
      </>}
      <Button size="sm" variant="outline" onClick={() => void loadOperations()}>Refresh metrics</Button>
      {health && <div className="space-y-1 text-sm">
        <h3 className="font-semibold">Provider connectivity</h3>
        {!health.length && <p>Waiting for the first scheduled check.</p>}
        {health.map(row => <p key={row.provider}>
          {row.provider}: {row.status} · {new Date(row.checked_at).toLocaleString()}
          {row.status !== 'unconfigured' && ` · ${row.latency_ms} ms`}
        </p>)}
      </div>}
    </details>
    {error&&<p className="text-red-600 mb-4">{error}</p>}
    {reconcileMessage && <p role="status" className="mb-4 text-sm">{reconcileMessage}</p>}
    {!loading&&visible.length===0&&<GlassCard className="p-10 text-center text-black/50">No orders match this view.</GlassCard>}
    <div className="space-y-4">{visible.map((order)=>{
      const options=(nextStatuses[order.status]||[]).filter(status=>!order.payment_under_review||status==='cancelled');
      const draft=drafts[order.id]||{status:'',tracking_number:order.tracking_number||'',shipping_carrier:order.shipping_carrier||''};
      return <GlassCard key={order.id} className="p-5">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3"><PackageCheck className="w-5 h-5 text-primary"/><span className="font-mono font-semibold">{order.id.slice(0,8).toUpperCase()}</span><span className="text-xs px-2 py-1 rounded-full bg-black/5 capitalize">{order.status.replace('_',' ')}</span><span className="text-xs text-black/50 capitalize">Payment: {order.payment_status}</span></div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4 text-sm"><div><p className="text-black/40 text-xs">Customer</p><p>{order.billing_name||'—'}</p><p className="text-black/50 break-all">{order.billing_email||'—'}</p></div><div><p className="text-black/40 text-xs">Total</p><p className="font-semibold">${Number(order.total).toFixed(2)}</p><p className="text-black/50">{order.items.reduce((sum,item)=>sum+item.quantity,0)} item(s)</p></div><div><p className="text-black/40 text-xs">Ship to</p><p>{order.shipping_address?.address||'—'}</p><p className="text-black/50">{[order.shipping_address?.city,order.shipping_address?.country].filter(Boolean).join(', ')}</p></div><div><p className="text-black/40 text-xs">Tracking</p><p>{order.tracking_number||'Not assigned'}</p><p className="text-black/50">{order.shipping_carrier||''}</p></div></div>
            {order.shipping_method && <p className="mt-3 text-sm">Delivery · {order.shipping_method.service} · ${Number(order.shipping_amount ?? 0).toFixed(2)}</p>}
            <ul className="mt-3 space-y-1 text-sm">
              {order.items.map((item) => <li key={item.id}>
                {item.quantity} × {item.product_name}{item.variant_title && ` · ${item.variant_title}`}{item.sku && ` · ${item.sku}`}
              </li>)}
            </ul>
            <Button className="mt-3" size="sm" variant="outline" aria-expanded={timelineId === order.id}
              onClick={() => setTimelineId((current) => current === order.id ? null : order.id)}>
              {timelineId === order.id ? 'Hide order activity' : 'View order activity'}
            </Button>
            {timelineId === order.id && <div className="mt-3">
              <OrderTimeline path={`/admin/orders/${order.id}/timeline`} version={order.updated_at} />
              <OrderPaymentIndicators key={order.id} orderId={order.id} />
              {order.payment_under_review && <div className="my-2 space-y-1 text-sm">
                <p>Payment or fulfillment is on hold for review.</p>
                {canRefund && <Button variant="outline" size="sm" disabled={saving===order.id} onClick={async()=>{
                  setSaving(order.id);setReconcileMessage('');
                  try{
                    await api.post(`/admin/orders/${order.id}/payment/approve`,{});
                    setReconcileMessage('Payment review approved.');
                    setRevision(current=>current+1);
                  } catch(failure) {
                    setReconcileMessage(failure instanceof Error?failure.message:'Unable to approve payment review.');
                  } finally {setSaving(null);}
                }}>Approve review</Button>}
              </div>}
              {canRefund && order.status === 'payment_pending' && order.payment_provider && <Button className="mt-3"
                size="sm" variant="outline" disabled={saving === order.id} onClick={() => void reconcile(order.id)}>Verify provider payment</Button>}
              {order.payment_status==='completed' && ['delivered','completed'].includes(order.status) && <Button type="button"
                className="mt-3" size="sm" variant="outline" disabled={saving===order.id} onClick={async()=>{
                  setSaving(order.id);setReconcileMessage('');
                  try {
                    await api.post(`/ecommerce/admin/orders/${order.id}/referral-reward`,{});
                    setReconcileMessage('Referral reward issued.');
                  } catch(failure) {
                    setReconcileMessage(failure instanceof Error?failure.message:'Unable to issue the referral reward.');
                  } finally {setSaving(null);}
                }}>Issue eligible referral reward</Button>}
              <div className="mt-3"><OrderReturns orderId={order.id} items={order.items} staff canRefund={canRefund} /></div>
            </div>}
          </div>
          {options.length>0&&<div className="w-full xl:w-80 space-y-2 border-t xl:border-t-0 xl:border-l border-black/10 pt-4 xl:pt-0 xl:pl-5">
            <Select value={draft.status} onValueChange={(status)=>setDrafts((current)=>({...current,[order.id]:{...draft,status}}))}><SelectTrigger><SelectValue placeholder="Next status"/></SelectTrigger><SelectContent>{options.map((status)=><SelectItem key={status} value={status}>{status}</SelectItem>)}</SelectContent></Select>
            {draft.status==='shipped'&&<><Input placeholder="Tracking number" value={draft.tracking_number} onChange={(event)=>setDrafts((current)=>({...current,[order.id]:{...draft,tracking_number:event.target.value}}))}/><Input placeholder="Shipping carrier" value={draft.shipping_carrier} onChange={(event)=>setDrafts((current)=>({...current,[order.id]:{...draft,shipping_carrier:event.target.value}}))}/></>}
            <Button className="w-full" onClick={()=>update(order)} disabled={!draft.status||saving===order.id||(draft.status==='shipped'&&!draft.tracking_number.trim())}><Truck className="w-4 h-4 mr-2"/>{saving===order.id?'Updating…':'Update order'}</Button>
          </div>}
        </div>
      </GlassCard>;
    })}</div>
    <div className="mt-4 flex items-center gap-3">
      <Button size="sm" variant="outline" disabled={!page || loading} onClick={() => setPage(current => current - 1)}>Previous</Button>
      <span className="text-sm">Page {page + 1}</span>
      <Button size="sm" variant="outline" disabled={visible.length < pageSize || loading} onClick={() => setPage(current => current + 1)}>Next</Button>
    </div>
  </div>;
}
