# Fulfilment & Dispatch

Fulfilment reads completed online-channel sales from Firestore and maintains one dispatch record per sale.

- Online POS captures recipient contact and structured shipping details before completing the bill.
- Karnataka PIN lookup offers delivery post offices for the entered PIN; multiple matches are selectable.
- PINs outside the Karnataka dataset allow manual post-office entry.
- Dispatch prepopulates recipient, address, city, state, PIN and post office from the sale.
- Dispatch records preserve India Post office metadata, courier, tracking number, COD, shipping charge and delivery status.
- Firestore rules are merged in the project-root `firestore.rules`.

This is an internal dispatch data workflow only. It does not book Speed Post consignments or generate tracking numbers / labels.
