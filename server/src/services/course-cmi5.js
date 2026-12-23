import { createHash,createHmac,randomBytes,randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

const origin=()=>new URL(config.FRONTEND_URL).origin;
const makeUrl=path=>new URL(path,origin()).href;
const hash=value=>createHash('sha256').update(value).digest('hex');
const tokenFor=(sessionId,code)=>createHmac('sha256',config.SECRET_KEY).update(`cmi5:${sessionId}:${code}`).digest('base64url');
const profile='https://w3id.org/xapi/cmi5/context/categories/cmi5';
const sessionKey='https://w3id.org/xapi/cmi5/context/extensions/sessionid';
const verbs=new Set(['initialized','completed','passed','failed','terminated']);
const verbUrl=verb=>`http://adlnet.gov/expapi/verbs/${verb}`;
const activity=(courseId,lessonId)=>makeUrl(`/courses/${courseId}/learn/${lessonId}#cmi5`);
const actor=enrollmentId=>({objectType:'Agent',account:{homePage:origin(),name:hash(`cmi5:${enrollmentId}`)}});
const contextFor=session=>({
  registration:String(session.enrollment_id),extensions:{[sessionKey]:String(session.id)},
  contextActivities:{category:[{id:profile}],grouping:[{id:session.unit.publisher_id}]},
});

export function cmi5Unit(lessonId) {
  return prisma.$queryRawUnsafe('SELECT title,launch_url,publisher_id,move_on FROM lesson_cmi5_units WHERE lesson_id=$1::uuid',lessonId);
}
export function setCmi5Unit(lessonId,unit) {
  if(!unit) return prisma.$executeRawUnsafe('DELETE FROM lesson_cmi5_units WHERE lesson_id=$1::uuid',lessonId);
  return prisma.$executeRawUnsafe(
    `INSERT INTO lesson_cmi5_units(lesson_id,title,launch_url,publisher_id,move_on)
     VALUES($1::uuid,$2,$3,$4,$5) ON CONFLICT(lesson_id) DO UPDATE SET title=EXCLUDED.title,
      launch_url=EXCLUDED.launch_url,publisher_id=EXCLUDED.publisher_id,move_on=EXCLUDED.move_on`,
    lessonId,unit.title,unit.launch_url,unit.publisher_id,unit.move_on,
  );
}

export function openCmi5(courseId,lessonId,userId) {
  return prisma.$transaction(async tx=>{
    const id=randomUUID(),code=randomBytes(32).toString('base64url');
    const [session]=await tx.$queryRawUnsafe(
      `INSERT INTO cmi5_launch_sessions(id,lesson_id,enrollment_id,unit,fetch_hash,authorization_hash)
       SELECT $1::uuid,l.id,e.id,to_jsonb(u),$2,$3 FROM lessons l
       JOIN course_sections s ON s.id=l.section_id JOIN courses c ON c.id=s.course_id AND c.is_published
       JOIN lesson_cmi5_units u ON u.lesson_id=l.id
       JOIN enrollments e ON e.course_id=c.id AND e.user_id=$6::uuid AND e.status IN ('active','completed')
       WHERE c.id=$4::uuid AND l.id=$5::uuid AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
         AND NOW()>=e.enrolled_at+COALESCE(l.available_after_days,0)*INTERVAL '1 day'
       RETURNING id,lesson_id,enrollment_id,unit`,id,hash(code),hash(tokenFor(id,code)),courseId,lessonId,userId,
    );
    if(!session) throw new HttpError(404,'This assignable unit is unavailable.');
    const learner=actor(session.enrollment_id);
    const activityId=activity(courseId,lessonId);
    const context=contextFor(session);
    context.extensions['https://w3id.org/xapi/cmi5/context/extensions/launchmode']='Normal';
    context.extensions['https://w3id.org/xapi/cmi5/context/extensions/launchurl']=session.unit.launch_url;
    context.extensions['https://w3id.org/xapi/cmi5/context/extensions/moveon']=session.unit.move_on;
    const statementId=randomUUID();
    const launched={id:statementId,actor:learner,verb:{id:verbUrl('launched'),display:{en:'launched'}},
      object:{id:activityId,objectType:'Activity'},context,timestamp:new Date().toISOString()};
    await tx.$executeRawUnsafe(
      "INSERT INTO cmi5_statements(id,session_id,verb,statement) VALUES($1::uuid,$2::uuid,'launched',$3::jsonb)",
      statementId,id,JSON.stringify(launched),
    );
    const url=new URL(session.unit.launch_url);
    const fields={endpoint:makeUrl('/api/v1/cmi5/xapi/'),fetch:makeUrl(`/api/v1/cmi5/fetch/${id}/${code}`),
      actor:JSON.stringify(learner),registration:String(session.enrollment_id),activityId};
    for(const [name,value] of Object.entries(fields)) url.searchParams.set(name,value);
    return {url:url.href};
  });
}

export async function redeemCmi5Token(id,code) {
  const [row]=await prisma.$queryRawUnsafe(
    `UPDATE cmi5_launch_sessions SET fetch_hash=NULL WHERE id=$1::uuid AND fetch_hash=$2
       AND expires_at>NOW() RETURNING id`,id,hash(code),
  );
  if(!row) return {'error-code':1,'error-text':'Launch token is expired or already used.'};
  return {'auth-token':`Bearer ${tokenFor(id,code)}`};
}

async function resolveSession(db,token,lock=false) {
  const [session]=await db.$queryRawUnsafe(
    `SELECT r.*,e.course_id FROM cmi5_launch_sessions r JOIN enrollments e ON e.id=r.enrollment_id
     JOIN courses c ON c.id=e.course_id AND c.is_published
     WHERE r.authorization_hash=$1 AND r.fetch_hash IS NULL AND r.expires_at>NOW()
     AND e.status IN ('active','completed') AND gtech_has_learning_access(e.user_id,e.course_id,e.subscription_only)
     ${lock?'FOR UPDATE OF r':''}`,hash(token),
  );
  if(!session) throw new HttpError(403,'Invalid or expired cmi5 launch.');
  return session;
}

function sameActor(received,expected) {
  return received?.account?.homePage===expected.account.homePage && received.account.name===expected.account.name
    && !received.mbox && !received.mbox_sha1sum && !received.openid && (!received.objectType||received.objectType==='Agent');
}

export async function readCmi5LaunchData(token,query) {
  const session=await resolveSession(prisma,token);
  let learner;
  try{learner=JSON.parse(query.agent);}catch{throw new HttpError(422,'Invalid cmi5 actor.');}
  if(query.registration!==session.enrollment_id || query.activityId!==activity(session.course_id,session.lesson_id) ||
    !sameActor(learner,actor(session.enrollment_id))) throw new HttpError(403,'State does not match this cmi5 launch.');
  return {contextTemplate:contextFor(session),launchMode:'Normal',moveOn:session.unit.move_on,
    returnURL:makeUrl(`/courses/${session.course_id}/learn/${session.lesson_id}`)};
}

export function writeCmi5Statements(token,statements) {
  return prisma.$transaction(async tx=>{
    const session=await resolveSession(tx,token,true);
    const learner=actor(session.enrollment_id);
    const activityId=activity(session.course_id,session.lesson_id);
    const received=await tx.$queryRawUnsafe('SELECT id,verb,statement FROM cmi5_statements WHERE session_id=$1::uuid',session.id);
    for(const row of statements) {
      const verb=[...verbs].find(key=>verbUrl(key)===row.verb.id);
      if(!verb || row.object.id!==activityId || row.context.registration!==session.enrollment_id ||
        row.context.extensions?.[sessionKey]!==session.id || !sameActor(row.actor,learner)) {
        throw new HttpError(403,'Statement does not match the launching actor, session and activity.');
      }
      const existing=received.find(saved=>saved.id===row.id);
      if(existing) {
        if(existing.verb!==verb) throw new HttpError(409,'This statement ID is already in use.');
        continue;
      }
      if(session.terminated_at || received.some(saved=>saved.verb===verb || saved.verb==='terminated') ||
        (verb!=='initialized'&&!received.some(saved=>saved.verb==='initialized')) ||
        (verb==='completed'&&row.result?.completion!==true) ||
        (['passed','failed'].includes(verb)&&row.result?.success!==(verb==='passed'))) {
        throw new HttpError(409,'The statement is inconsistent with this launch.');
      }
      await tx.$executeRawUnsafe(
        'INSERT INTO cmi5_statements(id,session_id,verb,statement) VALUES($1::uuid,$2::uuid,$3,$4::jsonb)',
        row.id,session.id,verb,JSON.stringify({...row,actor:learner}),
      );
      received.push({id:row.id,verb});
      if(verb==='terminated') await tx.$executeRawUnsafe(
        'UPDATE cmi5_launch_sessions SET terminated_at=NOW() WHERE id=$1::uuid',session.id,
      );
    }
    return statements.map(row=>row.id);
  });
}
