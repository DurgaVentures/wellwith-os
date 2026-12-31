/** Separate release flags: each requires a later specifically reviewed pilot release.
 * Authoring/publishing configuration never enables live planning, dispatch or callbacks. */
export const VISUAL_SIGNED_PLANNING_ENABLED=false;
export const VISUAL_SIGNED_DISPATCH_ENABLED=false;
export const VISUAL_SIGNED_RECONCILIATION_ENABLED=false;
export const VISUAL_OWNER_ACTIVATION_ENABLED=false;

/** Separate video transport gate; never enabled by configuration publication. */
export const VISUAL_MEDIA_RUNTIME_ENABLED=false;

/** Internal CRM only; no outbound customer messages. */
export const VISUAL_CRM_INTERNAL_RUNTIME_ENABLED:boolean=false;
