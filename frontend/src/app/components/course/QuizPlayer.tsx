import { useEffect, useRef, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { CheckCircle2, XCircle, Clock, AlertCircle, RotateCcw } from 'lucide-react';
import { Button } from '../ui/button';
import { cn } from '../ui/utils';
import { api } from '../../utils/api';

interface QuizQuestion {
  id: string;
  assessment_id: string;
  question_text: string;
  options: string[];
  is_multi_select: boolean;
  max_points?: number;
  partial_credit?: boolean;
  order_index: number;
}

interface Assessment {
  id: string;
  lesson_id: string;
  assessment_type: string;
  title: string;
  description?: string;
  instructions?: string;
  is_mandatory: boolean;
  passing_score?: number;
  time_limit_minutes?: number;
  time_per_question_seconds?: number;
  question_pool_size?: number;
  order_index: number;
  questions: QuizQuestion[];
}

interface QuizSubmitResponse {
  id: string;
  assessment_id: string;
  score_percent: number;
  passed: boolean;
  attempt_number: number;
  attempts_remaining: number | null;
  passing_score?: number;
  results: Array<{
    question_text: string;
    your_answer?: string;
    correct_answer: string;
    correct: boolean;
    earned_points?: number;
    max_points?: number;
    explanation: string;
  }>;
  submitted_at: string;
}

function UntimedQuizPlayer({
  assessment,
  onComplete,
}: {
  assessment: Assessment;
  onComplete?: (score: number, passed: boolean) => void;
}) {
  const questions = [...(assessment.questions ?? [])].sort((a, b) => a.order_index - b.order_index || a.id.localeCompare(b.id));
  const passingScore = assessment.passing_score ?? 70;

  // answers[i] is a Set of selected indices for question i
  const [answers, setAnswers] = useState<Set<number>[]>(() => questions.map(() => new Set<number>()));
  const [currentIdx, setCurrentIdx] = useState(0);
  const [result, setResult] = useState<QuizSubmitResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const currentQuestion = questions[currentIdx];
  const answeredCount = answers.filter((s) => s.size > 0).length;

  const doSubmit = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // Build payload: single-select → int, multi-select → int[]
      const payload = questions.map((q, i) => {
        const sel = [...answers[i]];
        return q.is_multi_select ? sel : (sel[0] ?? null);
      });
      const response = await api.post<QuizSubmitResponse>(
        `/courses/assessments/${assessment.id}/submit`,
        { answers: payload }
      );
      setResult(response);
      onComplete?.(response.score_percent, response.passed);
    } catch (err: any) {
      setError(err.message || 'Failed to submit quiz');
    } finally {
      setLoading(false);
    }
  }, [answers, assessment.id, questions, onComplete]);

  const toggleOption = (optIdx: number) => {
    setAnswers((prev) => {
      const next = prev.map((s) => new Set(s));
      if (currentQuestion.is_multi_select) {
        next[currentIdx].has(optIdx) ? next[currentIdx].delete(optIdx) : next[currentIdx].add(optIdx);
      } else {
        next[currentIdx] = new Set([optIdx]);
      }
      return next;
    });
  };

  const handleSubmitClick = () => {
    const unanswered = answers.filter((s) => s.size === 0).length;
    if (unanswered > 0 && !confirm(`${unanswered} question(s) unanswered. Submit anyway?`)) return;
    doSubmit();
  };

  if (result) {
    return <QuizResults result={result} passingScore={passingScore} onRetry={() => {
      setAnswers(questions.map(() => new Set()));
      setCurrentIdx(0);
      setResult(null);
      setError('');
    }} />;
  }

  if (!currentQuestion) return <p className="text-sm text-black/60">This quiz has no questions yet.</p>;

  // ── Quiz screen ───────────────────────────────────────────────────────────
  const isMulti = currentQuestion.is_multi_select;

  return (
    <div className="space-y-5">
      {/* Header row */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold">{assessment.title}</h2>
          {assessment.description && <p className="text-sm text-black/60 mt-0.5">{assessment.description}</p>}
          <p className="text-xs text-black/40 mt-1">Passing score: {passingScore}%</p>
        </div>
      </div>

      {assessment.instructions && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
          <p className="text-sm text-blue-900">{assessment.instructions}</p>
        </div>
      )}

      {error && <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">{error}</div>}

      {/* Progress bar */}
      <div className="flex items-center gap-3">
        <span className="text-sm text-black/50 shrink-0">
          {currentIdx + 1} / {questions.length}
        </span>
        <div className="flex-1 h-1.5 bg-gray-200 rounded-full overflow-hidden">
          <div
            className="h-full bg-blue-500 transition-all"
            style={{ width: `${((currentIdx + 1) / questions.length) * 100}%` }}
          />
        </div>
        <span className="text-xs text-black/40 shrink-0">{answeredCount} answered</span>
      </div>

      {/* Question */}
      <AnimatePresence mode="wait">
        <motion.div
          key={currentIdx}
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -16 }}
          className="space-y-3"
        >
          <div className="flex items-start gap-2">
            <p className="text-base font-semibold leading-snug flex-1">{currentQuestion.question_text}</p>
            {isMulti && (
              <span className="shrink-0 text-xs bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full mt-0.5">
                Select all that apply
              </span>
            )}
          </div>

          <div className="space-y-2">
            {(currentQuestion.options ?? []).map((option, optIdx) => {
              const selected = answers[currentIdx].has(optIdx);
              return (
                <motion.button
                  key={optIdx}
                  whileHover={{ x: 3 }}
                  onClick={() => toggleOption(optIdx)}
                  className={cn(
                    'w-full text-left p-3.5 rounded-lg border-2 transition-colors flex items-center gap-3',
                    selected ? 'border-blue-500 bg-blue-50' : 'border-gray-200 bg-white hover:border-gray-300'
                  )}
                >
                  {/* Checkbox for multi, radio for single */}
                  <div className={cn(
                    'w-5 h-5 shrink-0 border-2 flex items-center justify-center transition-colors',
                    isMulti ? 'rounded' : 'rounded-full',
                    selected ? 'border-blue-500 bg-blue-500' : 'border-gray-300'
                  )}>
                    {selected && (
                      isMulti
                        ? <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 12 12"><path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
                        : <div className="w-2 h-2 bg-white rounded-full" />
                    )}
                  </div>
                  <span className="text-black/75 text-sm">{option}</span>
                </motion.button>
              );
            })}
          </div>
        </motion.div>
      </AnimatePresence>

      {/* Navigation */}
      <div className="flex items-center justify-between pt-4 border-t">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
          disabled={currentIdx === 0}
        >
          ← Previous
        </Button>

        {/* Dot nav */}
        <div className="flex gap-1.5">
          {questions.map((_, idx) => (
            <button
              key={idx}
              onClick={() => setCurrentIdx(idx)}
              className={cn(
                'w-2.5 h-2.5 rounded-full transition-colors',
                idx === currentIdx ? 'bg-blue-600' : answers[idx].size > 0 ? 'bg-blue-300' : 'bg-gray-300'
              )}
              title={`Question ${idx + 1}`}
            />
          ))}
        </div>

        {currentIdx === questions.length - 1 ? (
          <Button
            size="sm"
            onClick={handleSubmitClick}
            disabled={loading}
            className="bg-green-600 hover:bg-green-700"
          >
            {loading ? 'Submitting…' : 'Submit Quiz'}
          </Button>
        ) : (
          <Button size="sm" onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}>
            Next →
          </Button>
        )}
      </div>
    </div>
  );
}

function QuizResults({ result, passingScore, onRetry, retrying }: {
  result: QuizSubmitResponse;
  passingScore: number;
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
        <div className={cn('rounded-xl p-6 border', result.passed ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200')}>
          <div className="flex items-start gap-3">
            {result.passed
              ? <CheckCircle2 className="w-7 h-7 text-green-600 mt-0.5 shrink-0" />
              : <XCircle className="w-7 h-7 text-red-600 mt-0.5 shrink-0" />}
            <div>
              <h3 className={cn('text-xl font-bold', result.passed ? 'text-green-900' : 'text-red-900')}>
                {result.passed ? 'Quiz Passed!' : 'Quiz Not Passed'}
              </h3>
              <p className={cn('text-sm mt-1', result.passed ? 'text-green-800' : 'text-red-800')}>
                Score: <strong>{result.score_percent.toFixed(1)}%</strong> — passing score: {passingScore}%
              </p>
              <p className="text-xs text-black/40 mt-1">Attempt #{result.attempt_number}</p>
            </div>
          </div>
        </div>

        {result.results.length > 0 && <div className="space-y-3">
          <h3 className="font-semibold text-lg">Review</h3>
          {result.results.map((res, idx) => (
            <motion.div
              key={idx}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: idx * 0.04 }}
              className={cn('rounded-lg p-4 border', res.correct ? 'border-green-200 bg-green-50' : 'border-red-200 bg-red-50')}
            >
              <div className="flex items-start gap-3">
                {res.correct
                  ? <CheckCircle2 className="w-5 h-5 text-green-600 mt-0.5 shrink-0" />
                  : <XCircle className="w-5 h-5 text-red-600 mt-0.5 shrink-0" />}
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-black/80">{res.question_text}</p>
                  <div className="mt-2 space-y-1 text-sm">
                    {res.your_answer && (
                      <p className={res.correct ? 'text-green-700' : 'text-red-700'}>
                        Your answer: <span className="font-medium">{res.your_answer}</span>
                      </p>
                    )}
                    {!res.correct && (
                      <p className="text-green-700">
                        Correct: <span className="font-medium">{res.correct_answer}</span>
                      </p>
                    )}
                    {res.explanation && <p className="text-black/50 italic mt-1">{res.explanation}</p>}
                  </div>
                </div>
              </div>
            </motion.div>
          ))}
        </div>}

        {!result.passed && result.attempts_remaining === 0 && (
          <p className="text-sm text-black/60">You have used all attempts for this quiz.</p>
        )}
        {!result.passed && result.attempts_remaining !== 0 && (
          <Button variant="outline" className="w-full gap-2" onClick={onRetry} disabled={retrying}>
            <RotateCcw className="w-4 h-4" /> Try Again
          </Button>
        )}
      </motion.div>
    );
}

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

type TimedQuestion = {
  id: string;
  question: QuizQuestion;
  question_index: number;
  question_count: number;
  server_time: string;
  quiz_deadline: string | null;
  question_deadline: string | null;
};
type TimedSession = TimedQuestion | { id: string; result: QuizSubmitResponse };
type QuizPlayerProps = { assessment: Assessment; onComplete?: (score: number, passed: boolean) => void };

function TimedQuizPlayer({ assessment, onComplete }: QuizPlayerProps) {
  const [session, setSession] = useState<TimedSession>();
  const [selection, setSelection] = useState<number[]>([]);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestInFlight = useRef(false);
  const autoAdvanced = useRef<string | undefined>(undefined);
  const active = session && 'question' in session ? session : undefined;
  const result = session && 'result' in session ? session.result : undefined;
  const sessionPath = `/courses/assessments/${assessment.id}/timed-session`;

  async function loadSession(path: string, body: object) {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await api.post<TimedSession>(path, body);
      setSession(next);
      setSelection([]);
      setElapsedMs(0);
      if ('result' in next && !result) onComplete?.(next.result.score_percent, next.result.passed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the quiz');
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!active) return;
    const receivedAt = performance.now();
    const timer = window.setInterval(() => setElapsedMs(performance.now() - receivedAt), 200);
    return () => window.clearInterval(timer);
  }, [active]);

  const remainingSeconds = (deadline: string | null | undefined) => {
    if (!deadline || !active) return null;
    return Math.max(0, Math.ceil((Date.parse(deadline) - Date.parse(active.server_time) - elapsedMs) / 1000));
  };
  const quizTime = remainingSeconds(active?.quiz_deadline);
  const questionTime = remainingSeconds(active?.question_deadline);
  const timeUp = quizTime === 0 || questionTime === 0;

  function submit(answer: number | number[] | null) {
    if (!active) return;
    void loadSession(`${sessionPath}/${active.id}/answer`, { question_index: active.question_index, answer });
  }

  useEffect(() => {
    if (!active || !timeUp || busy) return;
    const questionKey = `${active.id}:${active.question_index}:${active.server_time}`;
    if (autoAdvanced.current === questionKey) return;
    autoAdvanced.current = questionKey;
    submit(null);
  }, [active, timeUp, busy]);

  const errorMessage = error && <p role="alert" className="text-sm text-red-700">{error}</p>;
  if (result) {
    return <div className="space-y-3">
      <QuizResults result={result} passingScore={result.passing_score ?? assessment.passing_score ?? 70}
        retrying={busy} onRetry={() => void loadSession(sessionPath, { previous_session_id: session?.id })} />
      {errorMessage}
    </div>;
  }

  if (!active) {
    return <div className="space-y-3">
      <h2 className="text-xl font-bold">{assessment.title}</h2>
      {assessment.instructions && <p className="text-sm">{assessment.instructions}</p>}
      {Boolean(assessment.time_limit_minutes) && <p className="text-sm">Quiz time limit: {assessment.time_limit_minutes} min</p>}
      {Boolean(assessment.time_per_question_seconds) && <p className="text-sm">Question time limit: {assessment.time_per_question_seconds} sec</p>}
      {Boolean(assessment.question_pool_size) && <p className="text-sm">{assessment.question_pool_size} questions are drawn for each attempt.</p>}
      <p className="text-sm text-black/60">You can resume where you left off, and submitted answers are locked.
        {(assessment.time_limit_minutes || assessment.time_per_question_seconds) ? ' Timing continues when you leave the page.' : ''}
      </p>
      {errorMessage}
      <Button disabled={busy} onClick={() => void loadSession(sessionPath, {})}>Start or resume quiz</Button>
    </div>;
  }

  const { question, question_index: index, question_count: total } = active;
  function select(option: number) {
    setSelection((current) => {
      if (!question.is_multi_select) return [option];
      return current.includes(option) ? current.filter((value) => value !== option) : [...current, option];
    });
  }

  return <div className="space-y-4">
    <h2 className="text-xl font-bold">{assessment.title}</h2>
    <div className="flex flex-wrap items-center gap-4 text-sm">
      <span>Question {index + 1} of {total}</span>
      {quizTime !== null && <span className="flex items-center gap-1"><Clock className="w-4 h-4" aria-hidden /> Quiz {formatTime(quizTime)}</span>}
      {questionTime !== null && <span>Question {formatTime(questionTime)}</span>}
    </div>
    <fieldset className="space-y-2" disabled={busy || timeUp}>
      <legend className="mb-2 font-semibold">{question.question_text}</legend>
      {Boolean(question.max_points && question.max_points > 1) && <p className="text-sm">{question.max_points} points</p>}
      {question.partial_credit && <p className="text-sm">Partial credit is available. Incorrect selections reduce credit.</p>}
      {question.options.map((option, optionIndex) => <label key={optionIndex} className="flex items-center gap-3 rounded-lg border p-3 text-sm">
        <input type={question.is_multi_select ? 'checkbox' : 'radio'} name={`quiz-${assessment.id}-${question.id}`}
          checked={selection.includes(optionIndex)} onChange={() => select(optionIndex)} />
        {option}
      </label>)}
    </fieldset>
    {errorMessage}
    {timeUp ? <Button variant="outline" disabled={busy} onClick={() => submit(null)}>Continue after timeout</Button> :
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !selection.length} onClick={() => submit(question.is_multi_select ? selection : selection[0])}>
          {index === total - 1 ? 'Submit Quiz' : 'Submit answer'}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => submit(null)}>
          {index === total - 1 ? 'Skip and finish' : 'Skip question'}
        </Button>
      </div>}
  </div>;
}

export function QuizPlayer(props: QuizPlayerProps) {
  const { assessment } = props;
  if (assessment.time_limit_minutes || assessment.time_per_question_seconds || assessment.question_pool_size) {
    return <TimedQuizPlayer {...props} />;
  }
  return <UntimedQuizPlayer {...props} />;
}
