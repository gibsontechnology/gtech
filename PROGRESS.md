# G-Tech platform implementation progress

Last verified: 2026-12-15

## Phase 1 — API contract and access security

- [x] Align React ecommerce requests with the Express `/api/v1/ecommerce` routes.
- [x] Require authentication and active enrollment for course AI and private course documents.
- [x] Remove quiz answers and explanations from learner lesson payloads.
- [x] Scope course-management endpoints to administrators or assigned instructors.
- [x] Sanitize rich HTML before rendering it and disallow inline scripts through CSP.

Acceptance: server contract/security tests pass; React production build passes.

## Phase 2 — Ecommerce transaction integrity

- [x] Reserve stock atomically at checkout with row locking.
- [x] Reject inactive, unavailable, or insufficient-stock products.
- [x] Restore reserved inventory when orders fail or expire.
- [x] Make Stripe, PayPal, and Mobile Money payment completion idempotent.
- [x] Persist immutable shipping details on the order.
- [x] Add guarded fulfillment transitions, tracking, shipment, and delivery timestamps.
- [x] Add an admin orders and fulfillment workspace.

Acceptance: domain tests, React tests, and production startup test pass.

## Phase 3 — Course assessment integrity

- [x] Support single-answer and multi-select quizzes consistently.
- [x] Persist assignment/project submissions and instructor grading.
- [x] Gate lesson completion on mandatory quiz and assignment results.
- [x] Keep video watch progress monotonic and require a completion threshold.
- [x] Issue verifiable certificates and completion badges idempotently.
- [x] Enforce configurable quiz attempt limits on the server.
- [x] Enforce quiz-wide and per-question timers on the server.
- [x] Add submission attachments, rubric grading, and revision history.
- [x] Add a consolidated instructor gradebook with category weights and mastery thresholds.

## Phase 4 — Course access and merchandising

- [x] Enforce private course access grants and prerequisites.
- [x] Enforce enrollment-relative lesson drip schedules.
- [x] Add course discussions with instructor indicators and moderation.
- [x] Add instructor assignment management.
- [x] Add course coupon CRUD, validation, concurrent usage limits, and redemption claims.
- [x] Support zero-cost coupon checkout without creating an external payment intent.
- [ ] Add bundles, subscriptions, cohort scheduling, and waitlists.

## Phase 5 — Operational reliability

- [x] Add ordered SQL migrations with an advisory lock and migration history.
- [x] Add database readiness checks that verify the current migration level.
- [x] Add a durable PostgreSQL job queue with retries and stale-job recovery.
- [x] Move paid-order processing, order email, and course-completion email to durable jobs.
- [ ] Consolidate the legacy base schema into a reproducible fresh-database SQL bootstrap.
- [ ] Move all remaining fire-and-forget notifications to durable jobs.
- [ ] Add provider refund operations, returns/RMA, and inventory reconciliation.

## Phase 6 — Security, performance, and production confidence

- [x] Remove inline script permission from Content Security Policy.
- [x] Sanitize blog, course, and mathematical rich content.
- [ ] Move refresh credentials from local storage to rotated HttpOnly secure cookies.
- [ ] Replace process-local rate limiting with a shared atomic store.
- [x] Route-split the React application and reduce the initial bundle below 500 kB gzip (238 kB verified).
- [ ] Add PostgreSQL-backed integration tests for migrations, checkout, coupons, and grading.
- [ ] Add browser end-to-end tests for purchase, course completion, and fulfillment.
- [ ] Add structured logs, error tracking, metrics, and alerting.

## Current verification

### Advanced LMS and ecommerce scope

Quiz attempt limits count previously submitted attempts. Existing quizzes retain
unlimited attempts until an instructor configures a limit. Skipped answers now
score as unanswered. Timed quizzes keep their deadlines and submitted
answers across refreshes. Each question locks when submitted or skipped.
See [Timed quizzes](docs/timed-quizzes.md) for the learner flow and API.

Order reservations and releases now write stock movements in the same
transaction as the stock update. The ledger starts with new activity. It
covers checkout reservations and releases, including unpaid admin
cancellations. Variant stock, manual adjustments, return restocking,
reconciliation, and a ledger viewer remain open.

The remaining product phases include:

- [ ] LMS assessment banks, randomized pools, partial credit, accommodations and item analysis.
- [ ] Assignment plagiarism checks.
- [x] Ordered learning paths with instructor publishing, learner membership, and completion-based step unlocks.
- [x] Course competencies mapped to assessments, with learner evidence in the gradebook.
- [x] Lesson and learning-path recommendations based on course progress and competency evidence.
- [x] Cohort membership, private announcements, and an in-app calendar for live sessions and office hours.
- [x] Gradebook follow-up indicators for failed evidence and inactivity.
- [x] Nested lesson replies, participant mentions, moderator actions, and a private in-app inbox.
- [x] Course-wide enrollment, completion, recorded inactivity and average progress reporting.
- [x] Current outcomes by cohort and enrollment month, course-wide competency mastery, and recorded dropout rates.
- [x] Historical cohort snapshots and enrollment withdrawal tracking that retains records.
- [ ] Content review and publishing versions, captions, transcripts, localization, offline delivery and accessibility review.
- [ ] Signed certificate PDFs, QR verification, revocation and portable credentials.
- [ ] Grounded tutoring citations and instructor controls, plus QTI, LTI, xAPI/cmi5 and Open Badges.
- [ ] Ecommerce variants, shipping rates and zones, fulfillment timeline, refunds, returns and restocking.
- [ ] Store promotions, full-text search, facets, wishlists, saved carts, recently viewed products and recommendations.
- [ ] Cart and payment recovery, digital entitlements, protected downloads and verified USD/LRD payment coverage.
- [ ] Invoices, receipts, customer self-service, ecommerce analytics, fraud controls, payment reconciliation and provider health.
- [ ] Full admin order management beyond the existing fulfillment view.

- Server: 16 test files, 85 tests passing.
- React: 12 test files, 50 tests passing.
- Embedded PostgreSQL checks: migration 0046 replay, withdrawal retains grades and progress, withdrawn learners cannot write lesson progress, completion issues a single credential notification, and monthly snapshots remain stable after cohort changes.
- Embedded PostgreSQL reporting checks covered empty and overlapping cohorts, enrollment months, course isolation, recorded dropout, activity, and competency evidence.
- Embedded PostgreSQL checks: migration 0045, nested discussions, notification deduplication and ownership, revoked enrollment, and course engagement totals.
- Embedded PostgreSQL checks: migration 0044, recommendation filtering, gradebook follow-up, cohort membership and calendar privacy.
- Embedded PostgreSQL competency smoke test: migration 0043, course-scoped evidence and revision checks.
- Public team profiles now use team records only. Legacy profile and résumé routes redirect to the roster. Existing portfolio projects remain linked from Projects.
- Embedded PostgreSQL learning paths smoke test: migration 0042, draft visibility, publishing, membership, progress, step locks, and stale revisions.
- Embedded PostgreSQL gradebook smoke test: migration 0041, course scoping, best quiz scores, grade status, weighted mastery and conflicting settings writes.
- Embedded PostgreSQL assignment smoke test: migration 0040 backfills existing submissions and verifies revision history, rubric snapshots, grading and private file access.
- Embedded PostgreSQL smoke test: migrations 0037–0039 replay successfully against synthetic base tables. The timed quiz service passes start, resume, timeout, duplicate submission, retry, and attempt-limit checks.
- React production build: passing. The initial JavaScript bundle is 234 kB gzip.
- Staging and production deployment are pending for this batch.
