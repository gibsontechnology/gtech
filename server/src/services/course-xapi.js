import { createHash } from 'node:crypto';
import { config } from '../config.js';
import { prisma } from '../lib/prisma.js';

function stableStatementId(key) {
  const digest=createHash('sha256').update(`gtech-xapi:${key}`).digest('hex');
  return `${digest.slice(0,8)}-${digest.slice(8,12)}-4${digest.slice(13,16)}-8${digest.slice(17,20)}-${digest.slice(20,32)}`;
}

export function courseStatement(courseId,row) {
  const homepage=new URL(config.FRONTEND_URL).origin;
  const activity=new URL(`/courses/${courseId}`,homepage);
  let verb='completed',result={completion:true},type='course';
  if(row.kind==='lesson') {
    activity.pathname+=`/learn/${row.activity_id}`;type='lesson';
  } else if(row.kind==='quiz') {
    activity.hash=`assessment-${row.activity_id}`;type='assessment';
    verb=row.passed?'passed':'failed';
    result={completion:true,success:row.passed,score:{scaled:Number(row.score_percent)/100,raw:Number(row.score_percent),min:0,max:100}};
  }
  const account=createHash('sha256').update(`${courseId}:${row.user_id}`).digest('hex');
  return {
    id:stableStatementId(`${row.kind}:${row.id}`),
    actor:{objectType:'Agent',account:{homePage:homepage,name:account}},
    verb:{id:`http://adlnet.gov/expapi/verbs/${verb}`,display:{en:verb}},
    object:{objectType:'Activity',id:activity.href,definition:{type:`http://adlnet.gov/expapi/activities/${type}`}},
    context:{contextActivities:{parent:[{id:new URL(`/courses/${courseId}`,homepage).href}]}},
    result,timestamp:new Date(row.occurred_at).toISOString(),
  };
}

export async function exportCourseStatements(courseId,from,to) {
  const rows=await prisma.$queryRawUnsafe(
    `WITH events AS (
      SELECT 'course' kind,e.id,e.user_id,e.course_id activity_id,e.completed_at occurred_at,NULL::boolean passed,NULL::numeric score_percent
      FROM enrollments e WHERE e.course_id=$1::uuid AND e.completed_at IS NOT NULL
      UNION ALL
      SELECT 'lesson',p.id,e.user_id,p.lesson_id,p.completed_at,NULL::boolean,NULL::numeric FROM lesson_progress p
      JOIN enrollments e ON e.id=p.enrollment_id WHERE e.course_id=$1::uuid AND p.is_completed AND p.completed_at IS NOT NULL
      UNION ALL
      SELECT 'quiz',a.id,e.user_id,a.assessment_id,a.submitted_at,a.passed,a.score_percent FROM quiz_attempts a
      JOIN enrollments e ON e.id=a.enrollment_id WHERE e.course_id=$1::uuid AND a.submitted_at IS NOT NULL
    ), combined AS (
      SELECT events.*,NULL::jsonb external_statement FROM events
      UNION ALL
      SELECT 'cmi5',st.id,e.user_id,s.lesson_id,st.stored_at,NULL::boolean,NULL::numeric,st.statement
      FROM cmi5_statements st JOIN cmi5_launch_sessions s ON s.id=st.session_id JOIN enrollments e ON e.id=s.enrollment_id
      WHERE e.course_id=$1::uuid
    ) SELECT * FROM combined WHERE occurred_at >= $2::timestamptz AND occurred_at < $3::timestamptz
      ORDER BY occurred_at,id,kind LIMIT 5001`,courseId,from,to,
  );
  return {statements:rows.slice(0,5000).map(row=>row.external_statement??courseStatement(courseId,row)),truncated:rows.length>5000};
}
