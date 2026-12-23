import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuthStore } from '../../store/authStore';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Textarea } from '../ui/textarea';

type Course = { id:string; title:string };
type Bundle = { id:string; title:string; description:string; price_cents:number; currency:string; courses:Course[]; published:boolean; recurring_monthly:boolean };
const blank={title:'',description:'',price:'0',ids:[] as string[],published:false,monthly:false,id:''};

export function CourseBundlesAdmin({ courses }: { courses:Course[] }) {
  const base='/courses/admin/bundles';
  const [rows,setRows]=useState<Bundle[]>();
  const [draft,setDraft]=useState(blank);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('');
  const get=async()=>setRows(await api.get<Bundle[]>(base));

  async function run(action:()=>Promise<void>) {
    setStatus('');setBusy(true);
    try{await action();}
    catch(failure){setStatus(failure instanceof Error?failure.message:'Unable to update course bundles.');}
    finally{setBusy(false);}
  }

  return <details className="my-4 space-y-3 rounded border p-4" onToggle={event=>{
    if(event.currentTarget.open && !rows) void run(get);
  }}>
    <summary className="cursor-pointer font-semibold">Course bundles</summary>
    {rows?.map(row=><div className="flex flex-wrap items-center gap-2 border-b pb-2" key={row.id}>
      <span>{row.title} · {row.courses.length} courses · {row.published?'Published':'Draft'}</span>
      <Button variant="outline" size="sm" onClick={()=>setDraft({id:row.id,title:row.title,description:row.description,
        price:String(row.price_cents/100),ids:row.courses.map(course=>course.id),published:row.published,monthly:row.recurring_monthly})}>Edit</Button>
    </div>)}
    <form className="space-y-2" onSubmit={event=>{
      event.preventDefault();
      void run(async()=>{
        const body={title:draft.title,description:draft.description,price_cents:Math.round(Number(draft.price)*100),
          course_ids:draft.ids,published:draft.published,recurring_monthly:draft.monthly};
        if(draft.id) await api.put(`${base}/${draft.id}`,body);
        else await api.post(base,body);
        setDraft(blank);
        await get();
        setStatus('Bundle saved.');
      });
    }}>
      <label>Name<Input required value={draft.title} maxLength={160} onChange={event=>setDraft({...draft,title:event.target.value})} /></label>
      <label>Description<Textarea value={draft.description} maxLength={5000} onChange={event=>setDraft({...draft,description:event.target.value})} /></label>
      <label>Bundle price<Input type="number" required min={0} max={100000} step={0.01} value={draft.price}
        onChange={event=>setDraft({...draft,price:event.target.value})} /></label>
      <label className="block">Courses<select multiple className="mt-1 block w-full rounded border p-2" value={draft.ids}
        onChange={event=>setDraft({...draft,ids:[...event.currentTarget.selectedOptions].map(option=>option.value)})}>
        {courses.map(course=><option key={course.id} value={course.id}>{course.title}</option>)}
      </select></label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={draft.published}
        onChange={event=>setDraft({...draft,published:event.target.checked})} /> Published</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={draft.monthly}
        onChange={event=>setDraft({...draft,monthly:event.target.checked})} /> Bill monthly while access is active</label>
      <Button type="submit" disabled={busy || draft.ids.length<2 || (draft.monthly&&Number(draft.price)<0.5)}>Save bundle</Button>
      {draft.id && <Button type="button" variant="ghost" onClick={()=>setDraft(blank)}>New bundle</Button>}
    </form>
    {status && <p role="status">{status}</p>}
  </details>;
}

export function CourseBundlesCatalog() {
  const [bundles,setBundles]=useState<Bundle[]>([]);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const signedIn=useAuthStore(state=>state.isAuthenticated());
  const navigate=useNavigate();
  useEffect(()=>{api.get<Bundle[]>('/courses/bundles').then(data=>setBundles(Array.isArray(data)?data:[])).catch(()=>{});},[]);
  if(!bundles.length) return null;
  const returned=new URLSearchParams(location.search).get('bundle')==='success';
  return <section className="my-8 space-y-3">
    <h2 className="text-2xl font-semibold">Course bundles</h2>
    {returned && <p role="status">Once payment is confirmed, the bundle courses appear in My Learning.</p>}
    <div className="grid gap-3 md:grid-cols-2">
      {bundles.map(row=><article key={row.id} className="space-y-3 rounded-xl border bg-white p-5">
        <h3 className="text-lg font-semibold">{row.title}</h3>
        <p className="whitespace-pre-wrap text-sm">{row.description}</p>
        <ul className="list-inside list-disc text-sm">{row.courses.map(course=><li key={course.id}>{course.title}</li>)}</ul>
        <Button disabled={Boolean(busy)} onClick={async()=>{
          if(!signedIn){navigate('/login?redirect=/courses');return;}
          setBusy(row.id);setError('');setNotice('');
          try {
            const result=await api.post<{status:string;url?:string}>(`/courses/bundles/${row.id}/${row.recurring_monthly?'subscribe':'checkout'}`,{});
            if(['paid','subscribed'].includes(result.status)) navigate('/courses/my-learning');
            else if(result.status==='processing') setNotice('Course access will appear in My Learning after payment is confirmed.');
            else if(result.url) location.assign(result.url);
            else throw new Error('Bundle payment could not be opened.');
          } catch(failure) {setError(failure instanceof Error?failure.message:'Unable to open bundle checkout.');}
          finally{setBusy('');}
        }}>{row.price_cents ? `${row.recurring_monthly?'Subscribe':'Buy bundle'} · ${row.currency} ${(row.price_cents/100).toFixed(2)}${row.recurring_monthly?' / month':''}` : 'Enroll in bundle'}</Button>
      </article>)}
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </section>;
}

export function CourseSubscriptions() {
  type Subscription={id:string;title:string;paid_until:string|null;terminated_at:string|null;can_manage:boolean};
  const [rows,setRows]=useState<Subscription[]>();
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  return <details className="my-4 space-y-2 rounded border p-3" onToggle={async event=>{
    if(!event.currentTarget.open) return;
    try{setRows(await api.get<Subscription[]>('/courses/my/subscriptions'));}
    catch{setMessage('Unable to load subscriptions.');}
  }}>
    <summary className="cursor-pointer font-semibold">Course subscriptions</summary>
    {rows?.length===0 && <p className="text-sm">You have no course subscriptions.</p>}
    {rows?.map(row=><div className="flex flex-wrap items-center gap-2 border-t pt-2 text-sm" key={row.id}>
      <span>{row.title} · {row.terminated_at?'Ended':row.paid_until?`Paid through ${new Date(row.paid_until).toLocaleDateString()}`:'Awaiting payment'}</span>
      {row.can_manage && <Button size="sm" variant="outline" disabled={busy} onClick={async()=>{
        setBusy(true);setMessage('');
        try{const {url}=await api.post<{url:string}>(`/courses/my/subscriptions/${row.id}/portal`,{});location.assign(url);}
        catch(failure){setMessage(failure instanceof Error?failure.message:'Unable to open billing.');}
        finally{setBusy(false);}
      }}>Manage billing</Button>}
    </div>)}
    {message && <p role="alert" className="text-destructive">{message}</p>}
  </details>;
}
