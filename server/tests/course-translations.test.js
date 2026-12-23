import { beforeEach, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { errorHandler } from '../src/middleware/errors.js';

const db=vi.hoisted(()=>({$queryRawUnsafe:vi.fn(),$executeRawUnsafe:vi.fn(),$transaction:vi.fn()}));
vi.mock('../src/lib/prisma.js',()=>({prisma:db}));
vi.mock('../src/auth/middleware.js',()=>({
  requirePermissions:()=>[(q,s,next)=>{
    const role=q.get('authorization');
    if(!role) return s.sendStatus(401);
    q.user={id:'11111111-1111-4111-8111-111111111111',role};
    next();
  }],
}));

const {courseTranslationsRouter}=await import('../src/routes/courses/translations.js');
const app=express().use(express.json(),courseTranslationsRouter,errorHandler);
const course='22222222-2222-4222-8222-222222222222';
const section='33333333-3333-4333-8333-333333333333';
const admin='/admin/'+course+'/translations';
const draft={language_name:'French',title:'Le cours',description:'Le contenu',section_titles:{[section]:'Introduction'}};

beforeEach(()=>{
  vi.resetAllMocks();
  db.$transaction.mockImplementation(work=>work(db));
});

it('exposes translations for published courses and allows staff to read drafts',async()=>{
  const row={...draft,language:'fr'};
  db.$queryRawUnsafe.mockResolvedValueOnce([row]).mockResolvedValueOnce([{course_id:course}]).mockResolvedValueOnce([row]);
  await request(app).get('/'+course+'/translations').expect(200,[row]);
  expect(db.$queryRawUnsafe).toHaveBeenNthCalledWith(1,expect.stringContaining('OR c.is_published'),course,false);
  await request(app).get(admin).set('authorization','admin').expect(200,[row]);
  expect(db.$queryRawUnsafe).toHaveBeenNthCalledWith(3,expect.any(String),course,true);
});

it('requires authentication and permission for changes',async()=>{
  await request(app).put(admin+'/fr').send(draft).expect(401);
  db.$queryRawUnsafe.mockResolvedValueOnce([{course_id:course}]).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  await request(app).put(admin+'/fr').set('authorization','user').send(draft).expect(403);
  expect(db.$executeRawUnsafe).not.toHaveBeenCalled();
});

it('rejects invalid keys and foreign sections, and updates the normalized language',async()=>{
  await request(app).put(admin+'/bad_lang').set('authorization','admin').send(draft).expect(422);
  expect(db.$queryRawUnsafe).not.toHaveBeenCalled();
  db.$queryRawUnsafe.mockResolvedValueOnce([{course_id:course}]).mockResolvedValueOnce([{id:course}]).mockResolvedValueOnce([{count:0}]);
  await request(app).put(admin+'/fr').set('authorization','admin').send(draft).expect(422);
  expect(db.$executeRawUnsafe).not.toHaveBeenCalled();
  db.$queryRawUnsafe.mockResolvedValueOnce([{course_id:course}]).mockResolvedValueOnce([{id:course}])
    .mockResolvedValueOnce([{count:1}]).mockResolvedValueOnce([{count:12,known:true}]);
  await request(app).put(admin+'/fr-CA').set('authorization','admin').send(draft).expect(204);
  expect(db.$executeRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('ON CONFLICT'),course,'fr-ca',
    'French','Le cours','Le contenu','',JSON.stringify(draft.section_titles));
  db.$queryRawUnsafe.mockResolvedValueOnce([{course_id:course}]);
  await request(app).delete(admin+'/fr-CA').set('authorization','admin').expect(204);
  expect(db.$executeRawUnsafe).toHaveBeenLastCalledWith(expect.stringContaining('DELETE'),course,'fr-ca');
});
