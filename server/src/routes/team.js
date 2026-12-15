import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requirePermissions } from '../auth/middleware.js';
import { asyncHandler, HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export const teamRouter=Router();
const admin=requirePermissions('manage_portfolio'),uuid=z.string().uuid();
const memberFields=['id','slug','full_name','title','bio','photo_url','headline','display_order','is_active','linkedin_url','twitter_url','github_url','website'];
const memberSchema=z.object({slug:z.string(),full_name:z.string(),title:z.string().trim().max(255).optional(),bio:z.string().nullable().default(null),photo_url:z.string().nullable().default(null),headline:z.string().nullable().default(null),display_order:z.number().int().default(0),is_active:z.boolean().default(true),linkedin_url:z.string().nullable().default(null),twitter_url:z.string().nullable().default(null),github_url:z.string().nullable().default(null),website:z.string().nullable().default(null)});
const pick=(x,keys)=>Object.fromEntries(keys.map((k)=>[k,x[k]]));
const member=async(id)=>{const x=(await prisma.$queryRawUnsafe('SELECT * FROM team_members WHERE id=$1::uuid',id))[0];if(!x)throw new HttpError(404,'Team member not found');return x;};
const childSpecs={
 experiences:{table:'team_member_experiences',singular:'Experience',fields:['id','team_member_id','company','position','duration','location','description','order_index'],schema:z.object({company:z.string(),position:z.string(),duration:z.string(),location:z.string().nullable().default(null),description:z.string().nullable().default(null),order_index:z.number().int().default(0)})},
 educations:{table:'team_member_educations',singular:'Education',fields:['id','team_member_id','institution','degree','field_of_study','start_year','end_year','description','order_index'],schema:z.object({institution:z.string(),degree:z.string(),field_of_study:z.string(),start_year:z.string(),end_year:z.string().nullable().default(null),description:z.string().nullable().default(null),order_index:z.number().int().default(0)})},
 projects:{table:'team_member_projects',singular:'Project',fields:['id','team_member_id','title','description','tech_stack','github_url','live_url','image_url','order_index','is_organizational'],schema:z.object({title:z.string(),description:z.string(),tech_stack:z.array(z.string()).default([]),github_url:z.string().nullable().default(null),live_url:z.string().nullable().default(null),image_url:z.string().nullable().default(null),order_index:z.number().int().default(0),is_organizational:z.boolean().default(false)})},
 certifications:{table:'team_member_certifications',singular:'Certification',fields:['id','team_member_id','title','issuer','date','credential_url','order_index'],schema:z.object({title:z.string(),issuer:z.string(),date:z.string(),credential_url:z.string().nullable().default(null),order_index:z.number().int().default(0)})},
};
const detail=async(x)=>{const out=pick(x,memberFields);for(const [name,spec] of Object.entries(childSpecs))out[name]=(await prisma.$queryRawUnsafe(`SELECT * FROM ${spec.table} WHERE team_member_id=$1::uuid ORDER BY order_index`,String(x.id))).map((r)=>pick(r,spec.fields));return out;};

teamRouter.get('/',asyncHandler(async(_q,s)=>s.json((await prisma.$queryRawUnsafe('SELECT * FROM team_members WHERE is_active=TRUE ORDER BY display_order,full_name')).map((x)=>pick(x,memberFields)))));
teamRouter.get('/admin/all',...admin,asyncHandler(async(_q,s)=>s.json((await prisma.$queryRawUnsafe('SELECT * FROM team_members ORDER BY display_order,full_name')).map((x)=>pick(x,memberFields)))));
teamRouter.post('/admin',...admin,asyncHandler(async(q,s)=>{const input=memberSchema.parse(q.body),b={...input,title:input.title??''};if((await prisma.$queryRawUnsafe('SELECT 1 FROM team_members WHERE slug=$1',b.slug)).length)throw new HttpError(409,'Slug already taken');const keys=Object.keys(b),vals=keys.map((k)=>b[k]);const rows=await prisma.$queryRawUnsafe(`INSERT INTO team_members(id,${keys.join(',')},created_at,updated_at) VALUES($1::uuid,${keys.map((_,i)=>`$${i+2}`).join(',')},NOW(),NOW()) RETURNING *`,randomUUID(),...vals);s.status(201).json(await detail(rows[0]));}));
teamRouter.get('/admin/:memberId', ...admin, asyncHandler(async (q, s) => {
  s.json(await detail(await member(uuid.parse(q.params.memberId))));
}));
teamRouter.patch('/admin/:memberId',...admin,asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.memberId);await member(id);const b=memberSchema.partial().parse(q.body),e=Object.entries(b),v=e.map(([,x])=>x);v.push(id);const rows=await prisma.$queryRawUnsafe(`UPDATE team_members SET ${e.map(([k],i)=>`${k}=$${i+1}`).join(',')}${e.length?',':''}updated_at=NOW() WHERE id=$${v.length}::uuid RETURNING *`,...v);s.json(await detail(rows[0]));}));
teamRouter.delete('/admin/:memberId',...admin,asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM team_members WHERE id=$1::uuid',uuid.parse(q.params.memberId));if(!n)throw new HttpError(404,'Team member not found');s.status(204).end();}));
for(const [path,spec] of Object.entries(childSpecs)){
 teamRouter.post(`/admin/:memberId/${path}`,...admin,asyncHandler(async(q,s)=>{const memberId=uuid.parse(q.params.memberId);await member(memberId);const b=spec.schema.parse(q.body),keys=Object.keys(b),vals=keys.map((k)=>k==='tech_stack'?b[k]:b[k]);const casts=keys.map((k,i)=>`$${i+3}${k==='tech_stack'?'::text[]':''}`);const rows=await prisma.$queryRawUnsafe(`INSERT INTO ${spec.table}(id,team_member_id,${keys.join(',')}) VALUES($1::uuid,$2::uuid,${casts.join(',')}) RETURNING *`,randomUUID(),memberId,...vals);s.status(201).json(pick(rows[0],spec.fields));}));
 teamRouter.patch(`/admin/:memberId/${path}/:childId`,...admin,asyncHandler(async(q,s)=>{const memberId=uuid.parse(q.params.memberId),id=uuid.parse(q.params.childId),old=(await prisma.$queryRawUnsafe(`SELECT * FROM ${spec.table} WHERE id=$1::uuid AND team_member_id=$2::uuid`,id,memberId))[0];if(!old)throw new HttpError(404,`${spec.singular} not found`);const b=spec.schema.partial().parse(q.body),e=Object.entries(b).filter(([,v])=>v!==undefined),vals=e.map(([,v])=>v),sets=e.map(([k],i)=>`${k}=$${i+1}${k==='tech_stack'?'::text[]':''}`);vals.push(id,memberId);const rows=await prisma.$queryRawUnsafe(`UPDATE ${spec.table} SET ${sets.join(',')} WHERE id=$${vals.length-1}::uuid AND team_member_id=$${vals.length}::uuid RETURNING *`,...vals);s.json(pick(rows[0],spec.fields));}));
 teamRouter.delete(`/admin/:memberId/${path}/:childId`,...admin,asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe(`DELETE FROM ${spec.table} WHERE id=$1::uuid AND team_member_id=$2::uuid`,uuid.parse(q.params.childId),uuid.parse(q.params.memberId));if(!n)throw new HttpError(404,`${spec.singular} not found`);s.status(204).end();}));
}
const teamProjectSelect = `SELECT p.id,p.title,p.description,p.tech_stack,p.github_url,p.live_url,p.image_url,
  p.is_organizational,m.full_name contributor_name,m.slug contributor_slug,m.photo_url contributor_photo_url
  FROM team_member_projects p JOIN team_members m ON m.id=p.team_member_id WHERE m.is_active=TRUE`;

teamRouter.get('/projects/organizational', asyncHandler(async (_q, s) => {
  s.json(await prisma.$queryRawUnsafe(`${teamProjectSelect} AND p.is_organizational=TRUE ORDER BY p.order_index,p.id`));
}));
teamRouter.get('/projects/:projectId', asyncHandler(async (q, s) => {
  const [project] = await prisma.$queryRawUnsafe(`${teamProjectSelect} AND p.id=$1::uuid`, uuid.parse(q.params.projectId));
  if (!project) throw new HttpError(404, 'Project not found');
  s.json(project);
}));
teamRouter.get('/projects/organizational/:projectId', asyncHandler(async (q, s) => {
  const [project] = await prisma.$queryRawUnsafe(
    `${teamProjectSelect} AND p.is_organizational=TRUE AND p.id=$1::uuid`, uuid.parse(q.params.projectId),
  );
  if (!project) throw new HttpError(404, 'Project not found');
  s.json(project);
}));
teamRouter.get('/:slug',asyncHandler(async(q,s)=>{const x=(await prisma.$queryRawUnsafe('SELECT * FROM team_members WHERE slug=$1 AND is_active=TRUE',q.params.slug))[0];if(!x)throw new HttpError(404,'Team member not found');s.json(await detail(x));}));
