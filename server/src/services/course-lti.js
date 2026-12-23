import { createHash,createPrivateKey,createPublicKey,randomBytes,sign } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

const digest=token=>createHash('sha256').update(token).digest('hex');
const claimsPrefix='https://purl.imsglobal.org/spec/lti/claim/';
const keyId='gtech-lti-1';
const platform=()=>new URL(config.FRONTEND_URL).origin;
function ltiKey() {
  if(!config.LTI_RSA_PRIVATE_KEY_BASE64) throw new HttpError(503,'External learning tool signing is not configured.');
  let key;
  try { key=createPrivateKey(Buffer.from(config.LTI_RSA_PRIVATE_KEY_BASE64,'base64')); }
  catch { throw new HttpError(503,'The LTI signing key is invalid.'); }
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<2048) throw new HttpError(503,'LTI requires an RSA signing key.');
  return key;
}
export const ltiKeys=()=>({keys:[{...createPublicKey(ltiKey()).export({format:'jwk'}),kid:keyId,use:'sig',alg:'RS256'}]});
export function ltiTool(lessonId) {
  return prisma.$queryRawUnsafe('SELECT * FROM lesson_lti_tools WHERE lesson_id=$1::uuid',lessonId);
}
export function setLtiTool(lessonId,tool) {
  if(!tool) return prisma.$executeRawUnsafe('DELETE FROM lesson_lti_tools WHERE lesson_id=$1::uuid',lessonId);
  const {client_id,deployment_id,title,login_url,target_url,redirect_url}=tool;
  return prisma.$executeRawUnsafe(
    `INSERT INTO lesson_lti_tools(lesson_id,client_id,deployment_id,title,login_url,target_url,redirect_url)
     VALUES($1::uuid,$2,$3,$4,$5,$6,$7) ON CONFLICT(lesson_id) DO UPDATE SET client_id=EXCLUDED.client_id,
     deployment_id=EXCLUDED.deployment_id,title=EXCLUDED.title,login_url=EXCLUDED.login_url,
     target_url=EXCLUDED.target_url,redirect_url=EXCLUDED.redirect_url`,lessonId,client_id,deployment_id,title,login_url,target_url,redirect_url,
  );
}

export async function openLti(courseId,lessonId,userId) {
  ltiKey();
  const token=randomBytes(32).toString('base64url');
  const [session]=await prisma.$queryRawUnsafe(
    `INSERT INTO lesson_lti_sessions(token_hash,lesson_id,enrollment_id,tool)
     SELECT $1,l.id,e.id,to_jsonb(t) FROM lessons l JOIN course_sections s ON s.id=l.section_id
     JOIN courses c ON c.id=s.course_id AND c.is_published JOIN lesson_lti_tools t ON t.lesson_id=l.id
     JOIN enrollments e ON e.course_id=c.id AND e.user_id=$4::uuid AND e.status IN ('active','completed')
     WHERE c.id=$2::uuid AND l.id=$3::uuid AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
       AND NOW()>=e.enrolled_at+COALESCE(l.available_after_days,0)*INTERVAL '1 day' RETURNING tool`,
    digest(token),courseId,lessonId,userId,
  );
  if(!session) throw new HttpError(404,'This learning tool is unavailable.');
  const url=new URL(session.tool.login_url);
  for(const [name,value] of Object.entries({iss:platform(),login_hint:token,target_link_uri:session.tool.target_url,
    lti_message_hint:token,client_id:session.tool.client_id,lti_deployment_id:session.tool.deployment_id})) url.searchParams.set(name,value);
  return {url:url.href};
}

export function createLtiLaunchClaims({tool,enrollment_id,lesson_id,course_id},nonce,now) {
  return {
    iss:platform(),sub:digest(`${tool.client_id}:${enrollment_id}`),aud:tool.client_id,iat:now,exp:now+300,nonce,
    [claimsPrefix+'deployment_id']:tool.deployment_id,[claimsPrefix+'message_type']:'LtiResourceLinkRequest',
    [claimsPrefix+'version']:'1.3.0',[claimsPrefix+'target_link_uri']:tool.target_url,
    [claimsPrefix+'resource_link']:{id:String(lesson_id),title:tool.title},
    [claimsPrefix+'context']:{id:String(course_id),type:['http://purl.imsglobal.org/vocab/lis/v2/course#CourseOffering']},
    [claimsPrefix+'roles']:['http://purl.imsglobal.org/vocab/lis/v2/membership#Learner'],
  };
}
const base64=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
export async function authorizeLti(input) {
  if(input.login_hint!==input.lti_message_hint || !input.scope.split(' ').includes('openid')) throw new HttpError(422,'Invalid LTI authorization.');
  const [session]=await prisma.$queryRawUnsafe(
    `DELETE FROM lesson_lti_sessions t USING enrollments e,lessons l,course_sections s,courses c
     WHERE t.token_hash=$1 AND t.expires_at>NOW() AND t.tool->>'client_id'=$2 AND t.tool->>'redirect_url'=$3
       AND e.id=t.enrollment_id AND e.status IN ('active','completed') AND l.id=t.lesson_id AND s.id=l.section_id
       AND c.id=e.course_id AND c.id=s.course_id AND c.is_published
       AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
       AND NOW()>=e.enrolled_at+COALESCE(l.available_after_days,0)*INTERVAL '1 day'
     RETURNING t.tool,t.enrollment_id,t.lesson_id,c.id course_id`,
    digest(input.login_hint),input.client_id,input.redirect_uri,
  );
  if(!session) throw new HttpError(403,'LTI authorization expired or did not match the registered tool.');
  const claims=createLtiLaunchClaims(session,input.nonce,Math.floor(Date.now()/1000));
  const data=`${base64({alg:'RS256',typ:'JWT',kid:keyId})}.${base64(claims)}`;
  return {redirect:session.tool.redirect_url,token:`${data}.${sign('RSA-SHA256',Buffer.from(data),ltiKey()).toString('base64url')}`};
}
export const pruneLtiHints=()=>prisma.$executeRawUnsafe('DELETE FROM lesson_lti_sessions WHERE expires_at<NOW()');
