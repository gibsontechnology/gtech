# Store and learning operations

## Ecommerce

- Customers can opt in to cart reminders from Shopping Cart. The scheduler queues email for verified accounts with carts idle at least 24 hours. The worker checks the current cart and preference before sending. Delivery requires working SMTP and the durable job worker.
- Order History offers payment resumption, unpaid cancellation before a provider request, SKU-aware reorder and downloadable HTML documents. The documents use original amounts and can be printed to PDF. Refunded receipts show the original total and current payment status.
- Store staff attach files to products. Checkout records which file versions were offered alongside the order. Customers get access once payment is completed. Retiring files affects future purchases. A fully refunded order loses access.
- Ecommerce staff can compare inventory balances with the ledger, record verified counts with reasons and view recent movements. Admin Orders provides search, payment filters, and summaries by currency. Net revenue is based on orders created during the selected period with successful refunds deducted.
- Administrators can verify unsettled payments with the stored provider reference. The action reads provider state and validates charge amount and currency. Stock is released only for terminal unpaid provider states. Provider requests with an unknown outcome remain visible for review.
- The scheduler checks provider connectivity hourly. Admin Orders shows the last result, check time and latency, along with repeat-customer counts and average historical net value by currency. Connectivity checks do not create payments.
- The order review panel shows checkout activity, failed-payment orders and repeated provider references for staff assessment.
- Store categories have shareable landing pages. Staff can set a minimum number of cart units on promotions and require a specific combination of products with minimum quantities. Checkout applies the existing single-promotion policy.

Payment behavior follows the [Stripe Payment Intents guide](https://docs.stripe.com/payments/payment-intents), [PayPal Orders API](https://developer.paypal.com/api/orders/v2), and [PayPal idempotency documentation](https://developer.paypal.com/api/rest/reference/idempotency/).

## LMS

- In the course builder, configure how many questions a quiz draws, change per-question point values, allow partial credit on multi-select items, or give an active learner more time. Saved sessions retain their selected questions and deadlines. Item analysis starts with newly recorded attempts.
- One-point, all-or-nothing choice questions can be exported as individual QTI 3 XML items by course staff. [QTI 3 implementation guide](https://www.imsglobal.org/spec/qti/v3p0/impl)
- Assignment Review compares a written response with up to 200 recent responses by other learners to the same assessment. A shared-text score requires instructor review.
- A lesson submission captures its current title, type, video, text and blocks. A course manager can preview, publish, reject or republish archived versions. The first submission establishes the published baseline. Subsequent author edits stay in the draft. Assessment and caption data are managed separately.
- Staff can enter WebVTT captions and transcripts per language. Learners can select caption tracks on direct videos and download plain-text transcripts.
- Staff can enable downloadable plain-text study notes. The export includes accessible lesson text, code, image descriptions and transcripts. The export leaves out assessments and excludes lessons whose release dates have not arrived.
- The tutor uses indexed PDFs assigned to the course and returns numbered citations with page references. Enrolled learners access it while the course is published and the tutor is enabled. Staff can disable it in Course Settings.
- Course staff can revoke certificates in Course Settings. Public verification shows revocation without publishing the learner's email or the staff reason.
- Course staff set cohort registration dates and a seat limit in Cohorts. Enrolled learners register from the course page. When staff free a seat during the registration window, the earliest eligible waitlisted learner is admitted.
