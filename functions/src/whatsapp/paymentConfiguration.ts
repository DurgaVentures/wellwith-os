import { randomUUID } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { WHATSAPP_BUSINESS_ACCOUNT_ID } from './templateSync.js';
import { readNativePaymentConfiguration,readNativePaymentTemplate,WHATSAPP_NATIVE_PAYMENT_TEMPLATE } from './nativePaymentPreparation.js';

const keyId = defineSecret('RAZORPAY_KEY_ID');
const keySecret = defineSecret('RAZORPAY_KEY_SECRET');
const webhookSecret = defineSecret('RAZORPAY_WEBHOOK_SECRET');
const waToken = defineSecret('WHATSAPP_ACCESS_TOKEN');
const waLine = defineSecret('WHATSAPP_PHONE_NUMBER_ID');

// Read-only diagnostic. Never creates a link, charges a payment, returns a
// credential, or claims that inbound webhook delivery has been verified.
export const checkWhatsAppPaymentConfiguration = onCall(
  { cors: callableCors, region: 'asia-south1',
    serviceAccount: 'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',
    secrets: [keyId, keySecret, webhookSecret, waToken, waLine] },
  async request => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to WELLWITH OS.');
    const authorize = async () => {
      const profile = (await getFirestore().collection('users').doc(uid).get()).data();
      if (profile?.status !== 'active' || !['owner', 'super_admin'].includes(String(profile.role))) {
        throw new HttpsError('permission-denied', 'Only an owner or super administrator can check payment configuration.');
      }
    };
    await authorize();
    const input = request.data ?? {};
    if (typeof input !== 'object' || Array.isArray(input) || !['','action'].includes(Object.keys(input).sort().join(',')) ||
        ('action' in input && input.action !== 'nativeReadiness')) throw new HttpsError('invalid-argument','Unknown payment diagnostic.');
    const id = keyId.value(), secret = keySecret.value();
    const configured = Boolean(id && secret);
    const mode = id?.startsWith('rzp_live_') ? 'live' : id?.startsWith('rzp_test_') ? 'test' : 'unknown';
    const base = { credentialConfigured: configured, mode,
      webhookSecretConfigured: Boolean(webhookSecret.value()), webhookDeliveryVerified: false, collectionEnabled: false };
    if (input.action === 'nativeReadiness') {
      const token=waToken.value();
      const nativeConfiguration=await readNativePaymentConfiguration(WHATSAPP_BUSINESS_ACCOUNT_ID,waLine.value(),token,authorize);
      const templateState=nativeConfiguration.lineVerified?await readNativePaymentTemplate(WHATSAPP_BUSINESS_ACCOUNT_ID,token,authorize):'not_checked';
      await authorize();
      return {...base,nativeConfiguration,nativeTemplate:{name:WHATSAPP_NATIVE_PAYMENT_TEMPLATE,state:templateState,sendProtocolVerified:false}};
    }
    if (!configured || mode === 'unknown') return { ...base, apiReachable: false, status: 'configuration_required' };
    // Query a random non-customer reference, not the merchant's actual payments.
    const probe = new URL('https://api.razorpay.com/v1/payment_links');
    probe.searchParams.set('reference_id', 'ww_probe_' + randomUUID().replace(/-/g, '').slice(0, 28));
    probe.searchParams.set('count', '1');
    const result = await (async () => {
      try {
      const response = await fetch(probe, {
        method: 'GET', headers: { Authorization: 'Basic ' + Buffer.from(id + ':' + secret).toString('base64') },
        signal: AbortSignal.timeout(8000), redirect: 'error'
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return { ...base, apiReachable: false, status: 'provider_rejected' };
      }
      const result = await response.json() as {payment_links?: unknown};
      const reachable = Array.isArray(result.payment_links) && result.payment_links.length === 0;
      // Do not expose provider response or error content.
      return { ...base, apiReachable: reachable, status: reachable ? 'connected' : 'unexpected_response' };
      } catch {
        return { ...base, apiReachable: false, status: 'provider_unavailable' };
      }
    })();
    await authorize();
    return result;
  }
);
