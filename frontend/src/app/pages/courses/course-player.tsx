import { useState, useRef, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router';
import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronLeft, ChevronRight, CheckCircle, Circle,
  ChevronDown, ChevronUp, Menu, X, Award, BookOpen, Bot, Download, Share2,
} from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog';
import { ContentBlockRenderer } from '../../components/course/ContentBlockRenderer';
import { QuizPlayer } from '../../components/course/QuizPlayer';
import { AssignmentViewer } from '../../components/course/AssignmentViewer';
import { LessonDiscussion } from '../../components/course/LessonDiscussion';
import { LessonTranscripts, TranslatedLesson, useLessonResources } from '../../components/course/LessonAccessibility';
import { CourseLanguageSelect, flattenCourseSections, useCourseTranslation } from '../../components/course/CourseTranslations';
import { LtiLessonLaunch } from '../../components/course/LtiLesson';
import { ClassroomAssistant } from '../../components/classroom-assistant';
import { useCourseStore, type Course, type Lesson } from '../../store/courseStore';
import { useAuthStore } from '../../store/authStore';
import { api } from '../../utils/api';
import { cn } from '../../components/ui/utils';
import { sanitizeHtml } from '../../utils/sanitizeHtml';

function getAllLessons(course: Course): Lesson[] {
  return flattenCourseSections(course.sections).flatMap(section => section.lessons);
}

/** Auto-complete lesson types that need no explicit action from the user. */
const AUTO_COMPLETE_TYPES = new Set(['text', 'document', 'code']);

export function CoursePlayer() {
  const { courseId, lessonId } = useParams<{ courseId: string; lessonId: string }>();
  const languages = useCourseTranslation(courseId);
  const { translation } = languages;
  const navigate = useNavigate();
  const {
    getLessonProgress,
    markLessonComplete,
    saveWatchPosition,
    getCourseProgress,
    hasCertificate,
    currentCourse,
    setCurrentCourse,
    getEnrollment,
    setEnrollments,   // ← needed to sync progress_percent back into the ring
  } = useCourseStore();
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated());

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());
  const [currentLesson, setCurrentLesson] = useState<Lesson | null>(null);
  const [lessonLoading, setLessonLoading] = useState(false);
  const [lessonError, setLessonError] = useState('');
  const [completionModal, setCompletionModal] = useState<{ certNumber: string; courseTitle: string; badgeIssued: boolean } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const lessonHeading = useRef<HTMLHeadingElement>(null);
  const resources = useLessonResources(isAuthenticated ? courseId : undefined, lessonId);
  const saveInterval = useRef<ReturnType<typeof setInterval>>();

  // ── Auth guard ────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isAuthenticated) {
      navigate(`/login?redirect=/courses/${courseId}/learn`, { replace: true });
    }
  }, [isAuthenticated]);

  // ── Load course ───────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!courseId) return;
    if (currentCourse?.id === courseId) {
      if (currentCourse.sections?.length) {
        setExpandedSections(new Set(flattenCourseSections(currentCourse.sections).map(section => section.id)));
      }
      return;
    }
    let active = true;
    api.get<Course>(`/courses/${courseId}`).then((c) => {
      if (!active) return;
      setCurrentCourse(c);
      if (c.sections?.length) setExpandedSections(new Set(flattenCourseSections(c.sections).map(section => section.id)));
    }).catch(() => { if (active) setLessonError('Unable to load the course.'); });
    return () => { active = false; };
  }, [courseId]);

  // ── Navigate to resume lesson when no lessonId ────────────────────────────────
  useEffect(() => {
    if (!courseId || lessonId) return;
    const course = currentCourse?.id === courseId ? currentCourse : undefined;
    if (!course?.sections?.length) return;
    const enrollment = getEnrollment(courseId);
    const resumeId = enrollment?.last_accessed_lesson_id;
    const allLessons = getAllLessons(course);
    if (resumeId && allLessons.some((l) => l.id === resumeId)) {
      navigate(`/courses/${courseId}/learn/${resumeId}`, { replace: true });
    } else {
      const first = allLessons[0];
      if (first) navigate(`/courses/${courseId}/learn/${first.id}`, { replace: true });
    }
  }, [courseId, lessonId, currentCourse]);

  // ── Load lesson detail ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!courseId || !lessonId) return;
    let active = true;
    setCurrentLesson(null);
    setLessonLoading(true);
    setLessonError('');
    api.get<Lesson>(`/courses/${courseId}/lessons/${lessonId}`)
      .then(lesson => { if (active) setCurrentLesson(lesson); })
      .catch(error => { if (active) setLessonError(error instanceof Error ? error.message : 'Unable to load this lesson.'); })
      .finally(() => { if (active) setLessonLoading(false); });
    return () => { active = false; };
  }, [courseId, lessonId]);

  useEffect(() => {
    if (currentLesson?.id && !lessonLoading) lessonHeading.current?.focus();
  }, [currentLesson?.id, lessonLoading]);

  // ── Restore video position ────────────────────────────────────────────────────
  useEffect(() => {
    if (!currentLesson || !courseId) return;
    const lp = getLessonProgress(courseId, currentLesson.id);
    if (videoRef.current && lp?.watch_position_seconds) {
      videoRef.current.currentTime = lp.watch_position_seconds;
    }
  }, [currentLesson?.id]);

  // ── Core: post progress to backend + sync ring ────────────────────────────────
  const postProgress = useCallback(async (isCompleted: boolean, watchSeconds = 0) => {
    if (!courseId || !currentLesson) return;
    try {
      const res = await api.post<{
        is_completed: boolean;
        progress_percent: number;
        certificate_number?: string;
        badge_issued?: boolean;
      }>(
        `/courses/${courseId}/lessons/${currentLesson.id}/progress`,
        { watch_position_seconds: watchSeconds, is_completed: isCompleted },
      );
      if (res.is_completed) markLessonComplete(courseId, currentLesson.id);
      setEnrollments(
        useCourseStore.getState().enrollments.map((e) =>
          e.course_id === courseId
            ? { ...e, progress_percent: res.progress_percent, status: res.progress_percent >= 100 ? 'completed' : e.status }
            : e,
        ),
      );
      if (res.certificate_number && currentCourse) {
        setCompletionModal({
          certNumber: res.certificate_number,
          courseTitle: currentCourse.title,
          badgeIssued: res.badge_issued ?? false,
        });
      }
    } catch { /* non-blocking — silently ignore */ }
  }, [courseId, currentLesson, currentCourse]);

  // ── Auto-complete text / code / document lessons after 15 s on page ─────────
  useEffect(() => {
    if (!currentLesson || !courseId) return;
    if (!AUTO_COMPLETE_TYPES.has(currentLesson.lesson_type)) return;
    const lp = getLessonProgress(courseId, currentLesson.id);
    if (lp?.is_completed) return;
    const hasMandatory = (currentLesson.assessments ?? []).some((a) => a.is_mandatory);
    if (hasMandatory) return;
    const timer = setTimeout(() => postProgress(true, 0), 15_000);
    return () => clearTimeout(timer);
  }, [currentLesson?.id]);

  // ── Video: save position every 5 s and check 70% completion ──────────────────
  useEffect(() => {
    if (currentLesson?.lesson_type !== 'video') return;
    saveInterval.current = setInterval(() => {
      if (!videoRef.current || !courseId || !currentLesson) return;
      const pos = Math.floor(videoRef.current.currentTime);
      saveWatchPosition(courseId, currentLesson.id, pos);

      const lp = getLessonProgress(courseId, currentLesson.id);
      if (lp?.is_completed) return; // already completed

      const duration = currentLesson.duration_seconds ?? Math.floor(videoRef.current.duration);
      const reached70 = duration > 0 && pos / duration >= 0.70;

      // Only send is_completed=true when we've actually crossed 70%; otherwise
      // just save the position so the backend can track watch time.
      api.post<{ is_completed: boolean; progress_percent: number; certificate_number?: string; badge_issued?: boolean }>(
        `/courses/${courseId}/lessons/${currentLesson.id}/progress`,
        { watch_position_seconds: pos, is_completed: reached70 },
      ).then((res) => {
        if (res.is_completed) markLessonComplete(courseId, currentLesson.id);
        setEnrollments(
          useCourseStore.getState().enrollments.map((e) =>
            e.course_id === courseId
              ? { ...e, progress_percent: res.progress_percent, status: res.progress_percent >= 100 ? 'completed' : e.status }
              : e,
          ),
        );
        if (res.certificate_number) {
          const course = useCourseStore.getState().currentCourse;
          if (course) setCompletionModal({ certNumber: res.certificate_number, courseTitle: course.title, badgeIssued: res.badge_issued ?? false });
        }
      }).catch(() => {});
    }, 5000);
    return () => clearInterval(saveInterval.current);
  }, [currentLesson?.id]);

  // Must be declared before any early return — hooks must run unconditionally.
  const nextLessonRef = useRef<Lesson | null>(null);

  // ── Video ended ───────────────────────────────────────────────────────────────
  const handleVideoEnded = useCallback(async () => {
    const secs = videoRef.current ? Math.floor(videoRef.current.currentTime) : 0;
    await postProgress(true, secs);
    if (nextLessonRef.current) goToLesson(nextLessonRef.current);
  }, [postProgress]);

  // ── Quiz / assignment completed ───────────────────────────────────────────────
  const handleAssessmentPassed = useCallback(async () => {
    await postProgress(true, 0);
  }, [postProgress]);

  const course = currentCourse?.id === courseId ? currentCourse : null;
  if (!course) {
    return (
      <div className="flex h-screen items-center justify-center">
        {lessonError ? <p role="alert">{lessonError}</p> : <p role="status" className="text-black/60">Loading course…</p>}
      </div>
    );
  }

  const allLessons = getAllLessons(course);
  const currentIndex = allLessons.findIndex((l) => l.id === currentLesson?.id);
  const prevLesson = currentIndex > 0 ? allLessons[currentIndex - 1] : null;
  const nextLesson = currentIndex < allLessons.length - 1 ? allLessons[currentIndex + 1] : null;

  // Keep ref in sync so async callbacks always see the latest value.
  nextLessonRef.current = nextLesson;

  const progress = getCourseProgress(course.id);
  const lp = currentLesson ? getLessonProgress(course.id, currentLesson.id) : undefined;

  const goToLesson = (lesson: Lesson) => navigate(`/courses/${courseId}/learn/${lesson.id}`);
  const toggleSection = (id: string) =>
    setExpandedSections((prev) => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const hasContentBlocks = (currentLesson?.content_blocks?.length ?? 0) > 0;
  const hasAssessments = (currentLesson?.assessments?.length ?? 0) > 0;

  return (
    <div className="flex h-screen bg-white overflow-hidden">
      {/* ── Sidebar ── */}
      <AnimatePresence>
        {sidebarOpen && (
          <motion.aside
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 320, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="flex-shrink-0 border-r border-black/10 flex flex-col overflow-hidden"
          >
            <div className="p-4 border-b border-black/10 flex-shrink-0">
              <div className="flex items-center gap-3">
                {/* Progress ring — driven by enrollment.progress_percent from store */}
                <div className="relative w-10 h-10 flex-shrink-0">
                  <svg className="w-10 h-10 -rotate-90" viewBox="0 0 36 36">
                    <circle cx="18" cy="18" r="15.9" fill="none" stroke="#e5e7eb" strokeWidth="3" />
                    <circle
                      cx="18" cy="18" r="15.9" fill="none" stroke="#8B1522" strokeWidth="3"
                      strokeDasharray={`${progress} ${100 - progress}`}
                      strokeLinecap="round"
                    />
                  </svg>
                  <span className="absolute inset-0 flex items-center justify-center text-xs font-bold">
                    {Math.round(progress)}%
                  </span>
                </div>
                <button
                  type="button"
                  className="font-semibold text-sm hover:underline text-left line-clamp-2"
                  onClick={() => navigate(`/courses/${courseId}`)}
                >
                  <span lang={translation?.language} dir="auto">{translation?.title ?? course.title}</span>
                </button>
              </div>
            </div>

            <nav id="course-lesson-list" aria-label="Course lessons" className="flex-1 overflow-y-auto">
              {flattenCourseSections(course.sections).map((section, si) => {
                const isOpen = expandedSections.has(section.id);
                return (
                  <div key={section.id}>
                    <button
                      type="button"
                      className="w-full flex items-center justify-between px-4 py-3 hover:bg-black/5 text-sm font-medium"
                      aria-expanded={isOpen}
                      aria-controls={'player-section-' + section.id}
                      onClick={() => toggleSection(section.id)}
                    >
                      <span className="text-left" dir="auto" lang={translation?.section_titles[section.id] ? translation.language : undefined}>
                        {si + 1}. {translation?.section_titles[section.id] ?? section.title}
                      </span>
                      {isOpen ? <ChevronUp className="w-4 h-4 flex-shrink-0" /> : <ChevronDown className="w-4 h-4 flex-shrink-0" />}
                    </button>
                    <div id={'player-section-' + section.id} hidden={!isOpen}>{section.lessons.map((lesson, li) => {
                      const lProgress = getLessonProgress(course.id, lesson.id);
                      const isActive = lesson.id === currentLesson?.id;
                      return (
                        <button
                          key={lesson.id}
                          type="button"
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => goToLesson(lesson)}
                          className={cn(
                            'w-full flex items-center gap-3 px-4 py-2.5 text-sm text-left transition-colors border-l-2',
                            isActive
                              ? 'bg-primary/10 border-primary text-primary'
                              : 'hover:bg-black/5 border-transparent',
                          )}
                        >
                          {lProgress?.is_completed
                            ? <><CheckCircle aria-hidden="true" className="w-4 h-4 text-green-500 flex-shrink-0" />
                              <span className="sr-only">Completed</span></>
                            : <Circle aria-hidden="true" className="w-4 h-4 text-black/30 flex-shrink-0" />}
                          <span className="flex-1 line-clamp-2">{si + 1}.{li + 1} {lesson.title}</span>
                          {lesson.is_preview && (
                            <span className="text-xs text-primary flex-shrink-0">Preview</span>
                          )}
                        </button>
                      );
                    })}</div>
                  </div>
                );
              })}
            </nav>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* ── Main content ── */}
      <div className={cn('flex flex-col overflow-hidden transition-all', assistantOpen ? 'flex-1 min-w-0' : 'flex-1')}>
        {/* Top bar */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-black/10 flex-shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="p-1.5 rounded hover:bg-black/5 text-black/40 hover:text-black/70 transition-colors"
              title="Home"
              aria-label="Home"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M3 9.75L12 3l9 6.75V21a.75.75 0 01-.75.75H15a.75.75 0 01-.75-.75v-4.5h-4.5V21a.75.75 0 01-.75.75H3.75A.75.75 0 013 21V9.75z" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => navigate('/courses/my-learning')}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded hover:bg-black/5 text-xs text-black/50 hover:text-black/80 transition-colors"
              title="My Learning"
            >
              <BookOpen className="w-3.5 h-3.5" />
              My Learning
            </button>
            <div className="w-px h-5 bg-black/10 mx-1" />
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen?'Hide lesson list':'Show lesson list'}
              aria-expanded={sidebarOpen}
              aria-controls={sidebarOpen ? 'course-lesson-list' : undefined}
              className="p-1.5 rounded hover:bg-black/5"
            >
              {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <span className="text-sm text-black/50 hidden md:block truncate max-w-xs">
              {currentLesson?.title}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {hasCertificate(course.id) && (
              <Button size="sm" variant="outline" onClick={() => navigate('/courses/my-learning')}>
                <Award className="w-4 h-4 mr-1 text-amber-500" /> Certificate
              </Button>
            )}
            <Button size="sm" variant="outline" aria-label="Previous lesson" disabled={!prevLesson} onClick={() => prevLesson && goToLesson(prevLesson)}>
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <Button size="sm" variant="outline" aria-label="Next lesson" disabled={!nextLesson} onClick={() => nextLesson && goToLesson(nextLesson)}>
              <ChevronRight className="w-4 h-4" />
            </Button>
            {course.tutor_enabled !== false && <Button
              size="sm"
              variant={assistantOpen ? 'default' : 'outline'}
              onClick={() => setAssistantOpen((v) => !v)}
              className="flex items-center gap-1.5"
              title="Classroom Assistant"
              aria-label="Classroom assistant"
              aria-expanded={assistantOpen}
            >
              <Bot className="w-4 h-4" />
              <span className="hidden sm:inline">Assistant</span>
            </Button>}
          </div>
        </div>

        {/* Lesson body */}
        <main className="flex-1 overflow-y-auto">
          {lessonLoading ? (
            <div className="flex items-center justify-center h-64">
              <p role="status" className="text-black/60">Loading lesson…</p>
            </div>
          ) : !currentLesson ? (
            <div className="flex items-center justify-center h-64">
              {lessonError ? <p role="alert">{lessonError}</p> : <p className="text-black/60">Select a lesson to begin.</p>}
            </div>
          ) : (
            <div className="max-w-4xl mx-auto px-4 sm:px-8 py-8">
              {languages.rows.length > 0 && <div className="mb-4"><CourseLanguageSelect {...languages} /></div>}
              <h1 ref={lessonHeading} tabIndex={-1} className="text-3xl mb-6">{currentLesson.title}</h1>
              {resources && <TranslatedLesson key={currentLesson.id + ':' + (translation?.language ?? '')}
                rows={resources.rows} title={currentLesson.title} preferredLanguage={translation?.language} />}
              {currentLesson.has_lti_tool && <LtiLessonLaunch key={`lti-${currentLesson.id}`} courseId={course.id} lessonId={currentLesson.id} />}
              {currentLesson.has_cmi5_unit && <LtiLessonLaunch key={`cmi5-${currentLesson.id}`} courseId={course.id} lessonId={currentLesson.id} kind="cmi5" />}

              {/* ── Legacy video (lesson_type = video, no content_blocks) ── */}
              {currentLesson.lesson_type === 'video' && currentLesson.video_url && !hasContentBlocks && (
                <div className="rounded-xl overflow-hidden bg-black mb-8 aspect-video">
                  <video
                    ref={videoRef}
                    src={currentLesson.video_url}
                    controls
                    preload="metadata"
                    aria-label={currentLesson.title}
                    className="w-full h-full"
                    onEnded={handleVideoEnded}
                  >
                    {resources?.rows.map(row => resources.tracks[row.language] && <track
                      key={row.language} kind="captions" srcLang={row.language} label={row.language_name}
                      src={resources.tracks[row.language]} />)}
                  </video>
                </div>
              )}

              {/* ── Legacy text content (no content_blocks) ── */}
              {['text', 'code', 'document'].includes(currentLesson.lesson_type) &&
                currentLesson.content && !hasContentBlocks && (
                  <div className="mb-8 prose max-w-none"
                    dangerouslySetInnerHTML={{ __html: sanitizeHtml(currentLesson.content) }}
                  />
                )}

              {/* ── Rich content blocks ── */}
              {resources && <LessonTranscripts rows={resources.rows} title={currentLesson.title} />}
              {hasContentBlocks && (
                <div className="mb-8 space-y-0">
                  {currentLesson.content_blocks!
                    .slice()
                    .sort((a, b) => a.order_index - b.order_index)
                    .map((block) => (
                      <ContentBlockRenderer key={block.id} block={block} />
                    ))}
                </div>
              )}

              {/* ── Assessments ── */}
              {hasAssessments && (
                <div className="mt-10 space-y-8">
                  <h2 className="text-xl font-semibold border-t border-black/10 pt-6">Assessments</h2>
                  {currentLesson.assessments!
                    .slice()
                    .sort((a, b) => a.order_index - b.order_index)
                    .map((assessment) => (
                      <div key={assessment.id} className="border border-black/10 rounded-xl p-6">
                        {assessment.assessment_type === 'quiz' ? (
                          <QuizPlayer
                            assessment={assessment}
                            onComplete={(_score, passed) => {
                              // Only fire after the quiz passes the required threshold.
                              // The backend will verify the QuizAttempt independently.
                              if (passed) {
                                handleAssessmentPassed();
                              }
                            }}
                          />
                        ) : (
                          <AssignmentViewer
                            assessment={assessment}
                          />
                        )}
                      </div>
                    ))}
                </div>
              )}

              {/* ── Bottom navigation ── */}
              <div className="flex items-center justify-between pt-8 mt-8 border-t border-black/10">
                <Button variant="outline" disabled={!prevLesson} onClick={() => prevLesson && goToLesson(prevLesson)}>
                  <ChevronLeft className="w-4 h-4 mr-1" /> Previous
                </Button>

                {/* Status indicator — display only, no manual complete button */}
                <div className="flex items-center gap-2 text-sm">
                  {lp?.is_completed && (
                    <span className="flex items-center gap-1 text-green-600">
                      <CheckCircle className="w-4 h-4" /> Completed
                    </span>
                  )}
                </div>

                <Button variant="outline" disabled={!nextLesson} onClick={() => nextLesson && goToLesson(nextLesson)}>
                  Next <ChevronRight className="w-4 h-4 ml-1" />
                </Button>
              </div>

              <LessonDiscussion key={currentLesson.id} courseId={course.id} lessonId={currentLesson.id} />
            </div>
          )}
        </main>
      </div>

      {/* ── Right panel: Classroom Assistant ── */}
      <AnimatePresence>
        {course.tutor_enabled !== false && assistantOpen && (
          <motion.aside
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 380, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="flex-shrink-0 border-l border-black/10 flex flex-col overflow-hidden bg-white"
          >
            <ClassroomAssistant courseId={course.id} courseTitle={course.title} />
          </motion.aside>
        )}
      </AnimatePresence>

      {/* ── Course Completion Modal ── */}
      <Dialog open={Boolean(completionModal)} onOpenChange={open => { if (!open) setCompletionModal(null); }}>
        {completionModal && <DialogContent
          className="block max-h-[90vh] overflow-y-auto rounded-3xl bg-white p-8 text-center sm:max-w-md"
          onCloseAutoFocus={event => {
            if (lessonHeading.current) {
              event.preventDefault();
              lessonHeading.current.focus();
            }
          }}>

              {/* Medal icon */}
              <div className="flex justify-center mb-6">
                <div className="relative">
                  <div className="w-24 h-24 rounded-full bg-gradient-to-br from-amber-300 to-amber-500 flex items-center justify-center shadow-lg">
                    <Award className="w-12 h-12 text-white" />
                  </div>
                  <motion.div
                    className="absolute -top-1 -right-1 w-7 h-7 bg-green-500 rounded-full flex items-center justify-center"
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ delay: 0.3, type: 'spring' }}
                  >
                    <CheckCircle className="w-4 h-4 text-white" />
                  </motion.div>
                </div>
              </div>

              <p className="text-sm uppercase tracking-widest text-black/40 mb-2">Congratulations!</p>
              <DialogTitle className="text-2xl font-bold mb-2">Course Complete</DialogTitle>
              <DialogDescription className="text-black/60 mb-6">
                You've successfully completed<br />
                <span className="font-semibold text-black">{completionModal.courseTitle}</span>
              </DialogDescription>

              {/* Certificate info */}
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-amber-100 rounded-xl flex items-center justify-center flex-shrink-0">
                    <Award className="w-5 h-5 text-amber-600" />
                  </div>
                  <div className="text-left">
                    <p className="text-sm font-semibold text-amber-800">Certificate Issued</p>
                    <p className="text-xs font-mono text-amber-600">#{completionModal.certNumber}</p>
                  </div>
                </div>
              </div>

              {completionModal.badgeIssued && (
                <div className="bg-green-50 border border-green-200 rounded-2xl p-4 mb-6">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-green-100 rounded-xl flex items-center justify-center flex-shrink-0">
                      <CheckCircle className="w-5 h-5 text-green-600" />
                    </div>
                    <div className="text-left">
                      <p className="text-sm font-semibold text-green-800">Achievement Badge Earned</p>
                      <p className="text-xs text-green-600">Course Completion Badge</p>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-3">
                <Button
                  className="w-full"
                  onClick={() => {
                    setCompletionModal(null);
                    navigate(`/courses/certificate/${completionModal.certNumber}`);
                  }}
                >
                  <Award className="w-4 h-4 mr-2" /> View Certificate
                </Button>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => {
                      if (navigator.share) {
                        navigator.share({
                          title: 'Course Certificate',
                          url: `${window.location.origin}/courses/certificate/${completionModal.certNumber}`,
                        });
                      } else {
                        navigator.clipboard.writeText(
                          `${window.location.origin}/courses/certificate/${completionModal.certNumber}`,
                        );
                      }
                    }}
                  >
                    <Share2 className="w-4 h-4 mr-1" /> Share
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => {
                      setCompletionModal(null);
                      navigate('/courses/my-learning');
                    }}
                  >
                    My Learning
                  </Button>
                </div>
              </div>
        </DialogContent>}
      </Dialog>
    </div>
  );
}
