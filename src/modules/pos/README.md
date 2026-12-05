# Point of Sale

- Single billing workflow for Store, B2B, Online / D2C and Exhibition sales.
- Invoice prefixes: `INV-` Store, `B2B-` B2B, `ONL-` Online / D2C, `EX-` Exhibition.
- Exhibition event details are configured once in Settings and attached to each exhibition sale; POS only enables the Exhibition channel during the configured event dates.
- Exhibition bills require customer name and a valid 10-digit mobile number so the customer can be matched or created in Customer CRM.
- New customers retain their original acquisition channel; repeat transactions update the last purchase channel without overwriting acquisition attribution.
- Loads active products and batch stock from Firestore.
- Uses channel-specific Product Master prices (store/exhibition retail pricing, B2B and online).
- Blocks adding more units than available non-expired stock.
- Completes sales in a Firestore transaction that creates a sales record, deducts stock from FEFO-ordered batches, updates the customer record and appends stock movement history.
- Online bills require recipient name/mobile plus a structured shipping address, city, state, 6-digit PIN and India Post post office before the transaction can complete.
- Selecting a saved customer pre-fills its shipping address (falling back to billing address), city and state; staff can edit the order's shipping details.
- Karnataka PIN lookup offers delivery offices from `src/data/karnataka-post-offices.json`. Multiple matching offices are selectable. Other-state PINs allow manual post-office entry.
- Shipping fields and selected post-office metadata are saved on the sale document for the Fulfilment & Dispatch queue.
- Does not integrate a payment gateway or India Post booking / tracking API.
- CRM-originated POS checkouts use a deterministic sale document ID and an in-transaction existence check to prevent duplicate invoices and stock deductions.
