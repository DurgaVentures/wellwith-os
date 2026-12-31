/** Owner configuration review/publication ONLY. This flag never participates
 * in signed ingress, dispatcher, owner pilot activation, merchant proof or
 * actual capture. Those still use independent hard OFF runtime gates. */
export const VISUAL_CHECKOUT_CONFIGURATION_REVIEW_ENABLED=true;
export const visualCheckoutConfigurationReviewAvailable=()=>VISUAL_CHECKOUT_CONFIGURATION_REVIEW_ENABLED;
