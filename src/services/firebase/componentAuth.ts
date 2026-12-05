import { onDestroy } from 'svelte';
import {
  onAuthStateChanged as firebaseOnAuthStateChanged,
  type Auth,
  type User
} from 'firebase/auth';

/**
 * Subscribe to Firebase Auth for the lifetime of the current Svelte component.
 * The returned unsubscribe remains available for explicit early cleanup.
 * This prevents module subscriptions from surviving AppShell module switches.
 */
export function observeComponentAuth(
  auth: Auth,
  callback: (user: User | null) => void
): () => void {
  let active = true;
  const unsubscribe = firebaseOnAuthStateChanged(auth, user => {
    if (active) callback(user);
  });

  const cleanup = () => {
    if (!active) return;
    active = false;
    unsubscribe();
  };

  onDestroy(cleanup);
  return cleanup;
}
