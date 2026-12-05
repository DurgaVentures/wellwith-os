# Customer CRM / Customer Master

This is the permanent customer database for WELLWITH OS. It uses the shared `customers` Firestore collection.

Responsibilities:
- Maintain one permanent customer profile per normalized Indian mobile number.
- Organise customers by original acquisition channel: Store, Online, B2B and Exhibition.
- Maintain identity, contact, GST, billing/delivery address and customer notes.
- Display purchase history, completed order count, lifetime completed-sale value, average order value and last purchase date.
- Display linked CRM lead history when the signed-in role has CRM permission.
- Preserve original acquisition channel independently from the channel of later transactions.
- Provide the single customer directory for management and customer-service workflows.

Shared identity and acquisition-channel rules are implemented in `src/services/customerIdentity.ts`.
