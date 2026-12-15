import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../utils/api';
import { Button } from '../ui/button';

type Recommendation = {
  course_id: string; course_title: string; lesson_id: string; lesson_title: string;
  reason: 'retry' | 'submit' | 'continue'; skill: string | null;
};
type Recommendations = { lessons: Recommendation[]; paths: { id: string; title: string; next_course: string }[] };
const reasons = { retry: 'Review and try again', submit: 'Complete an assessment', continue: 'Continue the lesson' };

export function LearningRecommendations() {
  const [recommendations, setRecommendations] = useState<Recommendations>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setError(false);
    api.get<Recommendations>('/courses/my/recommendations')
      .then((result) => { if (active) setRecommendations(result); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [retry]);

  if (error) return <section className="mb-8 space-y-2">
    <h2 className="text-lg font-semibold">Recommended next steps</h2>
    <p role="alert" className="text-sm">Recommendations are temporarily unavailable.</p>
    <Button size="sm" variant="outline" onClick={() => setRetry((value) => value + 1)}>Retry</Button>
  </section>;
  if (!recommendations || (!recommendations.lessons.length && !recommendations.paths.length)) return null;
  return <section className="mb-8 space-y-3">
    <h2 className="text-lg font-semibold">Recommended next steps</h2>
    <ul className="grid gap-3 sm:grid-cols-2">
      {recommendations.lessons.map((lesson) => <li key={lesson.course_id}>
        <Link to={`/courses/${lesson.course_id}/learn/${lesson.lesson_id}`}
          className="block h-full space-y-1 rounded-lg border p-4 hover:border-primary">
          <p className="text-sm text-black/60">{lesson.course_title}</p>
          <p className="font-medium">{lesson.lesson_title}</p>
          <p className="text-sm">{reasons[lesson.reason]}{lesson.skill && ` · ${lesson.skill}`}</p>
        </Link>
      </li>)}
      {recommendations.paths.map((path) => <li key={path.id}>
        <Link to={`/courses/paths/${path.id}`} className="block h-full space-y-1 rounded-lg border p-4 hover:border-primary">
          <p className="text-sm text-black/60">{path.title}</p>
          <p className="font-medium">{path.next_course}</p>
          <p className="text-sm">Continue your learning path</p>
        </Link>
      </li>)}
    </ul>
  </section>;
}
