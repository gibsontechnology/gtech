# NeuroGibs Lab platform implementation progress

Last verified: 2026-12-16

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
- [x] Add scheduled cohort registration with capacity and FIFO waitlists for enrolled learners.
- [x] Add course bundles and subscriptions.

## Phase 5 — Operational reliability

- [x] Add ordered SQL migrations with an advisory lock and migration history.
- [x] Add database readiness checks that verify the current migration level.
- [x] Add a durable PostgreSQL job queue with retries and stale-job recovery.
- [x] Move paid-order processing, order email, and course-completion email to durable jobs.
- [ ] Consolidate the legacy base schema into a reproducible fresh-database SQL bootstrap.
- [ ] Move all remaining fire-and-forget notifications to durable jobs.
- [x] Add Stripe and PayPal refund operations, Mobile Money refund recording, and return intake and receipt.
- [x] Add a stock audit ledger with opening balances and staff reconciliation against counted stock.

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
covers checkout reservations and releases for products and variants,
including unpaid admin cancellations. Receipt of sellable returns adds
stock to the original SKU and records a restock movement. The stock audit
ledger now records manual and automated changes for base products and variants.

The remaining product phases include:

- [x] Per-quiz question banks, randomized pools, weighted partial credit, learner timing accommodations and item analysis.
- [x] Instructor-only similarity checks for written responses to the same assignment.
- [x] Compare PDF and text submission attachments against course staff's reference text and other submissions with extracted text.
- [ ] OCR for scanned submissions and licensed external similarity-index integration.
- [x] Ordered learning paths with instructor publishing, learner membership, and completion-based step unlocks.
- [x] Course competencies mapped to assessments, with learner evidence in the gradebook.
- [x] Lesson and learning-path recommendations based on course progress and competency evidence.
- [x] Cohort membership, private announcements, and an in-app calendar for live sessions and office hours.
- [x] Gradebook follow-up indicators for failed evidence and inactivity.
- [x] Nested lesson replies, participant mentions, moderator actions, and a private in-app inbox.
- [x] Course-wide enrollment, completion, recorded inactivity and average progress reporting.
- [x] Current outcomes by cohort and enrollment month, course-wide competency mastery, and recorded dropout rates.
- [x] Historical cohort snapshots and enrollment withdrawal tracking that retains records.
- [x] Lesson content versions, reviewer decisions and republishing archived content.
- [x] Multilingual transcripts, transcript downloads and caption tracks for direct videos.
- [x] Optional offline text and transcript export for learners with access to the released lessons.
- [x] Translated lesson titles and notes, plus downloadable study packages with staff-selected media.
- [x] Instructor-authored course titles, descriptions and section headings, with a remembered learner language and preferred lesson translations.
- [x] Keyboard-accessible course catalog and outline, focus on the selected lesson, navigation through subsections, and accessible purchase, access-code and completion dialogs.
- [ ] Localization of assessment content and site-wide controls, plus end-to-end accessibility review.
- [x] Staff certificate revocation and revocation status on public verification.
- [x] QR verification and downloadable certificate PDFs, with CMS signing when configured.
- [x] Signed portable badge downloads and published revocation status lists when signing is configured.
- [x] Course-PDF tutoring with numbered citations and instructor controls.
- [x] QTI 3 item export and ZIP import/export for choice items with exact matching, point weights, and equivalent partial-credit mappings.
- [x] Basic LTI 1.3 launches, xAPI export, and hosted cmi5 activities.
- [x] Free and one-time course bundles, and paid monthly access through Stripe Checkout.
- [x] cmi5 course-structure import (cmi5.xml or ZIP) for externally hosted activities, reviewed in the builder before saving.
- [ ] Broader QTI interaction coverage, LTI services, cmi5 packages with uploaded activity files, and external conformance testing.
- [x] Ecommerce variants with individual SKUs, stock reservations and releases, and city and country shipping rates.
- [x] Fulfillment event timeline with shopper tracking, staff updates, and historical placement, shipment, and delivery dates.
- [x] Partial and full refunds, per-line returns, and inspected inventory restocking.
- [x] Store search by product name, description and SKU, with suggestions, category facets, price, availability, sorting and pagination.
- [x] Store coupon codes and automatic fixed or percentage discounts, with scheduling, usage limits and server-side pricing.
- [x] Account wishlists and named saved carts with SKU-aware restore against current stock and prices.
- [x] Recently viewed products for guests and accounts, with a clear-history action and related products by category and brand.
- [x] Opt-in cart reminders, order cart restore, payment resumption, and private digital entitlements tied to purchased files.
- [x] Printable order invoices and receipts, and shopper cancellation before provider initiation.
- [x] Order search and pagination, checkout and payment metrics, and provider-side payment verification for staff.
- [x] Category landing pages, minimum-quantity pricing, and multi-product bundle promotions.
- [x] Hourly provider connectivity checks and historical customer value by currency.
- [x] Staff visibility into recent checkout failures and duplicate provider references.
- [x] Store gift cards with tracked checkout balances and refunds to the original card.
- [x] Account-bound referral rewards approved by store staff.
- [x] Configurable checkout caps, payment review holds and provider currency eligibility.
- [x] Course purchases confirm payment, coupon redemption and enrollment in one transaction, and grant access only when the Stripe amount, currency, course and learner match.
- [ ] Live USD/LRD payment settlement and recurring-billing verification.

- Server: 28 test files, 156 tests passing.
- React: 19 test files, 65 tests passing.
- Embedded PostgreSQL replayed migration 0081 twice and verified published visibility, staff draft reads, foreign-section validation, translation updates and deletion, and persisted QTI grading settings.
- Embedded PostgreSQL replayed migrations 0068 through 0080 twice through the application migration parser. Checks covered gift card refunds and replay, protected downloads, reference similarity, bundle enrollment, expiring access, translated lesson content, offline media, LTI signature and replay, cmi5 statements, xAPI export, and badge access.
- Embedded PostgreSQL checks replayed migrations 0054–0067 and exercised quiz pools,
  accommodations, similarity, certificate revocation, caption access, lesson review,
  cohort waitlists, protected downloads, stock reconciliation, store metrics, reminder deduplication,
  provider health, staff payment indicators, offline notes and bundle eligibility.
- Embedded PostgreSQL checks verify migration 0053 replay, recommendation ordering, active variants and prices, history limits, expiration, account isolation, and clearing.
- Embedded PostgreSQL checks: migration 0052 replay, account ownership, duplicate save and restore requests, current prices, and unavailable or deleted products.
- Embedded PostgreSQL checks: migration 0051 replay, promotion eligibility and ranking, stale quote rejection, usage limits and cancellation release, discounted refund limits, and zero-total orders.
- Embedded PostgreSQL checks: migration 0050 replay, product and variant SKU matches, text relevance, literal wildcard prefixes, category facets, price and stock filters, and pagination.
- Embedded PostgreSQL checks: migration 0049 replay, order ownership, return quantity limits, one SKU restock per receipt, refund balance and retry cutoff, verified reconciliation, and Mobile Money refund recording. Stripe and PayPal responses were simulated.
- Embedded PostgreSQL checks: migration 0048 replay, recorded dates for legacy orders, owner isolation, full fulfillment history, visibility of shipment tracking, and idempotent payment and shipment events.
- Embedded PostgreSQL checks: migration 0047 replay, legacy checkout, destination precedence, stale shipping quotes, independent two-SKU reservations and releases, and immutable order charges.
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
- React production build: passing. The initial JavaScript bundle is 236 kB gzip.
- Staging and production deployment are pending for this batch.
