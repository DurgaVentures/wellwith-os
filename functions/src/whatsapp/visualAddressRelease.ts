/** Native delivery form owner-only capability is available.
 * The existing verified owner phone/epoch and signed context fences remain
 * mandatory. Customer-wide visual runtime remains OFF; deployment never
 * creates/publishes any Meta form or sends a message. */
export const VISUAL_ADDRESS_RUNTIME_RELEASE_ENABLED=true;
export function visualAddressRuntimeAvailable(){return VISUAL_ADDRESS_RUNTIME_RELEASE_ENABLED;}
