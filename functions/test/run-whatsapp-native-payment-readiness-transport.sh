#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
fixture="$(mktemp -d functions/.wa-native-payment-fixture.XXXXXX)"
config="$(mktemp .wa-native-payment-config.XXXXXX.json)"
trap 'rm -rf "$fixture"; rm -f "$config"' EXIT
printf '%s\n' '{"name":"wa-native-payment-fixture","private":true,"main":"index.js","engines":{"node":"22"},"dependencies":{"firebase-admin":"^13.6.0","firebase-functions":"^6.4.0"}}' > "$fixture/package.json"
cat > "$fixture/index.js" <<'JS'
// Full actual registered exports. Only fixture-local HTTP and synthetic Meta
// responses can run; every other network call is explicitly denied.
const original=globalThis.fetch;
globalThis.fetch=async(input,options)=>{
 const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
 if(['127.0.0.1','localhost','::1'].includes(url.hostname))return original(input,options);
 if(url.origin!=='https://graph.facebook.com'||options?.method!=='GET'||options.redirect!=='error'||options.headers.Authorization!=='Bearer synthetic-native-meta')throw Error('Nonfixture provider call denied');
 if(url.pathname.endsWith('/phone_numbers')&&url.searchParams.get('fields')==='id')return Response.json({data:[{id:'999000111'}]});
 if(url.pathname.endsWith('/payment_configuration')&&url.searchParams.get('configuration_name')==='wellwith_razorpay')return Response.json({data:[{configuration_name:'wellwith_razorpay',provider_name:'Razorpay',status:'Active',provider_mid:'private-fixture'}]});
 if(url.pathname.endsWith('/message_templates')&&url.searchParams.get('name')==='wellwith_order_payment_v1'&&url.searchParams.get('fields')==='name,status,category,sub_category,language,components')return Response.json({data:[{name:'wellwith_order_payment_v1',status:'APPROVED',category:'UTILITY',sub_category:'ORDER_DETAILS',language:'en',components:[{type:'BODY',text:'private-fixture text'},{type:'BUTTONS',buttons:[{type:'PAYMENT_REQUEST',text:'Review and Pay'}]}]}]});
 throw Error('Unexpected provider route');
};
const {checkWhatsAppPaymentConfiguration,sendApprovedWhatsAppTemplate,manageWhatsAppPulpCampaignOffer,dispatchWhatsAppPaymentLink,razorpayCustomerWebhook}=require('../lib/index.js');
module.exports={checkWhatsAppPaymentConfiguration,sendApprovedWhatsAppTemplate,manageWhatsAppPulpCampaignOffer,dispatchWhatsAppPaymentLink,razorpayCustomerWebhook};
JS
printf '%s\n' 'WHATSAPP_PHONE_NUMBER_ID=999000111' 'WHATSAPP_ACCESS_TOKEN=synthetic-native-meta' 'RAZORPAY_KEY_ID=rzp_test_synthetic' 'RAZORPAY_KEY_SECRET=synthetic-key' 'RAZORPAY_WEBHOOK_SECRET=synthetic-webhook' > "$fixture/.secret.local"
printf '{"functions":{"source":"%s","runtime":"nodejs22"},"firestore":{"rules":"firestore.rules","indexes":"firestore.indexes.json"},"emulators":{"auth":{"host":"127.0.0.1","port":9099},"firestore":{"host":"127.0.0.1","port":8080},"functions":{"host":"127.0.0.1","port":5001},"ui":{"enabled":false},"singleProjectMode":true}}\n' "$fixture" > "$config"
FUNCTIONS_DISCOVERY_TIMEOUT=120 firebase emulators:exec --config "$config" --project demo-wa-native-payment --only auth,firestore,functions 'GCLOUD_PROJECT=demo-wa-native-payment node functions/test/whatsappNativePaymentReadiness.transport.mjs'
