<script lang="ts">
  import { signInWithEmailAndPassword } from 'firebase/auth';
  import { doc, getDoc } from 'firebase/firestore';
  import { auth, db, hasConfig } from '../../services/firebase/client';

  let email = $state('');
  let password = $state('');
  let busy = $state(false);
  let message = $state('Not tested yet');
  let success = $state(false);
  let profile = $state<{ displayName?: string; role?: string; status?: string } | null>(null);

  async function verifyConnection() {
    message = '';
    profile = null;
    success = false;

    if (!hasConfig || !auth || !db) {
      message = 'Firebase configuration is incomplete. Check your .env file and restart Vite.';
      return;
    }
    if (!email.trim() || !password) {
      message = 'Enter your Firebase Authentication email and password.';
      return;
    }

    busy = true;
    try {
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
      const snapshot = await getDoc(doc(db, 'users', credential.user.uid));

      if (!snapshot.exists()) {
        message = 'Authentication succeeded, but the matching Firestore users profile was not found.';
        return;
      }

      const data = snapshot.data();
      profile = {
        displayName: typeof data.displayName === 'string' ? data.displayName : '',
        role: typeof data.role === 'string' ? data.role : '',
        status: typeof data.status === 'string' ? data.status : ''
      };

      if (profile.role !== 'super_admin' || profile.status !== 'active') {
        message = 'Profile read succeeded, but this account is not an active Super Admin.';
        return;
      }

      success = true;
      message = 'Firebase Authentication and protected Firestore profile read both succeeded.';
      password = '';
    } catch (error) {
      const code = typeof error === 'object' && error && 'code' in error
        ? String(error.code)
        : 'unknown';
      message = `Connection test failed (${code}). Check the email/password and Firebase configuration.`;
    } finally {
      busy = false;
    }
  }
</script>

<section class="panel firebase-test">
  <div class="panel-title">
    <div>
      <h2>Firebase connection test</h2>
      <p>Temporary development check · no business data is written</p>
    </div>
    <span class:success-tag={success} class="tag">{success ? 'CONNECTED' : 'TEST REQUIRED'}</span>
  </div>

  <p class="firebase-project">Target project: <strong>{import.meta.env.VITE_FIREBASE_PROJECT_ID || 'Not configured'}</strong></p>

  <div class="firebase-fields">
    <label>
      <span>Administrator email</span>
      <input type="email" bind:value={email} placeholder="Your Firebase Auth email" autocomplete="username" />
    </label>
    <label>
      <span>Password</span>
      <input type="password" bind:value={password} placeholder="Firebase Auth password" autocomplete="current-password" />
    </label>
    <button class="firebase-button" onclick={verifyConnection} disabled={busy}>
      {busy ? 'Verifying…' : 'Verify Firebase connection'}
    </button>
  </div>

  {#if message !== 'Not tested yet'}
    <div class:result-success={success} class="firebase-result" role="status">{message}</div>
  {/if}

  {#if profile}
    <div class="firebase-profile">
      <strong>{profile.displayName}</strong>
      <span>Role: {profile.role}</span>
      <span>Status: {profile.status}</span>
    </div>
  {/if}

  <small class="firebase-note">Credentials are used only for this sign-in request. The password is not saved by this application. This temporary panel can be removed after verification.</small>
</section>

<style>
  .firebase-test { margin-top: 18px; }
  .firebase-project { color: var(--muted, #718096); font-size: 13px; margin: 0 0 14px; }
  .firebase-fields { display: grid; grid-template-columns: 1fr 1fr auto; gap: 12px; align-items: end; }
  .firebase-fields label { display: grid; gap: 6px; color: var(--muted, #718096); font-size: 12px; }
  .firebase-fields input { width: 100%; min-width: 0; box-sizing: border-box; border: 1px solid #dfe6e1; border-radius: 8px; padding: 11px 12px; background: #fff; color: #1c2923; font: inherit; }
  .firebase-button { border: 0; border-radius: 8px; padding: 12px 16px; background: #245b43; color: white; font-weight: 600; cursor: pointer; white-space: nowrap; }
  .firebase-button:disabled { opacity: .6; cursor: wait; }
  .firebase-result { margin-top: 14px; padding: 11px 12px; border-radius: 8px; background: #fff4e5; color: #8a5200; font-size: 13px; }
  .result-success { background: #eaf5ee; color: #23633e; }
  .firebase-profile { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 12px; color: #23633e; font-size: 13px; }
  .firebase-note { display: block; color: var(--muted, #718096); margin-top: 14px; line-height: 1.5; }
  .success-tag { background: #eaf5ee; color: #23633e; }
  @media (max-width: 850px) { .firebase-fields { grid-template-columns: 1fr; } .firebase-button { width: 100%; } }
</style>
