import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { requireAdmin,requireUser } from '../auth/middleware.js';
import { asyncHandler } from '../lib/http-error.js';
import { limit10 } from '../middleware/security.js';
import { requireManagedCourse } from '../services/course-access.js';
import { authorizeLti,ltiKeys,ltiTool,openLti,setLtiTool } from '../services/course-lti.js';
import { escapeHtml } from '../services/email.js';

export const ltiRouter=Router();
const uuid=z.string().uuid();
const toolUrl=z.url({protocol:/^https$/}).max(2048).refine(value=>{
  const url=new URL(value);
  return !url.username && !url.password && !url.hash;
});
const tool=z.object({
  client_id:z.string().trim().min(1).max(200),deployment_id:z.string().trim().min(1).max(200),
  title:z.string().trim().min(1).max(120),login_url:toolUrl,target_url:toolUrl,redirect_url:toolUrl,
});
const managed=[...requireAdmin,limit10,requireManagedCourse('lesson','lessonId')];
ltiRouter.get('/lti/jwks',limit10,asyncHandler(async(_q,s)=>s.set('Cache-Control','public,max-age=300').json(ltiKeys())));
ltiRouter.get('/lti/lessons/:lessonId',...managed,asyncHandler(async(q,s)=>{
  const [record]=await ltiTool(uuid.parse(q.params.lessonId));
  s.set('Cache-Control','private, no-store').json(record??null);
}));
ltiRouter.put('/lti/lessons/:lessonId',...managed,asyncHandler(async(q,s)=>{
  await setLtiTool(uuid.parse(q.params.lessonId),tool.parse(q.body));
  s.status(204).end();
}));
ltiRouter.delete('/lti/lessons/:lessonId',...managed,asyncHandler(async(q,s)=>{
  await setLtiTool(uuid.parse(q.params.lessonId),null);
  s.status(204).end();
}));
ltiRouter.post('/lti/courses/:courseId/lessons/:lessonId/launch',requireUser,limit10,asyncHandler(async(q,s)=>{
  const ids=z.object({courseId:uuid,lessonId:uuid}).parse(q.params);
  s.set('Cache-Control','private, no-store').json(await openLti(ids.courseId,ids.lessonId,String(q.user.id)));
}));
const authorization=z.object({
  login_hint:z.string().regex(/^[A-Za-z0-9_-]{43}$/),lti_message_hint:z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  client_id:z.string().min(1).max(200),redirect_uri:toolUrl,scope:z.string().max(200),
  response_type:z.literal('id_token'),response_mode:z.literal('form_post'),prompt:z.literal('none'),
  nonce:z.string().min(8).max(200),state:z.string().min(1).max(1024),
});
ltiRouter.all('/lti/authorize',limit10,asyncHandler(async(q,s)=>{
  if(!['GET','POST'].includes(q.method)) return s.sendStatus(405);
  const input=authorization.parse(q.method==='GET'?q.query:q.body);
  const {redirect,token}=await authorizeLti(input);
  const nonce=randomBytes(18).toString('base64');
  s.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer')
    .set('Content-Security-Policy',`default-src 'none'; form-action ${new URL(redirect).origin}; script-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'`)
    .type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Open learning tool</title>
    <form method="post" id="launch" action="${escapeHtml(redirect)}">
    <input type="hidden" name="id_token" value="${escapeHtml(token)}"><input type="hidden" name="state" value="${escapeHtml(input.state)}">
    <button type="submit">Continue to learning tool</button></form><script nonce="${nonce}">document.getElementById('launch').submit()</script></html>`);
}));
