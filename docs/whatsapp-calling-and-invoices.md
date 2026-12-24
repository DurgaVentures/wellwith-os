# WhatsApp calling and invoice delivery

Audit of main 3ef95f5. This branch adds a CRM queue and a local-only invoice rehearsal. No Firebase export, deployment, rule, credential, payment, price or stock change. No new subscription.

## Calling desk

1. AppShell checks module access on navigation. CRM & Leads loads an active profile and scopes telecaller reads to leads assigned to that UID. My Workbench already has dial links, manual WhatsApp event logging, call outcomes through recordCrmLeadCall, follow-up dates and Save & next. PostSaleTasks handles invoice-linked care separately. Management and marketing keep their existing workspaces.
2. functions/src/whatsapp/crmLeadWorkflow.ts already handles incoming lead creation and matching, optional active telecaller assignment, duplicate checks and sequence allocation. WhatsAppWorkflows shows run status. A matched existing lead may retain a different source. Do not duplicate or reclassify it.
3. CRM → My Workbench → WhatsApp callbacks selects open WhatsApp-source leads assigned to the current caller with a due or overdue follow-up or a new lead without a date. It uses CRM's local calendar and existing ordering. Search is isolated from the ordinary list. Save & next uses the visible queue. Existing lead invoice references appear when available. Reload CRM for assignment or date changes. This is not a live subscription.
4. Find chat passes a validated Indian primary mobile to the authorized Inbox in memory for one mount and up to 15 seconds. It filters on exact international waId, never a preview or name. No URL parameter, browser storage, automatic open, mark-read or message. Staff choose the right conversation. The Inbox only loads 75 recent records. An archived thread needs the Archived control. No match does not establish that no older conversation exists.
5. The existing Inbox loads customer context and approved templates after staff interaction. inbox.ts finds one normalized customer and reads limited store orders and completed sales for context. This lookup alone cannot verify identity for invoice delivery. Its template sender rechecks approval and rejects media headers and unresolved variables. media.ts handles documents separately. webhook.ts records provider status events. None of these is an authorized automatic invoice pathway.

## Invoice boundary

- PosHome.svelte contains browser transactions and calls to walkInCheckout and storeCashCheckout. The server checkout supports store, online, b2b and exhibition. customerStore/acceptOnlineOrder.ts creates a completed sale on acceptance. A payment event, order, stock movement or printed copy alone is insufficient. Use the saved sales document ID as the original job key, never the display number alone.
- sales/GstInvoice.svelte prints A4 in the browser, uses company settings, stored GST fields and legacy fallbacks. Before release, extract a shared deterministic rendering model with the existing number, issue date, seller identity, customer data, line amounts, discounts, tax splits, rounding, tenders and balance. Freeze the issued seller snapshot, verify totals against the sale and compare PDFs with existing A4 examples across channels. Hold missing or inconsistent snapshots for review. Do not allocate numbers or recalculate commercial terms.
- No canonical invoice-specific verified WhatsApp grant was found. Exhibition capture consent, an inbound message, a paid order, CRM notes and a marketing opt-in are insufficient. Design a server-owned, revocable consent record with purpose, verified customer and destination, source evidence, actor, timestamps and expiry. Require explicit review of recording and access controls first.

## What runs today

invoiceDelivery.ts has no trigger or sender and requires loopback Firestore port 18492 and project demo-wa-invoice. The synthetic contract uses whatsappInvoicePermissions/{customerId}. A transaction checks sale status, sequence, amount, channel, active linked customer, canonical mobile and common legacy aliases, plus unexpired permission recorded by invoice issue. It creates only whatsappInvoicePreviews/{saleId} in held state with the original reference and document versions. No PDF, phone number or credentials in that preview. Concurrent replay returns duplicate. Changed versions return review. A revoked grant blocks reevaluation. Held entries cannot be promoted. The standalone status projection tests out-of-order events without changing the webhook.

This is a rehearsal, not a production eligibility guarantee. It does not verify external evidence, authenticate sale provenance, scan arbitrary legacy phone formats, guarantee a unique sequence across malformed records or validate complete tax math. The test uses synthetic documents rather than live checkout. Require server-confirmed commits, canonical identity ownership and reconciliation of legacy aliases before enabling.

## Separate release decisions

1. With explicit approval, add a server-only outbox for new verified finalizations after a rollout watermark. No historical backfill. Reserve one original per sale transactionally and append attempts. Bind recipient, permission and immutable invoice version. On correction, cancellation or revoked permission, hold outstanding work. Repeat all checks immediately before transport.
2. Use restricted, expiring PDF storage and the existing Cloud API account. Require an approved utility document template, reviewed language and parameter mapping, and verified status webhook correlation. Do not reuse the plain text sender or publish permanent download URLs. Verify account charges and permissions before activation.
3. Claim work with a transaction, lease and fencing token. Retry only confirmed pre-send failures with bounded backoff. After an ambiguous timeout or crash following submission, quarantine for reconciliation. Never automatically resend on lease expiry after submission. Correlate provider message ID, sender and recipient, deduplicate events and keep delivered/read from regressing. Distinguish API acceptance from delivery.
4. Staff resend requires reviewed role, reason, fresh permission, explicit preview and a separate single-use request. Correct recipients through verified customer records, never a free-text override. Preserve previous attempts and link the approved replacement version. Revoke access to obsolete artifacts. Provide a kill switch and a pending/uncertain queue before any outbound enablement.

## Next projects

- Extend workflow draft simulations for welcome and button journeys with inbound event deduplication, consent, expiry, opt-out and team handoff. Do not activate new steps automatically.
- Resolve catalogue and cart through existing store pricing, then use existing checkout and Razorpay verification. Check order, amount, currency and provider event idempotency server-side. Only the accepted order can create the invoice.
- Derive dispatch and tracking from syncDispatchStatus and existing fulfilment records. Route exceptions to customer support tickets with ownership and timeline.
- Separate retention permission from invoice permission. Apply suppression and frequency limits. Report assigned calls, outcomes, overdue callbacks, conversions, eligible invoices, holds, failures, delivery and opt-outs without exposing message contents.

## Reproduction

With fresh Firestore emulator project demo-wa-invoice on 127.0.0.1:18492, run in functions after installing dependencies

    npm run build
    FIRESTORE_EMULATOR_HOST=127.0.0.1:18492 node --test test/whatsappInvoiceDelivery.emulator.mjs

For UI acceptance mount AppShell with mocked Firebase and no external network. Use a telecaller, an overdue, a due and an unscheduled new WhatsApp lead plus closed, future, unassigned and other-source controls. Confirm the three callbacks and overdue priority at 390 and 1440 pixels. Search by lead number, inspect the dial target without invoking it, and select Find chat. A different conversation mentioning the same number must be excluded. Clear search to restore the inbox. Confirm only list, listStaff and pushStatus reads.

## Identity review in Workflows

An active automation can block a particular event. The recent activity counters cover up to 20 events, not distinct senders. An identity review is neither a successful lead match nor proof that two people are duplicates. It is separate from numbering, configuration and unsupported-mobile errors.

Only active owners and super administrators can request Review details on a blocked run, matching existing workflow access. The browser supplies only the existing run ID. The read-only action checks the run digest, stored conversation and inbound message, then uses the same matching queries as ingestion. No owner-supplied mobile lookup is supported. Responses include a short conversation fingerprint for correlation and up to three current LD references, never a full number, name, message, customer ID or provider ID. Candidate numbers can be absent for legacy records.

Future review runs retain a reason code. Older events have no precise recorded cause. The on-demand check describes current records only and may differ after later edits. It makes no repair, replay, merge, creation or messaging attempt.

- Invalid sender link, missing linked lead or different linked mobile — escalate the conversation fingerprint and event time to an authorized administrator. Do not delete the link or assume phone ownership.
- Multiple lead matches — search candidate references in CRM & Leads, then use Reports & Quality → Possible duplicate enquiries. A recorded duplicate decision is not a merge.
- Multiple customers, multiple customer-linked leads or mismatched linked mobile — check Customers and CRM ownership through existing authorized screens. Require independent verification before any separately authorized correction.

Before rollout, review the captureWhatsAppCrmLead trigger and manageWhatsAppCrmLeadWorkflow callable together. An older callable will not expose the new control. A newer callable cannot reconstruct a historical cause the old trigger never recorded. No production workflow was enabled, disabled or tested.

For synthetic HTTP verification use project demo-wa-review with Auth on 127.0.0.1:19494, Firestore on 127.0.0.1:18494 and the callable on 127.0.0.1:15494. From functions after building, run

    GCLOUD_PROJECT=demo-wa-review FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:19494 FIRESTORE_EMULATOR_HOST=127.0.0.1:18494 node --test test/whatsappIdentity.transport.mjs

If the Functions emulator cannot create its worker socket, stop it and set WA_LOCAL_HTTP=1 to mount the same callable HTTP wrapper on loopback with the Auth and Firestore emulators.

## Offline A4 rendering model

functions/src/whatsapp/invoicePrintModel.ts projects a saved sale and an explicitly supplied issued seller snapshot into plain text and numbers. It is isolated from the browser printer and from every trigger, queue and sender. No seller snapshot capture or automatic PDF generation is enabled. The caller must verify and freeze the seller identity for the issued version before production use. Never substitute current company settings for a historical snapshot. The display model may include private billing fields and must never be logged or used to pick a recipient.

The reference is the A4 invoice-paper element in GstInvoice.svelte, with no manual print overrides. It includes the original reference, issue date, distinct sale date, supplier and bill-to fields, place of supply, ordered lines, saved tax components, channel, payment mode, footer and signature. The model reconciles recorded inclusive GST amounts in paise. It does not reconstruct legacy GST, recalculate product prices, validate legal classification or render markup. A future renderer must escape all fields. The existing browser view remains unchanged.

From functions run npm run build and node --test test/whatsappInvoicePrint.test.mjs. The fixture module provides four synthetic channels. The browser comparison mounted the actual GstInvoice component with mocked profile, sales and invoice settings. For each channel it compared the invoice reference and dates, displayed parties, all eight line cells, ordered tax labels and formatted amounts, footer and disclaimer. The comparison covers displayed content, not PDF pagination, fonts or printer output.
