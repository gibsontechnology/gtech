import { useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

type Tool = {title:string;client_id:string;deployment_id:string;login_url:string;target_url:string;redirect_url:string};
const empty:Tool={title:'',client_id:'',deployment_id:'',login_url:'',target_url:'',redirect_url:''};
const fields:Array<[keyof Tool,string]>=[['title','Tool name'],['client_id','Client ID'],['deployment_id','Deployment ID'],
  ['login_url','Login initiation URL'],['target_url','Target link URL'],['redirect_url','Registered redirect URL']];

export function LtiLessonSettings({lessonId}:{lessonId:string}) {
  const endpoint=`/lti/lessons/${lessonId}`;
  const [draft,setDraft]=useState<Tool>(empty);
  const [exists,setExists]=useState(false);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('');
  async function run(action:()=>Promise<void>) {
    setBusy(true);setStatus('');
    try{await action();}
    catch(failure){setStatus(failure instanceof Error?failure.message:'Unable to configure the learning tool.');}
    finally{setBusy(false);}
  }
  return <details className="my-4 space-y-2 rounded border p-3" onToggle={event=>{
    if(event.currentTarget.open) void run(async()=>{
      const row=await api.get<Tool|null>(endpoint);setExists(Boolean(row));setDraft(row??empty);
    });
  }}>
    <summary className="cursor-pointer font-semibold">External learning tool (LTI 1.3)</summary>
    <form className="grid gap-2 sm:grid-cols-2" onSubmit={event=>{
      event.preventDefault();
      void run(async()=>{await api.put(endpoint,draft);setExists(true);setStatus('Learning tool saved.');});
    }}>
      {fields.map(([key,label])=><label className="text-sm" key={key}>{label}<Input required
        type={key.endsWith('_url')?'url':'text'} value={draft[key]}
        onChange={event=>setDraft({...draft,[key]:event.target.value})} /></label>)}
      <Button type="submit" size="sm" disabled={busy}>Save tool</Button>
      {exists&&<Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void run(async()=>{
        await api.delete(endpoint);setExists(false);setDraft(empty);setStatus('Learning tool removed.');
      })}>Remove tool</Button>}
    </form>
    {status&&<p role="status" className="text-sm">{status}</p>}
  </details>;
}

export function LtiLessonLaunch({courseId,lessonId,kind='lti'}:{courseId:string;lessonId:string;kind?:'lti'|'cmi5'}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  return <div className="my-4">
    <Button variant="outline" disabled={busy} onClick={async()=>{
      setBusy(true);setError('');
      try{
        const {url}=await api.post<{url:string}>(`/${kind}/courses/${courseId}/lessons/${lessonId}/launch`,{});
        location.assign(url);
      }catch(failure){setError(failure instanceof Error?failure.message:'Unable to open the learning tool.');}
      finally{setBusy(false);}
    }}>{kind==='lti'?'Open external learning tool':'Open cmi5 learning activity'}</Button>
    {error&&<p role="alert" className="text-destructive">{error}</p>}
  </div>;
}

export function Cmi5LessonSettings({lessonId}:{lessonId:string}) {
  type Unit={title:string;launch_url:string;publisher_id:string;move_on:string};
  const endpoint=`/cmi5/lessons/${lessonId}`;
  const [draft,setDraft]=useState<Unit>({title:'',launch_url:'',publisher_id:'',move_on:'Completed'});
  const [exists,setExists]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [imported,setImported]=useState<Unit[]>([]);
  async function run(action:()=>Promise<void>) {
    setBusy(true);setNotice('');
    try{await action();}
    catch(failure){setNotice(failure instanceof Error?failure.message:'Unable to configure this cmi5 activity.');}
    finally{setBusy(false);}
  }
  return <details className="my-4 space-y-2 rounded border p-3" onToggle={event=>{
    if(event.currentTarget.open) void run(async()=>{
      const unit=await api.get<Unit|null>(endpoint);setExists(Boolean(unit));if(unit)setDraft(unit);
    });
  }}>
    <summary className="cursor-pointer font-semibold">Hosted cmi5 activity</summary>
    <label className="block text-sm">Import from cmi5.xml or a cmi5 ZIP
      <Input type="file" accept=".xml,.zip,application/xml,text/xml,application/zip" disabled={busy} onChange={event=>{
        const file=event.currentTarget.files?.[0];event.currentTarget.value='';
        if(file) void run(async()=>{
          const form=new FormData();form.append('package',file);
          const {units}=await api.postForm<{units:Unit[]}>(`${endpoint}/package`,form);
          setImported(units);setDraft(units[0]);
          setNotice(units.length===1?'Activity details filled in. Review them, then save.':`Found ${units.length} activities. Choose one, then save.`);
        });
      }} /></label>
    {imported.length>1&&<label className="block text-sm">Activity from package<select className="block w-full rounded border p-2"
      value={draft.publisher_id} onChange={event=>setDraft(imported.find(row=>row.publisher_id===event.target.value)??draft)}>
      {imported.map(row=><option key={row.publisher_id} value={row.publisher_id}>{row.title}</option>)}
    </select></label>}
    <form className="grid gap-2 sm:grid-cols-2" onSubmit={event=>{
      event.preventDefault();void run(async()=>{await api.put(endpoint,draft);setExists(true);setNotice('Activity saved.');});
    }}>
      {([['title','Activity name'],['launch_url','Hosted activity URL'],['publisher_id','Publisher activity ID']] as const)
        .map(([key,label])=><label className="text-sm" key={key}>{label}<Input required type={key==='title'?'text':'url'}
          value={draft[key]} onChange={event=>setDraft({...draft,[key]:event.target.value})} /></label>)}
      <label className="text-sm">Completion condition<select className="block rounded border p-2" value={draft.move_on}
        onChange={event=>setDraft({...draft,move_on:event.target.value})}>
        {['Completed','Passed','CompletedAndPassed','CompletedOrPassed','NotApplicable'].map(value=><option key={value}>{value}</option>)}
      </select></label>
      <Button type="submit" size="sm" disabled={busy}>Save cmi5 activity</Button>
      {exists&&<Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void run(async()=>{
        await api.delete(endpoint);setExists(false);setNotice('Activity removed.');
      })}>Remove activity</Button>}
    </form>
    {notice&&<p role="status" className="text-sm">{notice}</p>}
  </details>;
}
