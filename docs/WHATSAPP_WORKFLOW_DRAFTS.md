# WhatsApp workflows — phase 1

The new callable supports only listing, saving disabled workflow definitions and simulating synthetic events. No activation, webhook integration, provider calls, payment link generation, CRM updates, actual tag/assignment or messages are implemented. Existing WhatsApp inbox/template flows are unchanged.

Workflow options: incoming message, exact keyword, exact button reply plus source template, accepted/dispatched order, verified payment and follow-up due; preview text, template reference, tag and team handoff. These are simulation event types, not live subscriptions. At most one message and five steps. Consent required for templates; text skipped outside the 24-hour conversation window. Template approval, authenticated event provenance, consent/opt-out, assignment resolution, duplicate protection and reviewed activation must be verified at runtime in a separate phase. No actual provider message is sent in testing.

Active owner/super-admin only. Draft revisions are compare-and-set; same actor and exact payload retries recover. New collection is covered by existing default-deny rules. No rule changes. No delete or activate action. List capped at 100; response flags more records. Drafts are not production execution state.

Manual isolated Firestore tests: unauthorized actions denied, concurrent exact retry and stale revision, case-insensitive exact keyword, 24-hour guard, button context and consent, no outbound effects. TypeScript build passed.
