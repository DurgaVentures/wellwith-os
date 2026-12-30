#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
fixture="$(mktemp -d functions/.ctwa-fixture.XXXXXX)"
config="$(mktemp .ctwa-config.XXXXXX.json)"
trap 'rm -rf "$fixture"; rm -f "$config"' EXIT
printf '%s\n' '{"name":"ctwa-fixture","private":true,"main":"index.js","engines":{"node":"22"},"dependencies":{"firebase-admin":"^13.6.0","firebase-functions":"^6.4.0"}}' > "$fixture/package.json"
cat > "$fixture/index.js" <<'JS'
// Full actual registered exports; no network provider can run.
const original=globalThis.fetch;
globalThis.fetch=async(input,options)=>{
 const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
 if(['127.0.0.1','localhost','::1'].includes(url.hostname))return original(input,options);
 if(url.href==='https://graph.facebook.com/v27.0/999000111/messages'&&options?.method==='POST'){
  const p=JSON.parse(options.body);
  const greeting=/^91900000000[2458]$/.test(p.to)&&p.type==='interactive'&&p.interactive?.action?.buttons?.length===3&&!p.interactive.action.buttons.some(b=>!['ww_order_now','ww_product_info','ww_talk_team'].includes(b.reply?.id));
  const held=p.to==='919000000002'&&p.type==='text'&&p.text?.body==='We received your Order Now request. Automatic ordering is temporarily unavailable. Our team can help you complete your order here. / ನಿಮ್ಮ ಆದೇಶವನ್ನು ಪೂರ್ಣಗೊಳಿಸಲು ನಮ್ಮ ತಂಡ ಸಹಾಯ ಮಾಡುತ್ತದೆ.';
  const custom=p.to==='919000000010'&&p.type==='interactive'&&p.interactive?.body?.text==='Synthetic published greeting'&&JSON.stringify(p.interactive?.action?.buttons)===JSON.stringify([{type:'reply',reply:{id:'ww_talk_team',title:'Talk here'}}]);
  if(!greeting&&!held&&!custom)throw Error('Unexpected mock greeting or order handoff');
  return new Response(JSON.stringify({contacts:[{wa_id:p.to}],messages:[{id:(held?'wamid.mock.order.hold.':'wamid.mock.generic.')+p.to}]}),{status:200});
 }
 throw Error('Nonfixture provider call denied');
};
const {manageWhatsAppCtwaOrdering,manageWhatsAppGreeting,manageWhatsAppConversationAutomation,whatsappWebhook,captureWhatsAppCrmLead,dispatchQueuedCtwaReply,razorpayCustomerWebhook}=require('../lib/index.js');
module.exports={manageWhatsAppCtwaOrdering,manageWhatsAppGreeting,manageWhatsAppConversationAutomation,whatsappWebhook,captureWhatsAppCrmLead,dispatchQueuedCtwaReply,razorpayCustomerWebhook};
JS
printf '%s\n' 'WHATSAPP_PHONE_NUMBER_ID=999000111' 'WHATSAPP_ACCESS_TOKEN=synthetic-ctwa-token' 'WHATSAPP_APP_SECRET=synthetic-ctwa-hmac' 'WHATSAPP_VERIFY_TOKEN=synthetic-ctwa-verify' 'RAZORPAY_KEY_ID=rzp_live_synthetic' 'RAZORPAY_KEY_SECRET=synthetic-key' 'RAZORPAY_WEBHOOK_SECRET=synthetic-webhook' > "$fixture/.secret.local"
printf '{"functions":{"source":"%s","runtime":"nodejs22"},"firestore":{"rules":"firestore.rules","indexes":"firestore.indexes.json"},"emulators":{"auth":{"host":"127.0.0.1","port":18883},"firestore":{"host":"127.0.0.1","port":18882},"functions":{"host":"127.0.0.1","port":18884},"ui":{"enabled":false},"singleProjectMode":true}}\n' "$fixture" > "$config"
FUNCTIONS_DISCOVERY_TIMEOUT=120 firebase emulators:exec --config "$config" --project demo-ctwa-registered --only auth,firestore,functions 'GCLOUD_PROJECT=demo-ctwa-registered node functions/test/ctwaOrdering.transport.mjs'
