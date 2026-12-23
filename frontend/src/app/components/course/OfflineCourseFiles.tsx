import { useState } from 'react';
import { api } from '../../utils/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { downloadFile } from '../store-downloads';

export function OfflineCourseFiles({lessonId}:{lessonId:string}) {
  type FileInfo={id:string;filename:string;size_bytes:number};
  const path=`/courses/lessons/${lessonId}/offline-files`;
  const [files,setFiles]=useState<FileInfo[]>();
  const [chosen,setChosen]=useState<File>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function run(action:()=>Promise<void>) {
    setBusy(true);setError('');
    try { await action(); }
    catch(failure) {setError(failure instanceof Error?failure.message:'Unable to update offline files.');}
    finally {setBusy(false);}
  }
  return <details className="my-4 space-y-2 rounded border p-3" onToggle={event=>{
    if(event.currentTarget.open&&!files) void run(async()=>setFiles(await api.get<FileInfo[]>(path)));
  }}>
    <summary className="cursor-pointer font-semibold">Offline lesson files</summary>
    <p className="text-sm">Files appear in the course study pack after the lesson unlocks for the learner.</p>
    {files?.map(file=><div className="flex flex-wrap gap-2 text-sm" key={file.id}>
      <span>{file.filename} · {Math.ceil(file.size_bytes/1024)} KB</span>
      <Button size="sm" variant="outline" disabled={busy} onClick={()=>void run(async()=>{
        await api.delete(`${path}/${file.id}`);setFiles(current=>current?.filter(row=>row.id!==file.id));
      })}>Remove</Button>
    </div>)}
    <form className="flex flex-wrap items-end gap-2" onSubmit={event=>{
      event.preventDefault();
      if(!chosen) return;
      const form=new FormData();form.append('file',chosen);
      void run(async()=>{
        const result=await api.postForm<FileInfo>(path,form);
        setFiles(current=>[...(current??[]),result]);setChosen(undefined);
      });
    }}>
      <label className="text-sm">Lesson attachment (up to 12 MB)<Input type="file"
        accept=".pdf,.mp3,.m4a,.mp4,.webm,.png,.jpg,.jpeg,.txt,.vtt" onChange={event=>setChosen(event.currentTarget.files?.[0])} /></label>
      <Button size="sm" type="submit" disabled={busy||!chosen}>Upload</Button>
    </form>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </details>;
}

export function CourseXapiExport({courseId}:{courseId:string}) {
  const today=new Date().toISOString().slice(0,10);
  const [from,setFrom]=useState(new Date(Date.now()-30*86400000).toISOString().slice(0,10));
  const [to,setTo]=useState(today);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  return <form className="col-span-2 flex flex-wrap items-end gap-2 rounded border p-3 text-sm" onSubmit={async event=>{
    event.preventDefault();setBusy(true);setError('');
    try{
      const params=new URLSearchParams({from:new Date(from).toISOString(),to:new Date(Date.parse(to)+86400000).toISOString()});
      const file=await api.getBlob(`/courses/admin/${courseId}/xapi?${params}`);
      downloadFile(file,`course-${courseId}-xapi.json`);
    }catch(failure){setError(failure instanceof Error?failure.message:'Unable to export learning activity.');}
    finally{setBusy(false);}
  }}>
    <label>From (UTC)<Input required type="date" value={from} onChange={event=>setFrom(event.target.value)} /></label>
    <label>Through (UTC)<Input required type="date" value={to} onChange={event=>setTo(event.target.value)} /></label>
    <Button type="submit" size="sm" disabled={busy}>Export xAPI statements</Button>
    {error && <p role="alert" className="w-full text-destructive">{error}</p>}
  </form>;
}
