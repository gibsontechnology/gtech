import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAdmin,requireUser } from '../auth/middleware.js';
import { asyncHandler,HttpError } from '../lib/http-error.js';
import { limit10 } from '../middleware/security.js';
import { requireManagedCourse } from '../services/course-access.js';
import { parseCmi5Package } from '../services/cmi5-package.js';
import { cmi5Unit,openCmi5,readCmi5LaunchData,redeemCmi5Token,setCmi5Unit,writeCmi5Statements } from '../services/course-cmi5.js';

export const cmi5Router=Router();
const uuid=z.string().uuid();
const managed=[...requireAdmin,limit10,requireManagedCourse('lesson','lessonId')];
const url=z.url({protocol:/^https$/}).max(2048);
const unit=z.object({title:z.string().trim().min(1).max(160),
  launch_url:url.refine(value=>{const parsed=new URL(value);return !parsed.username&&!parsed.password;}),
  publisher_id:url,move_on:z.enum(['Completed','Passed','CompletedAndPassed','CompletedOrPassed','NotApplicable']),
});
cmi5Router.get('/cmi5/lessons/:lessonId',...managed,asyncHandler(async(q,s)=>{
  const [row]=await cmi5Unit(uuid.parse(q.params.lessonId));
  s.set('Cache-Control','private, no-store').json(row??null);
}));
cmi5Router.put('/cmi5/lessons/:lessonId',...managed,asyncHandler(async(q,s)=>{
  await setCmi5Unit(uuid.parse(q.params.lessonId),unit.parse(q.body));
  s.status(204).end();
}));
const packageUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1,fields:0}}).single('package');
// Lists the activities in an uploaded cmi5.xml or cmi5 ZIP. Nothing is saved: the builder
// stores the chosen activity with PUT /cmi5/lessons/:lessonId, which re-validates it.
cmi5Router.post('/cmi5/lessons/:lessonId/package',...managed,(q,s,next)=>{
  packageUpload(q,s,error=>next(error instanceof multer.MulterError ?
    new HttpError(error.code==='LIMIT_FILE_SIZE'?413:422,'Upload a single cmi5.xml or cmi5 ZIP up to 5 MB.') : error));
},asyncHandler(async(q,s)=>{
  uuid.parse(q.params.lessonId);
  const parsed=await parseCmi5Package(q.file?.buffer);
  s.set('Cache-Control','private, no-store').json({course_title:parsed.course_title,units:parsed.units.filter(row=>unit.safeParse(row).success)});
}));
cmi5Router.delete('/cmi5/lessons/:lessonId',...managed,asyncHandler(async(q,s)=>{
  await setCmi5Unit(uuid.parse(q.params.lessonId),null);
  s.status(204).end();
}));
cmi5Router.post('/cmi5/courses/:courseId/lessons/:lessonId/launch',requireUser,limit10,asyncHandler(async(q,s)=>{
  const params=z.object({courseId:uuid,lessonId:uuid}).parse(q.params);
  s.set('Cache-Control','private, no-store').json(await openCmi5(params.courseId,params.lessonId,String(q.user.id)));
}));

function bearer(q) {
  const value=q.get('authorization')??'';
  const token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(value)?.[1];
  if(!token) throw new HttpError(403,'A cmi5 session is required.');
  return token;
}
const cmi5Response=(_q,s,next)=>{
  s.set({'X-Experience-API-Version':'1.0.3','Cache-Control':'no-store',
    'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Authorization, Content-Type, X-Experience-API-Version',
    'Access-Control-Allow-Methods':'GET, POST, PUT, OPTIONS'});
  next();
};
cmi5Router.use(['/cmi5/fetch','/cmi5/xapi'],cmi5Response);
cmi5Router.options(['/cmi5/fetch/:id/:code','/cmi5/xapi/activities/state','/cmi5/xapi/statements'],(_q,s)=>s.sendStatus(204));
cmi5Router.post('/cmi5/fetch/:id/:code',limit10,asyncHandler(async(q,s)=>{
  const {id,code}=z.object({id:uuid,code:z.string().regex(/^[A-Za-z0-9_-]{43}$/)}).parse(q.params);
  s.json(await redeemCmi5Token(id,code));
}));
cmi5Router.get('/cmi5/xapi/activities/state',limit10,asyncHandler(async(q,s)=>{
  const query=z.object({stateId:z.literal('LMS.LaunchData'),activityId:z.url().max(2048),agent:z.string().max(2000),registration:uuid}).parse(q.query);
  s.json(await readCmi5LaunchData(bearer(q),query));
}));
const statement=z.looseObject({
  id:uuid,actor:z.looseObject({account:z.object({homePage:z.url(),name:z.string().max(100)})}),
  verb:z.looseObject({id:z.url()}),object:z.looseObject({id:z.url()}),
  context:z.looseObject({registration:uuid,extensions:z.record(z.string(),z.unknown())}),
  timestamp:z.iso.datetime({offset:true}),result:z.looseObject({completion:z.boolean().optional(),success:z.boolean().optional()}).optional(),
});
cmi5Router.post('/cmi5/xapi/statements',limit10,asyncHandler(async(q,s)=>{
  const token=bearer(q);
  const rows=z.union([statement,z.array(statement).min(1).max(20)]).parse(q.body);
  s.json(await writeCmi5Statements(token,Array.isArray(rows)?rows:[rows]));
}));
cmi5Router.put('/cmi5/xapi/statements',limit10,asyncHandler(async(q,s)=>{
  const id=uuid.parse(q.query.statementId);
  const row=statement.parse({...q.body,id:q.body?.id??id});
  if(row.id!==id) throw new HttpError(422,'Statement ID does not match the request.');
  await writeCmi5Statements(bearer(q),[row]);
  s.status(204).end();
}));
