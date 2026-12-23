import { useState, useEffect } from 'react';
import { Link, useParams, useNavigate } from 'react-router';
import { Clock, BookOpen, BarChart2, CheckCircle, PlayCircle, FileText, Code2, ChevronDown, ChevronUp, Award, Lock, CreditCard, Star, Tag, KeyRound } from 'lucide-react';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, CardElement, useStripe, useElements } from '@stripe/react-stripe-js';
import { Button } from '../../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog';
import { Input } from '../../components/ui/input';
import { GlassCard } from '../../components/glass-card';
import { StarRating, RatingDistribution } from '../../components/star-rating';
import { Textarea } from '../../components/ui/textarea';
import { LearnerCohortRegistration } from '../../components/course/CohortRegistration';
import { CourseLanguageSelect, flattenCourseSections, useCourseTranslation } from '../../components/course/CourseTranslations';
import { downloadFile } from '../../components/store-downloads';
import { useCourseStore, type Course } from '../../store/courseStore';
import { useAuthStore } from '../../store/authStore';
import { api } from '../../utils/api';
import { cn } from '../../components/ui/utils';

type RatingSummary = { avg_rating: number; rating_count: number; distribution: Record<number, number> };
type CourseRating = { id: string; user_id: string; author_name: string; rating: number; review: string | null; created_at: string };
type CouponValidation = { valid: boolean; discount_type: string; discount_value: number; final_price: number; message: string };

const STRIPE_KEY = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ?? '';
if (!STRIPE_KEY) console.warn('[Stripe] VITE_STRIPE_PUBLISHABLE_KEY is not set — card element will not render.');
const stripePromise = STRIPE_KEY ? loadStripe(STRIPE_KEY) : null;

function OfflineNotes({ courseId }: { courseId: string }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function download(media:boolean) {
      setPending(true);
      setError('');
      try { downloadFile(await api.getBlob(`/courses/${courseId}/offline-${media?'media':'notes'}`),
        `course-${courseId}-${media?'study-pack.zip':'notes.txt'}`); }
      catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to download lesson notes.'); }
      finally { setPending(false); }
  }
  return <div className="my-3 space-y-2">
    <Button className="w-full" variant="outline" disabled={pending} onClick={()=>void download(false)}>Download offline lesson notes</Button>
    <Button className="w-full" variant="outline" disabled={pending} onClick={()=>void download(true)}>Download study pack with media</Button>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}

const LESSON_ICONS = { video: PlayCircle, text: FileText, code: Code2, document: FileText };

function formatDuration(s: number) {
  if (!s) return null;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

interface PaymentIntentResponse {
  client_secret?: string;
  payment_intent_id?: string;
  amount: number;
  course_id: string;
  coupon_code?: string;
  discount_applied?: number;
  free_checkout?: boolean;
  enrollment?: any;
}

const CARD_ELEMENT_OPTIONS = {
  style: {
    base: { fontSize: '15px', color: '#1a1a1a', fontFamily: 'inherit', '::placeholder': { color: '#9ca3af' } },
    invalid: { color: '#ef4444' },
  },
};

function CoursePaymentModal({
  course,
  onSuccess,
  onClose,
}: {
  course: Course;
  onSuccess: (enrollment: any) => void;
  onClose: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [couponValidation, setCouponValidation] = useState<CouponValidation | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);

  const finalPrice = couponValidation?.valid ? couponValidation.final_price : Number(course.price);

  const handleValidateCoupon = async () => {
    if (!couponCode.trim()) return;
    setValidatingCoupon(true);
    setCouponValidation(null);
    try {
      const result = await api.post<CouponValidation>(`/courses/${course.id}/coupons/validate?code=${encodeURIComponent(couponCode.trim().toUpperCase())}`, {});
      setCouponValidation(result);
      if (!result.valid) setError(result.message || 'Invalid coupon code');
      else setError('');
    } catch {
      setError('Could not validate coupon');
    } finally {
      setValidatingCoupon(false);
    }
  };

  const handlePay = async () => {
    setLoading(true);
    setError('');
    try {
      const intentUrl = couponValidation?.valid
        ? `/courses/${course.id}/payment-intent?coupon_code=${encodeURIComponent(couponCode.trim().toUpperCase())}`
        : `/courses/${course.id}/payment-intent`;
      const intent = await api.post<PaymentIntentResponse>(intentUrl, {});

      if (intent.free_checkout && intent.enrollment) {
        onSuccess(intent.enrollment);
        return;
      }
      if (!stripe || !elements || !intent.client_secret || !intent.payment_intent_id) { setError('Payment not ready, please refresh.'); return; }
      const cardEl = elements.getElement(CardElement);
      if (!cardEl) { setError('Card form not found.'); return; }

      const { error: stripeError, paymentIntent } = await stripe.confirmCardPayment(
        intent.client_secret,
        { payment_method: { card: cardEl } },
      );
      if (stripeError) { setError(stripeError.message ?? 'Card payment failed.'); return; }
      if (paymentIntent?.status !== 'succeeded') { setError('Payment was not completed. Please try again.'); return; }

      const enrollment = await api.post<any>(`/courses/${course.id}/confirm-payment`, {
        payment_intent_id: intent.payment_intent_id,
      });
      onSuccess(enrollment);
    } catch (e: any) {
      setError(e.message || 'Payment failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open onOpenChange={open => { if (!open && !loading) onClose(); }}>
      <DialogContent className="block max-h-[90vh] overflow-y-auto sm:max-w-md">
          <div className="text-center mb-6">
            <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-3">
              <CreditCard className="w-6 h-6 text-primary" />
            </div>
            <DialogTitle className="text-2xl mb-1">Purchase Course</DialogTitle>
            <DialogDescription>{course.title}</DialogDescription>
          </div>

          <div className="flex justify-between items-center mb-4 py-3 border-y border-black/10">
            <span className="text-black/60">Course access</span>
            <div className="text-right">
              {couponValidation?.valid && (
                <p className="text-xs text-black/40 line-through">${Number(course.price).toFixed(2)}</p>
              )}
              <span className="text-xl font-semibold text-primary">${finalPrice.toFixed(2)}</span>
            </div>
          </div>

          {/* Coupon code */}
          <div className="mb-4">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Tag className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-black/30" />
                <Input
                  className="pl-8 text-sm h-9"
                  placeholder="Coupon code (optional)"
                  value={couponCode}
                  onChange={e => { setCouponCode(e.target.value.toUpperCase()); setCouponValidation(null); }}
                  onKeyDown={e => e.key === 'Enter' && handleValidateCoupon()}
                  disabled={loading}
                />
              </div>
              <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={handleValidateCoupon} disabled={!couponCode.trim() || validatingCoupon || loading}>
                {validatingCoupon ? '…' : 'Apply'}
              </Button>
            </div>
            {couponValidation?.valid && (
              <p className="text-xs text-green-600 mt-1 flex items-center gap-1">
                <CheckCircle className="w-3 h-3" /> {couponValidation.message}
              </p>
            )}
          </div>

          {finalPrice > 0 && <div className={cn(
            'rounded-lg border bg-white px-4 py-3 mb-4 transition-all',
            loading ? 'opacity-50 pointer-events-none border-black/10' : 'border-black/15 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20',
          )}>
            <CardElement options={CARD_ELEMENT_OPTIONS} />
          </div>}

          {finalPrice > 0 && <div className="flex items-center gap-1.5 text-xs text-black/40 mb-5">
            <Lock className="w-3 h-3" />
            <span>256-bit TLS · Powered by Stripe</span>
          </div>}

          {error && <p role="alert" className="text-sm text-destructive mb-4">{error}</p>}

          <Button className="w-full" size="lg" onClick={handlePay} disabled={loading || (finalPrice > 0 && !stripe)}>
            {loading ? (
              <span className="flex items-center gap-2">
                <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                Processing…
              </span>
            ) : (
              finalPrice === 0 ? 'Apply Coupon & Enroll' : `Pay $${finalPrice.toFixed(2)} & Enroll`
            )}
          </Button>
      </DialogContent>
    </Dialog>
  );
}

function CourseDetailInner() {
  const { courseId } = useParams<{ courseId: string }>();
  const languages = useCourseTranslation(courseId);
  const { translation } = languages;
  const navigate = useNavigate();
  const { isEnrolled, addEnrollment, getCourseProgress, getLessonProgress, hasCertificate, getEnrollment } = useCourseStore();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated());
  const [course, setCourse] = useState<Course | null>(null);
  const [loading, setLoading] = useState(true);
  const [enrolling, setEnrolling] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showAccessCodeInput, setShowAccessCodeInput] = useState(false);
  const [accessCode, setAccessCode] = useState('');
  const [accessCodeError, setAccessCodeError] = useState('');
  const [accessCodeVerified, setAccessCodeVerified] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());
  const [ratingSummary, setRatingSummary] = useState<RatingSummary | null>(null);
  const [ratings, setRatings] = useState<CourseRating[]>([]);
  const [myRating, setMyRating] = useState<{ rating: number; review: string | null } | null>(null);
  const [ratingInput, setRatingInput] = useState(0);
  const [reviewInput, setReviewInput] = useState('');
  const [ratingSubmitting, setRatingSubmitting] = useState(false);

  useEffect(() => {
    if (!courseId) return;
    api.get<Course>(`/courses/${courseId}`)
      .then((c) => {
        setCourse(c);
        if (c.sections?.length) setExpandedSections(new Set([c.sections[0].id]));
      })
      .catch(() => setCourse(null))
      .finally(() => setLoading(false));
    api.get<RatingSummary>(`/courses/${courseId}/ratings/summary`).then(setRatingSummary).catch(() => {});
    api.get<CourseRating[]>(`/courses/${courseId}/ratings`).then(setRatings).catch(() => {});
  }, [courseId]);

  useEffect(() => {
    if (!courseId || !isAuthenticated) return;
    api.get<{ rating: number; review: string | null } | null>(`/courses/${courseId}/ratings/me`)
      .then((r) => {
        if (r) { setMyRating(r); setRatingInput(r.rating); setReviewInput(r.review ?? ''); }
      })
      .catch(() => {});
  }, [courseId, isAuthenticated]);

  const handleSubmitRating = async () => {
    if (!courseId || ratingInput === 0) return;
    setRatingSubmitting(true);
    try {
      await api.post(`/courses/${courseId}/rate`, { rating: ratingInput, review: reviewInput || null });
      setMyRating({ rating: ratingInput, review: reviewInput || null });
      const [summary, list] = await Promise.all([
        api.get<RatingSummary>(`/courses/${courseId}/ratings/summary`),
        api.get<CourseRating[]>(`/courses/${courseId}/ratings`),
      ]);
      setRatingSummary(summary);
      setRatings(list);
    } catch {}
    finally { setRatingSubmitting(false); }
  };

  if (loading) return <div className="min-h-screen pt-24 flex items-center justify-center"><p className="text-black/40">Loading…</p></div>;
  if (!course) return <div className="min-h-screen pt-24 flex items-center justify-center"><p className="text-black/40">Course not found.</p></div>;

  const enrolled = isAuthenticated && isEnrolled(course.id);
  const withdrawn = isAuthenticated && getEnrollment(course.id)?.status === 'dropped';
  const progress = isAuthenticated ? getCourseProgress(course.id) : 0;
  const sections = flattenCourseSections(course.sections);
  const totalLessons = sections.reduce((total, section) => total + section.lessons.length, 0);

  const toggleSection = (id: string) =>
    setExpandedSections((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const handleVerifyAccessCode = async () => {
    if (!courseId || !accessCode.trim()) return;
    setVerifyingCode(true);
    setAccessCodeError('');
    try {
      await api.post(`/courses/${courseId}/access`, { access_code: accessCode.trim() });
      setAccessCodeVerified(true);
      setShowAccessCodeInput(false);
      // Proceed to enroll (free private) or payment (paid private)
      if (course?.is_free) {
        handleEnrollFree(accessCode.trim());
      } else {
        setShowPaymentModal(true);
      }
    } catch {
      setAccessCodeError('Invalid access code. Please try again.');
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleEnrollFree = async (code?: string) => {
    if (!isAuthenticated) { navigate('/login'); return; }
    setEnrolling(true);
    try {
      const url = code ? `/courses/${course!.id}/enroll?access_code=${encodeURIComponent(code)}` : `/courses/${course!.id}/enroll`;
      const enrollment = await api.post<any>(url, {});
      addEnrollment({ ...enrollment, course });
      navigate(`/courses/${course!.id}/learn`);
    } catch (err: any) {
      if (err.message?.includes('Already enrolled')) navigate(`/courses/${course!.id}/learn`);
    } finally {
      setEnrolling(false);
    }
  };

  const handleEnrollClick = () => {
    if (!isAuthenticated) { navigate('/login'); return; }
    if (course!.is_private && !accessCodeVerified) {
      setShowAccessCodeInput(true);
      return;
    }
    if (course!.is_free) {
      handleEnrollFree();
    } else {
      setShowPaymentModal(true);
    }
  };

  const handlePaymentSuccess = (enrollment: any) => {
    setShowPaymentModal(false);
    addEnrollment({ ...enrollment, course });
    navigate(`/courses/${course.id}/learn`);
  };

  return (
    <div className="min-h-screen pt-24 pb-20">
        {showPaymentModal && course && (
          <CoursePaymentModal
            course={course}
            onSuccess={handlePaymentSuccess}
            onClose={() => setShowPaymentModal(false)}
          />
        )}
        <Dialog open={showAccessCodeInput && !showPaymentModal} onOpenChange={setShowAccessCodeInput}>
          <DialogContent className="block sm:max-w-sm">
                <div className="text-center mb-6">
                  <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-3">
                    <KeyRound className="w-6 h-6 text-primary" />
                  </div>
                  <DialogTitle className="text-xl mb-1">Private Course</DialogTitle>
                  <DialogDescription>Enter your access code to enroll</DialogDescription>
                </div>
                <Input
                  aria-label="Access code"
                  placeholder="Access code"
                  value={accessCode}
                  onChange={e => { setAccessCode(e.target.value); setAccessCodeError(''); }}
                  onKeyDown={e => e.key === 'Enter' && handleVerifyAccessCode()}
                  className="mb-3"
                />
                {accessCodeError && <p role="alert" className="text-sm text-destructive mb-3">{accessCodeError}</p>}
                <Button className="w-full" onClick={handleVerifyAccessCode} disabled={!accessCode.trim() || verifyingCode}>
                  {verifyingCode ? 'Verifying…' : 'Continue'}
                </Button>
          </DialogContent>
        </Dialog>

      <div className="relative h-72 overflow-hidden">
        {course.thumbnail_url && (
          <img src={course.thumbnail_url} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent" />
        <div className="absolute bottom-0 left-0 right-0 px-4 sm:px-8 pb-8 max-w-6xl mx-auto">
          <span className="px-2 py-1 text-xs rounded bg-white/20 text-white capitalize mb-3 inline-block">{course.level}</span>
          <h1 className="text-4xl text-white mb-2" lang={translation?.language} dir="auto">{translation?.title ?? course.title}</h1>
          <p className="text-white/70" lang={translation?.short_description ? translation.language : undefined} dir="auto">
            {translation?.short_description || course.short_description}
          </p>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-4 sm:px-8 mt-8">
        <div className="flex flex-col lg:flex-row gap-8">
          <div className="flex-1">
            {languages.rows.length > 0 && <div className="mb-4"><CourseLanguageSelect {...languages} /></div>}
            <div className="flex flex-wrap gap-6 text-sm text-black/50 mb-6">
              {course.estimated_hours && <span className="flex items-center gap-1"><Clock className="w-4 h-4" />{course.estimated_hours} hours</span>}
              <span className="flex items-center gap-1"><BookOpen className="w-4 h-4" />{totalLessons} lessons</span>
              <span className="flex items-center gap-1"><BarChart2 className="w-4 h-4" /><span className="capitalize">{course.level}</span></span>
              {course.instructor_name && <span>By {course.instructor_name}</span>}
              {ratingSummary && ratingSummary.rating_count > 0 && (
                <span className="flex items-center gap-1.5">
                  <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                  <span className="font-medium text-black/70">{ratingSummary.avg_rating.toFixed(1)}</span>
                  <span>({ratingSummary.rating_count} rating{ratingSummary.rating_count !== 1 ? 's' : ''})</span>
                </span>
              )}
            </div>

            {enrolled && (
              <div className="mb-6">
                <div className="flex justify-between text-sm mb-1"><span>Your progress</span><span className="font-medium">{progress}%</span></div>
                <progress
                  value={progress}
                  max={100}
                  aria-label={`${progress}% complete`}
                  className="h-2 w-full rounded-full [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-black/10 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-primary"
                />
              </div>
            )}

            <p className="text-black/70 mb-8 leading-relaxed whitespace-pre-line" lang={translation?.language} dir="auto">
              {translation?.description ?? course.description}
            </p>

            {course.tags && (
              <div className="flex flex-wrap gap-2 mb-8">
                {course.tags.split(',').map((t) => (
                  <span key={t} className="px-3 py-1 text-sm bg-black/5 rounded-full">{t.trim()}</span>
                ))}
              </div>
            )}

            <div className="space-y-3">
              {sections.map((section, si) => {
                const isOpen = expandedSections.has(section.id);
                return (
                  <GlassCard key={section.id} className="overflow-hidden">
                    <button type="button" className="w-full flex items-center justify-between p-4 hover:bg-black/5 transition-colors"
                      aria-expanded={isOpen} aria-controls={'course-section-' + section.id}
                      onClick={() => toggleSection(section.id)}>
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-full border-2 border-primary text-primary text-sm flex items-center justify-center font-medium">
                          {si + 1}
                        </span>
                        <span className="font-medium text-left" dir="auto"
                          lang={translation?.section_titles[section.id] ? translation.language : undefined}>
                          {translation?.section_titles[section.id] ?? section.title}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-sm text-black/40">
                        <span>{section.lessons.length} lessons</span>
                        {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </div>
                    </button>

                      <div id={'course-section-' + section.id} hidden={!isOpen} className="border-t border-black/5">
                        {section.lessons.map((lesson, li) => {
                          const Icon = LESSON_ICONS[lesson.lesson_type as keyof typeof LESSON_ICONS] ?? FileText;
                          const lp = isAuthenticated ? getLessonProgress(course.id, lesson.id) : undefined;
                          const accessible = enrolled || lesson.is_preview;
                          const rowClass = cn('flex items-center gap-3 px-4 py-3 text-sm border-b border-black/5 last:border-0',
                            accessible ? 'hover:bg-black/5 focus-visible:outline focus-visible:outline-offset-[-2px]' : 'opacity-50');
                          const rowContent = <>
                            {lp?.is_completed ? <><CheckCircle aria-hidden="true" className="w-4 h-4 text-green-500 flex-shrink-0" />
                              <span className="sr-only">Completed</span></>
                              : accessible ? <Icon aria-hidden="true" className="w-4 h-4 text-black/40 flex-shrink-0" />
                                : <><Lock aria-hidden="true" className="w-4 h-4 text-black/30 flex-shrink-0" />
                                  <span className="sr-only">Locked</span></>}
                            <span className="flex-1">{si + 1}.{li + 1} {lesson.title}</span>
                            <span className="flex items-center gap-2 text-black/60">
                              {lesson.is_preview && <span className="text-xs text-primary">Preview</span>}
                              {lesson.duration_seconds ? <span>{formatDuration(lesson.duration_seconds)}</span> : null}
                              <span className="capitalize text-xs">{lesson.lesson_type}</span>
                            </span>
                          </>;
                          return (
                            accessible
                              ? <Link key={lesson.id} className={rowClass} to={`/courses/${course.id}/learn/${lesson.id}`}>{rowContent}</Link>
                              : <div key={lesson.id} className={rowClass}>{rowContent}</div>
                          );
                        })}
                      </div>
                  </GlassCard>
                );
              })}
            </div>

            {/* ── Ratings & Reviews ── */}
            {(ratingSummary || enrolled) && (
              <div className="mt-10">
                <h2 className="text-2xl mb-6">Ratings & Reviews</h2>
                {ratingSummary && ratingSummary.rating_count > 0 && (
                  <GlassCard className="p-6 mb-6">
                    <div className="flex flex-col sm:flex-row gap-8 items-start">
                      <div className="text-center flex-shrink-0">
                        <p className="text-6xl font-bold text-primary">{ratingSummary.avg_rating.toFixed(1)}</p>
                        <StarRating value={Math.round(ratingSummary.avg_rating)} readOnly size="md" />
                        <p className="text-sm text-black/50 mt-1">{ratingSummary.rating_count} rating{ratingSummary.rating_count !== 1 ? 's' : ''}</p>
                      </div>
                      <RatingDistribution distribution={ratingSummary.distribution} total={ratingSummary.rating_count} />
                    </div>
                  </GlassCard>
                )}

                {enrolled && (
                  <GlassCard className="p-6 mb-6">
                    <h3 className="text-lg mb-3">{myRating ? 'Update your rating' : 'Rate this course'}</h3>
                    <StarRating value={ratingInput} onChange={setRatingInput} size="lg" />
                    <Textarea
                      className="mt-3"
                      placeholder="Share your experience (optional)…"
                      value={reviewInput}
                      onChange={(e) => setReviewInput(e.target.value)}
                      rows={3}
                    />
                    <Button
                      className="mt-3"
                      disabled={ratingInput === 0 || ratingSubmitting}
                      onClick={handleSubmitRating}
                    >
                      {ratingSubmitting ? 'Submitting…' : myRating ? 'Update Rating' : 'Submit Rating'}
                    </Button>
                  </GlassCard>
                )}

                {ratings.length > 0 && (
                  <div className="space-y-4">
                    {ratings.map((r) => (
                      <GlassCard key={r.id} className="p-5">
                        <div className="flex items-center justify-between mb-2">
                          <div>
                            <p className="font-medium text-sm">{r.author_name}</p>
                            <p className="text-xs text-black/40">{new Date(r.created_at).toLocaleDateString()}</p>
                          </div>
                          <StarRating value={r.rating} readOnly size="sm" />
                        </div>
                        {r.review && <p className="text-black/70 text-sm leading-relaxed">{r.review}</p>}
                      </GlassCard>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ── Sidebar ── */}
          <div className="lg:w-80 flex-shrink-0">
            <GlassCard className="p-6 sticky top-24">
              <div className="text-3xl font-bold mb-1">
                {course.is_free ? 'Free' : `$${Number(course.price).toFixed(2)}`}
              </div>
              {course.is_private && !enrolled && !withdrawn && (
                <div className="flex items-center gap-1.5 text-xs text-black/50 mb-3">
                  <KeyRound className="w-3.5 h-3.5" /> Access code required
                </div>
              )}
              {isAuthenticated && hasCertificate(course.id) && (
                <div className="flex items-center gap-2 text-sm text-amber-600 mb-4">
                  <Award className="w-4 h-4" /> Certificate earned
                </div>
              )}

              {withdrawn ? (
                <p className="mb-3 text-sm">Your enrollment was withdrawn. Contact the course team for help.</p>
              ) : enrolled ? (
                <Button className="w-full mb-3" onClick={() => {
                  const enrollment = getEnrollment(course.id);
                  const resumeId = enrollment?.last_accessed_lesson_id;
                  navigate(resumeId ? `/courses/${course.id}/learn/${resumeId}` : `/courses/${course.id}/learn`);
                }}>
                  Continue Learning
                </Button>
              ) : (
                <Button className="w-full mb-3" onClick={handleEnrollClick} disabled={enrolling}>
                  {enrolling
                    ? 'Processing…'
                    : course.is_free
                      ? 'Enroll for Free'
                      : `Purchase — $${Number(course.price).toFixed(2)}`
                  }
                </Button>
              )}

              {!course.is_free && !enrolled && !withdrawn && (
                <p className="text-xs text-black/40 text-center mb-3 flex items-center justify-center gap-1">
                  <Lock className="w-3 h-3" /> Secure payment via Stripe
                </p>
              )}
              {isAuthenticated && enrolled && <LearnerCohortRegistration key={course.id} courseId={course.id} />}
              {isAuthenticated && enrolled && course.offline_notes_enabled && <OfflineNotes key={course.id} courseId={course.id} />}

              <Button variant="outline" className="w-full" onClick={() => navigate('/courses')}>
                Browse Catalog
              </Button>
              <div className="mt-6 space-y-2 text-sm text-black/50">
                {course.estimated_hours && <div className="flex items-center gap-2"><Clock className="w-4 h-4" />{course.estimated_hours}h of content</div>}
                <div className="flex items-center gap-2"><BookOpen className="w-4 h-4" />{totalLessons} lessons</div>
                <div className="flex items-center gap-2"><Award className="w-4 h-4" />Certificate on completion</div>
              </div>
            </GlassCard>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CourseDetail() {
  return (
    <Elements stripe={stripePromise}>
      <CourseDetailInner />
    </Elements>
  );
}
