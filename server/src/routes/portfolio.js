import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requirePermissions, requireUser } from '../auth/middleware.js';
import { asyncHandler, HttpError } from '../lib/http-error.js';
import { deletePattern, get, set } from '../lib/kv.js';
import { prisma } from '../lib/prisma.js';

export const portfolioRouter=Router();
const admin=requirePermissions('manage_portfolio');
const uuid=z.string().uuid();
const specs={
 projects:{table:'projects',name:'Project',order:'order_index',fields:['title','description','category','tags','github_url','live_url','image_url','featured','order_index'],schema:z.object({title:z.string(),description:z.string(),category:z.string(),tags:z.array(z.string()).default([]),github_url:z.string().nullable().default(null),live_url:z.string().nullable().default(null),image_url:z.string().nullable().default(null),featured:z.boolean().default(false),order_index:z.number().int().default(0)})},
 experience:{table:'experiences',name:'Experience',order:'order_index',fields:['company','position','duration','location','description','achievements','order_index'],schema:z.object({company:z.string(),position:z.string(),duration:z.string(),location:z.string(),description:z.string(),achievements:z.array(z.string()).default([]),order_index:z.number().int().default(0)})},
 education:{table:'education',name:'Education',order:'order_index',fields:['institution','degree','field_of_study','start_year','end_year','gpa','description','order_index'],schema:z.object({institution:z.string(),degree:z.string(),field_of_study:z.string(),start_year:z.string(),end_year:z.string().nullable().default(null),gpa:z.string().nullable().default(null),description:z.string().nullable().default(null),order_index:z.number().int().default(0)})},
 certifications:{table:'certifications',name:'Certification',order:'order_index',fields:['title','issuer','date','credential_url','image_url','order_index'],schema:z.object({title:z.string(),issuer:z.string(),date:z.string(),credential_url:z.string().nullable().default(null),image_url:z.string().nullable().default(null),order_index:z.number().int().default(0)})},
 publications:{table:'publications',name:'Publication',order:'order_index',fields:['title','authors','venue','year','abstract','link','doi','order_index'],schema:z.object({title:z.string(),authors:z.string(),venue:z.string(),year:z.string(),abstract:z.string().nullable().default(null),link:z.string().nullable().default(null),doi:z.string().nullable().default(null),order_index:z.number().int().default(0)})},
 skills:{table:'skills',name:'Skill',order:'category,order_index',fields:['category','name','order_index'],schema:z.object({category:z.string(),name:z.string(),order_index:z.number().int().default(0)})},
};
const pick=(row,fields)=>Object.fromEntries(['id',...fields].map((x)=>[x,row[x]]));
const one=async(spec,id)=>{const rows=await prisma.$queryRawUnsafe(`SELECT * FROM ${spec.table} WHERE id=$1::uuid LIMIT 1`,id);if(!rows.length)throw new HttpError(404,`${spec.name} not found`);return rows[0];};
const insert=async(spec,body)=>{const data=spec.schema.parse(body),keys=spec.fields,values=keys.map((k)=>data[k]);const marks=keys.map((_,i)=>`$${i+2}`).join(',');const rows=await prisma.$queryRawUnsafe(`INSERT INTO ${spec.table}(id,${keys.join(',')}) VALUES($1::uuid,${marks}) RETURNING *`,randomUUID(),...values);return pick(rows[0],keys);};
const update=async(spec,id,body)=>{await one(spec,id);const data=spec.schema.partial().parse(body);const entries=Object.entries(data).filter(([,v])=>v!==null&&v!==undefined);if(!entries.length)return pick(await one(spec,id),spec.fields);const values=entries.map(([,v])=>v);const sql=entries.map(([k],i)=>`${k}=$${i+1}`).join(',');values.push(id);const stamp=spec.table==='skills'?'':',updated_at=NOW()';const rows=await prisma.$queryRawUnsafe(`UPDATE ${spec.table} SET ${sql}${stamp} WHERE id=$${values.length}::uuid RETURNING *`,...values);return pick(rows[0],spec.fields);};
for(const [path,spec] of Object.entries(specs)){
 portfolioRouter.get(`/${path}`,asyncHandler(async(_q,s)=>{const key=`${path}:all`;const cached=await get(key);if(cached)return s.json(cached);const rows=await prisma.$queryRawUnsafe(`SELECT * FROM ${spec.table} ORDER BY ${spec.order}`);const out=rows.map((x)=>pick(x,spec.fields));await set(key,out,path==='skills'?600:300);s.json(out);}));
 portfolioRouter.post(`/${path}`,...admin,asyncHandler(async(q,s)=>{const out=await insert(spec,q.body);await deletePattern(`${path}:*`);s.status(201).json(out);}));
 if(path!=='skills')portfolioRouter.get(`/${path}/:id`,asyncHandler(async(q,s)=>s.json(pick(await one(spec,uuid.parse(q.params.id)),spec.fields))));
 portfolioRouter.patch(`/${path}/:id`,...admin,asyncHandler(async(q,s)=>{const out=await update(spec,uuid.parse(q.params.id),q.body);await deletePattern(`${path}:*`);s.json(out);}));
 portfolioRouter.delete(`/${path}/:id`,...admin,asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.id);await one(spec,id);await prisma.$executeRawUnsafe(`DELETE FROM ${spec.table} WHERE id=$1::uuid`,id);await deletePattern(`${path}:*`);s.status(204).end();}));
}


const testimonialFields=['id','user_id','author_name','author_title','content','rating','is_approved','created_at'];
const testimonialOut=(x)=>Object.fromEntries(testimonialFields.map((k)=>[k,x[k]]));
portfolioRouter.get('/testimonials',asyncHandler(async(_q,s)=>{const cached=await get('testimonials:approved');if(cached)return s.json(cached);const rows=(await prisma.$queryRawUnsafe('SELECT * FROM testimonials WHERE is_approved=TRUE ORDER BY created_at DESC')).map(testimonialOut);await set('testimonials:approved',rows,300);s.json(rows);}));
portfolioRouter.post('/testimonials',requireUser,asyncHandler(async(q,s)=>{const b=z.object({author_name:z.string().nullable().optional(),author_title:z.string().nullable().optional(),content:z.string().min(1),rating:z.number().int().min(1).max(5)}).parse(q.body);const rows=await prisma.$queryRawUnsafe('INSERT INTO testimonials(id,user_id,author_name,author_title,content,rating,is_approved,created_at) VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,FALSE,NOW()) RETURNING *',randomUUID(),String(q.user.id),b.author_name||q.user.full_name,b.author_title??null,b.content,b.rating);s.status(201).json(testimonialOut(rows[0]));}));
portfolioRouter.get('/admin/testimonials',...admin,asyncHandler(async(_q,s)=>s.json((await prisma.$queryRawUnsafe('SELECT * FROM testimonials ORDER BY created_at DESC')).map(testimonialOut))));
portfolioRouter.patch('/admin/testimonials/:id',...admin,asyncHandler(async(q,s)=>{const id=uuid.parse(q.params.id),approved=z.object({is_approved:z.boolean()}).parse(q.body).is_approved;const rows=await prisma.$queryRawUnsafe('UPDATE testimonials SET is_approved=$1 WHERE id=$2::uuid RETURNING *',approved,id);if(!rows.length)throw new HttpError(404,'Testimonial not found');await deletePattern('testimonials:*');s.json(testimonialOut(rows[0]));}));
portfolioRouter.delete('/admin/testimonials/:id',...admin,asyncHandler(async(q,s)=>{const n=await prisma.$executeRawUnsafe('DELETE FROM testimonials WHERE id=$1::uuid',uuid.parse(q.params.id));if(!n)throw new HttpError(404,'Testimonial not found');await deletePattern('testimonials:*');s.status(204).end();}));
