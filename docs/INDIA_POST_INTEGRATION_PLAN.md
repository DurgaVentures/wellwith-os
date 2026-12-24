# India Post API Integration — UAT Implementation Plan

## Scope approved

The initial WELLWITH OS integration will support:

- Booking mode: both pickup and drop-off.
- Services: Speed Post, Speed Post Parcel, and Business Parcel.
- Tracking: scheduled polling of the India Post bulk tracking API and inbound real-time webhook events.
- Integration boundary: Firebase Cloud Functions in `asia-south1`; browser clients must never call India Post directly or receive India Post credentials/tokens.
- Existing dispatch workflow remains the operator-facing source of shipment data. Existing POS, HR, WhatsApp, and Firestore rules are out of scope.

This plan is based on the supplied *India Post – External Integrations – UAT Domestic Customer Integration Approach Document* (updated 14 October 2026).

## Target architecture

1. WELLWITH OS dispatch UI validates shipment data and calls authenticated callable functions.
2. Cloud Functions validate the operator's active role and dispatch record, then call India Post over HTTPS.
3. India Post credentials are held in Google Cloud Secret Manager / Firebase function secrets. Access tokens are cached server-side with an expiry safety margin; credentials and tokens are never written to client-readable Firestore documents or logs.
4. Shipment booking responses, barcode, booking reference, tariff, label metadata, and status events are persisted to server-owned Firestore collections.
5. A scheduled Cloud Function batches outstanding tracking numbers (maximum 500 per request, as documented) and calls the bulk tracking endpoint.
6. An HTTPS webhook endpoint validates the configured India Post delivery/authentication mechanism, checks payload shape and article ownership, and records deduplicated events. Do not expose an unauthenticated state-changing endpoint.
7. A fixed outbound public IP is required for CEPT whitelisting. Use Gen 2 Direct VPC egress with one reserved IP and Cloud NAT, without always-on connector VMs. Keep to existing project and pay only required usage; obtain approval of actual cost and Terraform plan before provisioning. See the separate minimal-cost infrastructure README. Do not assume Firebase Hosting or a Cloud Functions default egress address is static.

## UAT API contract recorded from the supplied document

Base URL: `https://test.cept.gov.in/beextcustomer`

### Authentication
- `POST /v1/access/login`
- JSON body: `username`, `password`
- Response includes `data.access_token`, `data.refresh_token`, `data.id_token`, `data.expires_in`, and `data.refresh_expires_in`.
- The document states that the access token is active for 10 hours. Cache it server-side and refresh before expiry; do not assume refresh-token endpoint semantics because none are specified.

### PIN code / office lookup
- `GET /v1/pincode-search?pincode={six-digit-pin}`
- Bearer token required.
- The document says the selected pickup/drop-off office should be a delivery office (`delivery_office_flag=true`) and must not be a BPO (`office_type_code != BPO`). Preserve the returned 8-digit `office_id`.

### Tariff
- Speed Post: `GET /v1/speed-post/tariffs` with `product-code=SP`, weight, source/destination PIN, dimensions, optional `INS` and `POD`.
- Business Parcel: `GET /v1/business-parcel-tariff/calculate` with `product-code=BP`, weight, source/destination PIN, dimensions, optional `ins`.
- The document describes whole-number weights in grams and chargeable weight as the higher of actual and volumetric weight. Parcel dimensions are required; validate service-specific size/weight limits before calling India Post.
- Tariff API routes for the requested baseline services are documented. Additional 24/48-hour products are not in the approved initial scope.

### Booking
- JSON: `POST /process-articles/{customId}` with an `articles` array.
- File upload: `POST /process-articles-file/{customId}` using multipart form-data key `file`; document describes this for larger batches.
- Required data includes customer/contract identifiers, unique 13-character barcode, article type, pickup/drop-off mode and office ID, actual weight, shape, dimensions, sender and receiver details, PIN codes and mobile numbers, and return-address flags.
- Pickup requests require pickup address/contact and schedule date/slot. Drop-off requests require the drop-off office ID/PIN details.
- Article type values for this scope: `SP_INLAND_DOC`, `SP_INLAND_PARCEL`, and `BUSINESS_PARCEL`. Select Speed Post document vs parcel based on the official weight/dimension rules, not an operator guess.
- Do not submit a booking automatically from a draft. Require an explicit operator confirmation and an idempotency key. A retry must first reconcile an existing request/booking result to avoid duplicate postal bookings.

### Label
- `POST /v1/label/create/domestic`
- Bearer token required; sample request is an array of article/address/booking details.
- Response is a PDF. Validate the actual UAT response encoding/content type before implementation; store a server-generated PDF in restricted storage and expose it only through an authorised download flow.

### Tracking
- `POST /v1/tracking/bulk` with JSON body `{ "bulk": ["<article-number>", ...] }`.
- Maximum 500 articles per request according to the document.
- API returns booking details, tracking event history and delivery status. The document limits tracking to articles booked under the authenticated customer ID.

### Webhook
- CEPT requires a webhook endpoint and static public IP to be whitelisted; the document estimates 5–10 days for approval, whitelisting and configuration.
- Example event fields include article number/type, event date/time/code/description, office identifiers, booking reference, destination details, weight, tariff, COD amount and bulk customer ID.
- Exact webhook authentication/signature/allow-list contract is not specified in the document. Obtain it from CEPT before enabling the production endpoint. Validate the article/customer association, deduplicate event IDs (or a stable event fingerprint), preserve the raw event in server-only storage, and apply monotonic status transitions.

## Required infrastructure and configuration gates

Before live UAT calls, obtain and configure the following outside source control:

- UAT username and password supplied through Secret Manager (never commit them).
- Confirmed UAT customer ID and contract ID.
- Confirmed allocated barcode range and India Post barcode-generation algorithm/validation.
- Reserved static egress IP, Cloud NAT route, and CEPT whitelist confirmation.
- Confirmed booking office ID for the sender's drop-off path.
- Pickup office ID and pickup serviceability/schedule rules for the pickup path.
- CEPT confirmation of webhook authentication, retry behaviour, expected response code/time limit, and source IP ranges.
- Confirm whether the UAT account/contract is enabled for both pickup and drop-off, all three requested products, and PDF label generation.

Do not add credentials, access tokens, private keys, or customer secrets to repository files, frontend bundles, Firestore client-readable documents, or logs.

## Phased delivery and acceptance criteria

### Phase 0 — prerequisites (external)
- [ ] CEPT UAT credentials and IDs confirmed.
- [ ] Static egress IP reserved, runtime egress verified and whitelisted after cost approval.
- [ ] Barcode generation rules confirmed.
- [ ] Pickup/drop-off serviceability and webhook security contract confirmed.

### Phase 1 — secure backend foundation
- [ ] Secret Manager-backed configuration.
- [ ] Server-side token lifecycle with expiry margin and concurrency-safe refresh.
- [ ] Typed API client with timeouts, bounded retries for safe reads, structured redacted errors, and no automatic retry of uncertain booking writes.
- [ ] Role-checked callable functions for office lookup, tariff preview, booking confirmation, label retrieval, and tracking refresh.
- [ ] Server-only persistence and audit/idempotency records.

### Phase 2 — dispatch workflow
- [ ] Operator selects Speed Post, Speed Post Parcel, or Business Parcel.
- [ ] Operator selects pickup or drop-off.
- [ ] PIN lookup presents eligible delivery offices and stores selected office ID.
- [ ] Shipment form validates weights, dimensions, sender/receiver fields, and service-specific rules.
- [ ] Tariff preview is displayed before booking.
- [ ] Explicit confirmation creates one booking; barcode and booking reference are read back and reconciled.
- [ ] India Post PDF label is retrieved and made available for authorised A5 print/download, preserving the existing WELLWITH label format where feasible.

### Phase 3 — tracking and notifications
- [ ] Scheduled polling batches up to 500 eligible articles.
- [ ] Webhook validates CEPT's confirmed authentication contract and source network.
- [ ] Events are deduplicated and stored as append-only history.
- [ ] Current dispatch status is derived from recognised events without overwriting newer states with stale polling results.
- [ ] Dispatch UI and customer-store order view show the latest status and tracking history.

### Phase 4 — UAT sign-off and production
- [ ] Test both pickup and drop-off for all three requested service families.
- [ ] Verify tariff, booking response, label PDF, and tracking against CEPT sample cases.
- [ ] Exercise duplicate requests, timeouts, token expiry, invalid addresses, and partial batch failures.
- [ ] CEPT and WELLWITH sign off UAT; production credentials and whitelist are issued.
- [ ] Production rollout is a separate, explicitly approved deployment.

## Known ambiguities requiring CEPT confirmation

1. The document gives multiple booking batch limits: JSON endpoint below 1,000 articles, file endpoint up to 5,000, and a generic payload validator referring to up to 100,000. Use conservative documented endpoint limits until CEPT confirms.
2. The token document describes a 10-hour access token but does not specify a refresh-token endpoint. Re-authenticate with credentials before expiry unless CEPT supplies a refresh contract.
3. The webhook sample is provided, but signature/authentication headers, source IP ranges, retry policy, and acknowledgement SLA are absent.
4. The booking schema contains both legacy and newer field naming conventions. Confirm the exact UAT payload schema and mandatory fields for pickup and drop-off before submitting live bookings.
5. The label endpoint sample indicates a PDF response, but binary/JSON/base64 transport details must be verified from an actual UAT response.

## Safety boundaries

- No Firestore security rules changes are part of this integration plan.
- No production credentials or production booking calls are part of UAT.
- No automatic shipment booking or duplicate retry after an ambiguous timeout.
- No direct browser-to-India-Post API calls.
- Do not deploy or enable webhook ingestion until CEPT's authentication and network requirements are verified.

## UAT read-only client foundation (24 December 2026)

The dedicated network has been provisioned by the project owner and an authenticated Gen2 egress probe confirmed the reserved outbound IPv4. The CEPT whitelist confirmation is pending. `infra/india-post-egress/uat-client` is an unregistered server-side UAT-only transport with an injected credential provider, fixed HTTPS origin, bounded request/response size, timeout and sanitized failures, concurrency-safe token caching with expiry margin, one read-only 401 re-authentication, office lookup, standard SP/BP tariff preview and bulk tracking. Only synthetic mocked transport tests run in CI. No endpoint, secret, schedule, production customer access, booking or label request is activated. Before connecting to the UI, require active operator role and article ownership checks; do not return raw tracking bodies or tokens to clients. Verify the mandatory office-type query and exact response contract in UAT. The document has conflicting sample/minimum dimensions and an ambiguous 500g SP boundary; use conservative dimensions and fail closed on the ambiguous boundary or subtype mismatch until CEPT clarifies. Explicitly exclude special 24/48h products, booking and label submission from this foundation.
