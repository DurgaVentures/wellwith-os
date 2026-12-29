#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)";cd "$root"
fixture="$(mktemp -d functions/.link-activation-fixture.XXXXXX)";config="$(mktemp .link-activation-config.XXXXXX.json)";trap 'rm -rf "$fixture";rm -f "$config"' EXIT
printf '%s\n' '{"name":"link-activation-fixture","private":true,"main":"index.js","engines":{"node":"22"},"dependencies":{"firebase-admin":"^13.6.0","firebase-functions":"^6.4.0"}}' > "$fixture/package.json"
cat > "$fixture/index.js" <<'JS'
const original=globalThis.fetch;globalThis.fetch=async(input,options)=>{const u=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);if(['127.0.0.1','localhost','::1'].includes(u.hostname))return original(input,options);if(u.origin==='https://api.razorpay.com'&&u.pathname==='/v1/payment_links'&&options?.method==='GET'&&/^wwl_[a-f0-9]{30}$/.test(u.searchParams.get('reference_id')??'')&&u.searchParams.get('count')==='2'&&options.headers.Authorization==='Basic '+Buffer.from('rzp_live_fixture:synthetic-key').toString('base64'))return Response.json({payment_links:[]});throw Error('External requests denied in synthetic activation test');};
const {manageWhatsAppPaymentLinkActivation,manageWhatsAppCtwaOrdering}=require('../lib/index.js');module.exports={manageWhatsAppPaymentLinkActivation,manageWhatsAppCtwaOrdering};
JS
printf '%s\n' 'WHATSAPP_PHONE_NUMBER_ID=2000' 'RAZORPAY_KEY_ID=rzp_live_fixture' 'RAZORPAY_KEY_SECRET=synthetic-key' > "$fixture/.secret.local"
printf '{"functions":{"source":"%s","runtime":"nodejs22"},"firestore":{"rules":"firestore.rules","indexes":"firestore.indexes.json"},"emulators":{"auth":{"host":"127.0.0.1","port":18896},"firestore":{"host":"127.0.0.1","port":18895},"functions":{"host":"127.0.0.1","port":18897},"ui":{"enabled":false},"singleProjectMode":true}}\n' "$fixture" > "$config"
FUNCTIONS_DISCOVERY_TIMEOUT=120 firebase emulators:exec --config "$config" --project demo-wa-link-activation-http --only auth,firestore,functions 'GCLOUD_PROJECT=demo-wa-link-activation-http node functions/test/paymentLinkActivation.transport.mjs'
