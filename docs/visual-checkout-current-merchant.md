# Current checkout merchant readiness

An active Super Admin with an exact immutable published checkout configuration and inactive line may re-attest the retained previously signed ₹1 owner verification with the current live key via three authenticated bounded GET requests. No charge, link, order, send, or webhook replay is needed. The credential proof is immutable and does not include a merchant account.

After re-attestation, the owner records the exact expected Dashboard merchant ID, normalized to `acc_`. This is owner-attested expected account only, not provider-verified. It is bound to workflow ID, publication version, runtime digest, owner, current key ID fingerprint and credential receipt digest. Runtime stays OFF. Future capture must independently match a genuine HMAC-signed account and current provider GETs before the existing idempotent order path. No legacy behavior, rules or indexes changed.
