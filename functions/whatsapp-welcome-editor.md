# Owner-editable first welcome

WhatsApp → Workflows → Welcome message → Edit greeting. Owner/Super Admin may edit
the first greeting text and one to three reply buttons (each at most 20 UTF-16
code units). Each button selects one of the three already reviewed canonical
actions: Order Now, Product Info, or Talk to Us. The action's wire ID is not
editable. No arbitrary action, template send, price, order or payment rule is
added. The existing Product Info and handoff replies and protected ordering remain
unchanged. Save updates private draft metadata; explicit Publish changes only
future eligible signed incoming messages, not the existing overall automation gate.
The default remains byte-for-byte the existing greeting unless the owner publishes.

Private server-only Firestore records (existing default deny; no rule/index edits):
- `whatsappGreetingHeads/{sha256(scope) }`: schema, scope, revision, normalized
  draft + digest, published pin (version/digest), updatedBy and timestamp.
- Nested immutable `versions/{version}`: exact scope, publication version, digest,
  normalized definition, effectiveAt, publishedBy/publishedAt.
- `whatsappGreetingReceipts/{sha256(scope,uid,requestId)}`: exact action
  fingerprint and resulting version/revision. All writes owner claim + active
  matching profile + CAS guarded; no provider operations.
- Existing signed `whatsappAdInboundEvidence` gains optional
  `genericGreetingPin` (version/digest or held) only at eligible intake.
  Existing `whatsappGenericWelcomeStates` stores the same pin for that greeting.
  Absent pin remains legacy; old accepted conversations keep their pinned
  version. Delayed pre-publication events are held, never retroactively
  re-enrolled. Existing canonical CRM and STOP controls are unchanged.

Existing signed webhook, CRM intake and outbox dispatcher are reused. Only
generic welcome transport allows configurable labels, verified against immutable
version and exact payload; the general protected CTWA transport retains its
canonical button checks. Existing accepted-context and latest event/24h, scope,
role, current gate, per-chat pause/STOP, and one-shot provider receipt behavior
remain. Unknown provider outcomes never auto-retry.

Exact deployment source closure: deploy CTWA dispatcher and shared transport
callers (linear and private graph dispatch, private graph owner endpoint) first;
then CRM capture and webhook; owner config callable last. Imported CRM helper
users (Sales Desk, CRM lead status callable, scheduler) do not call the changed
greeting paths and remain untouched. Graph and linear activation remain unchanged.
No production message or configuration write is part of release.
