import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

const here=path.dirname(fileURLToPath(import.meta.url));
// server/src/services -> repository root. Must match app.js, which serves /media from the same root.
export const projectRoot=path.resolve(here,'../../..');
// Hosts such as Hostinger rebuild the app directory on every deploy, which
// would delete uploads kept inside it. So in production, a relative
// LOCAL_MEDIA_ROOT (or the default) resolves inside ~/neurogibs-media, a
// folder of its own (the cleanup job deletes unreferenced files there); elsewhere it resolves from the repository root. Absolute paths
// are used as given.
export function resolveMediaRoot({ configured=config.LOCAL_MEDIA_ROOT, environment=config.ENVIRONMENT, home=os.homedir() }={}){
  if(configured&&path.isAbsolute(configured))return path.resolve(configured);
  if(environment==='production')return path.resolve(home,'neurogibs-media',configured||'media');
  return path.resolve(projectRoot,configured||'media');
}
export const mediaRoot=resolveMediaRoot();
export const mediaPath=(folder,filename)=>path.join(mediaRoot,folder,filename);
export async function store(folder,filename,bytes){const target=mediaPath(folder,filename);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes);return target;}
export async function remove(localPath){try{await rm(localPath,{force:true});}catch{/* deletion is best-effort for API parity */}}
export async function exists(localPath){try{await stat(localPath);return true;}catch{return false;}}
export async function move(source,target){await mkdir(path.dirname(target),{recursive:true});await rename(source,target);}
export const load=(localPath)=>readFile(localPath);
