# CRM & Leads

CRM & Leads manages prospects and sales activity. It is not a second customer directory.

Responsibilities:
- Capture enquiries and lead source/campaign attribution.
- Manage pipeline stages, assignment, follow-up dates, telecalling, call history and internal notes.
- Manage lead recovery, duplicate review, data quality and manager reporting.
- Link leads to the permanent Customer Master record through `customerId` when a normalized mobile matches.
- On conversion, find or create the Customer Master record and retain the lead relationship.
- Hand off eligible leads to the existing POS billing workflow.

Firestore collections:
- `leads/{leadId}` — prospect lifecycle and sales activity.
- `customers/{customerId}` — permanent customer identity and purchase relationship.
- `leads/{leadId}/activities/{activityId}` — lead activity history.

Customer identity rules are shared from `src/services/customerIdentity.ts`. Original customer acquisition channel is not overwritten by later transaction channels.

## Telecaller mobile workflow
- The telecaller view is a dedicated assigned-lead queue with due-today, overdue, upcoming and uncontacted filters.
- Lead cards expose a native `tel:` action, call-outcome logging, WhatsApp handoff, call history and lead details.
- Call outcomes are recorded in `leads/{leadId}/activities` and the lead's call count / latest contact summary is updated in the same Firestore batch.
- Missed-call outcomes (`no_answer`, `busy`, `switched_off`) may be saved without typing notes; a standard activity note is generated. This reduces repetitive typing while preserving an auditable call attempt.
- Interested and callback outcomes require a next follow-up date so they cannot be saved as an untracked promise to call again.
- The call log modal includes a direct call action, allowing a telecaller to open the phone dialler and return to the same lead to record the outcome.
- Native dialler launch and WhatsApp launch are handoffs to the device apps. CRM does not claim to detect call duration, call connection, WhatsApp delivery or read receipts.
