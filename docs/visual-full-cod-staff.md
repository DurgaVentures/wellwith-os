# Visual full COD staff capability

Scope: existing acceptPaidOnlineOrder and manageOnlineOrders callables plus App Orders UI. Customer workflow, payment capture, providers, and all automation activation remain untouched. No production order is created by this release.

Exact verified signed visual COD order receipt, immutable order terms, original signed quote digest, adoption receipt pointer where applicable, and existing active staff roles are required. No advance or payment record at acceptance. Existing ONL transaction creates one unpaid invoice, zero paid and gross balance due, full dispatch collectible. Delivery is not payment evidence; only existing protected actual receipt and matching request/ledger prove collection. Returns/RTO are held for linked reversal review, not automatically paid/refunded/cancelled.

Production capability is restricted to exact wellwithosnew default Firestore and non-emulator context. The native fixture separately checks that predicate, actual registered emulator Auth and transport, malicious or unsupported order rejection, idempotent acceptance/receipt, dispatch collectible, and responsive queue. Existing captured prepaid orders remain unchanged. This does not enable or activate any customer flow.
