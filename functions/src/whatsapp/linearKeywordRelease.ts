/** Protected release flags; both are required for an explicitly armed owner
 * keyword test. This owner-test capability enables both release gates; private activation remains absent/OFF until exact owner review and commit. No private activation can be written while either flag is OFF. */
export const LINEAR_KEYWORD_EXECUTION_ENABLED=true;
export const LINEAR_OWNER_PILOT_ACTIVATION_ENABLED=true;
export const LINEAR_OWNER_KEYWORD_LIVE_RELEASE=LINEAR_KEYWORD_EXECUTION_ENABLED&&LINEAR_OWNER_PILOT_ACTIVATION_ENABLED;
