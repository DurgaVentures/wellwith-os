/** Native address capability remains OFF for all production routes until its
 * exact provider asset/transport validation has completed. A named local-only
 * Firebase emulator project can run the identical registered source. */
export const VISUAL_ADDRESS_RUNTIME_RELEASE_ENABLED=false;
export function visualAddressRuntimeAvailable(){
 return VISUAL_ADDRESS_RUNTIME_RELEASE_ENABLED||process.env.GCLOUD_PROJECT==='demo-visual-address-transport'&&process.env.FUNCTIONS_EMULATOR==='true'&&/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST??'')&&/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST??'');
}
