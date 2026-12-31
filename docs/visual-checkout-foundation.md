# Visual checkout foundation — disconnected rehearsal

No registered Function, provider credentials, activation or customer send. Mutating
entry points reject every project except the named `demo-wa-visual-checkout`
Firestore on localhost:18571. The existing visual worker owns signed ingress and
immutable reviewed graph publication. This adapter accepts no browser pricing or
customer assertions.

## Signed contract
- Published capability `visual_checkout_prepaid_v1` must carry exact scope,
  workflow/version/epoch, graph/runtime digests, owner and provider review,
  initially single reviewed owner recipient (no general customer activation).
- Persist existing signed address claim with a private addressReview object:
  exact 7-field address digest (name/address/city/state/pincode/quantity/mobile),
  verified customer and lead, run/epoch/scope/hash plus expiry. The quote binding
  in the existing accepted-message record pins address event/digest, complete
  quote input, quote digest and unique contextual confirm nonce. Confirmation
  claim and signed stored message must match exact outgoing WAMID and nonce.
- Read-only server quote uses canonical exact identity and checkoutPricing,
  including previous purchases and minimum floor. Optional existing reviewed
  Pulp offer can reduce a price but never raise a returning customer's lower
  eligible price. Current single-product address form quantity must match cart.
  Free shipping only above ₹499; smaller cart needs a verified shipping quote.
- Reserve only private intent on exact signature/context/current graph/session,
  24h service window, STOP/pause, provider proof plus fresh re-quote. New
  reference prefix wwv_; no conflict with existing wwl_ and owner wwt_ protocols.
  Production provider registration and key-bound merchant review remain separate.
- The injected worker reserves each create/send attempt before provider I/O;
  unknown create is recovery-only; unknown send is never repeated. Recheck
  graph/session/quote/current pause just before each external action.
- Signed raw payment_link.paid exact reviewed merchant account, amount/currency,
  independent provider link+payment+gateway order lookup. Shared payment/order/
  link claims use the existing whatsappPaymentLinkClaims collection and key
  hashes. No App Orders row until verified full capture. Single atomic create
  yields paid_pending_stock_check with full exact total and captured payment.
  Duplicate/retried events are idempotent. Identity/product drift, late capture,
  unknown delivery, or foreign claim are held without creating an order; money
  evidence remains in the durable capture receipt. Subsequent STOP/disabled
  automation must not discard already captured funds.

## COD deposit architecture (quote-only)
The separate pure review calculator reads active Product Master MRP, exact
identity and confirmed delivery address. For ₹849 Pulp with free shipping,
advance due ₹100 and collectible ₹749. No extra fees inferred, no fake
full-capture status. Blank/missing MRP or unverified shipping must hold.
Do not use the generic prepaid provider path or mark ₹849 paid from ₹100.

Future separate release phases:
1. Signed COD quote/confirmation and deposit-only intent; reviewed merchant
   proof, unique COD reference and shared claims. Verified ₹100 capture records
   advance only. Create explicit cod_advance_paid_pending_stock_check status,
   gross/advance/balance all integer paise, immutable capture receipt.
2. Extend App Orders list/status, acceptance and dispatch to COD separately.
   Acceptance must generate ONL invoice gross ₹849, paid ₹100, due ₹749, and
   matching fulfillment collectible amount; no duplicate invoice, stock
   decrement or payment recognition. Preserve existing prepaid behavior.
3. Exact dispatch COD label and courier/manual receipt reconciliation. Balance
   decreases only on actual verified delivery collection/settlement evidence,
   not a Delivered status alone. RTO/refund/cancellation retain immutable
   advance and actual refund/charge records; an unapproved adjustment or
   missing evidence remains a review item. No automatic provider refund.
4. Test registered signed handler, owner-only synthetic proof, lifecycle,
   reconciliation/commission and reversal before activating any customer
   payment method. Existing CRM won/ROI/last-price/reorder calculations must
   not misclassify unpaid COD as a fully paid sale. No existing data backfill.
