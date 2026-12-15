import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../../components/ui/button';
import { api } from '../../utils/api';
import { DiscussionInbox } from '../../components/course/DiscussionInbox';

export function TeachingCourses() {
  const [courses, setCourses] = useState<Array<{ id: string; title: string }>>();
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setError('');
    api.get<Array<{ id: string; title: string }>>('/courses/admin/all')
      .then((data) => { if (active) setCourses(data); })
      .catch((failure) => { if (active) setError(failure instanceof Error ? failure.message : 'Unable to load your courses.'); });
    return () => { active = false; };
  }, [refresh]);

  return <main className="mx-auto min-h-[60vh] max-w-4xl px-4 pb-16 pt-24">
    <h1 className="mb-6 text-3xl font-semibold">Teaching courses</h1>
    <DiscussionInbox />
    <Button asChild variant="outline" className="mb-4"><Link to="/admin/courses/paths">Manage learning paths</Link></Button>
    {error ? <div className="space-y-2">
      <p role="alert">{error}</p>
      <Button variant="outline" onClick={() => setRefresh((value) => value + 1)}>Retry</Button>
    </div> : !courses ? <p role="status">Loading courses…</p> : !courses.length ? <p>No courses are assigned to you.</p> :
      <ul className="divide-y rounded border">
        {courses.map((course) => <li key={course.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
          <span className="font-medium">{course.title}</span>
          <Button asChild variant="outline"><Link to={`/admin/courses/${course.id}/builder?view=gradebook`}>Open gradebook<span className="sr-only"> for {course.title}</span></Link></Button>
        </li>)}
      </ul>}
  </main>;
}
