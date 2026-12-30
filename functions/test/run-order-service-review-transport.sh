#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)";cd "$root"
fixture="$(mktemp -d functions/.order-service-fixture.XXXXXX)";config="$(mktemp .order-service-config.XXXXXX.json)";trap 'rm -rf "$fixture";rm -f "$config"' EXIT
printf '%s\n' '{"name":"order-service-fixture","private":true,"main":"index.js","engines":{"node":"22"},"dependencies":{"firebase-admin":"^13.6.0","firebase-functions":"^6.4.0"}}' > "$fixture/package.json"
cat > "$fixture/index.js" <<'JS'
const original=globalThis.fetch;const {WHATSAPP_BUSINESS_ACCOUNT_ID:account}=require('../lib/whatsapp/templateSync.js');const {ORDER_SERVICE_TEMPLATE_SPECS}=require('../lib/whatsapp/orderStageCatalogue.js');
globalThis.fetch=async(input,options)=>{const u=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);if(['127.0.0.1','localhost','::1'].includes(u.hostname))return original(input,options);if(u.origin==='https://graph.facebook.com'&&(!options?.method||options.method==='GET')&&options.headers.Authorization==='Bearer synthetic-order-token'&&options.redirect==='error'){
 if(u.pathname==='/v27.0/'+account&&u.searchParams.get('fields')==='id')return Response.json({id:account});
 if(u.pathname==='/v27.0/'+account+'/phone_numbers')return Response.json({data:[{id:'12345',display_phone_number:'+91 9000001234'}]});
 if(u.pathname==='/v27.0/'+account+'/message_templates'&&u.searchParams.get('limit')==='100')return Response.json({data:ORDER_SERVICE_TEMPLATE_SPECS.map((s,i)=>({id:String(12345+i),name:s.name,language:'en',category:'UTILITY',status:'APPROVED',components:[{type:'BODY',text:s.body}]}))});
}throw Error('External requests denied in order-service fixture');};
const {manageWhatsAppOrderServiceMapping,manageWhatsAppOrderServiceActivation,manageCustomerStoreOrderServiceEnrollment,whatsappWebhook}=require('../lib/index.js');module.exports={manageWhatsAppOrderServiceMapping,manageWhatsAppOrderServiceActivation,manageCustomerStoreOrderServiceEnrollment,whatsappWebhook};
JS
printf '%s\n' 'WHATSAPP_PHONE_NUMBER_ID=12345' 'WHATSAPP_ACCESS_TOKEN=synthetic-order-token' 'WHATSAPP_APP_SECRET=synthetic-order-app-secret' 'WHATSAPP_VERIFY_TOKEN=synthetic-order-verify-token' > "$fixture/.secret.local"
printf '{"functions":{"source":"%s","runtime":"nodejs22"},"firestore":{"rules":"firestore.rules","indexes":"firestore.indexes.json"},"emulators":{"auth":{"host":"127.0.0.1","port":18946},"firestore":{"host":"127.0.0.1","port":18945},"functions":{"host":"127.0.0.1","port":18947},"ui":{"enabled":false},"singleProjectMode":true}}\n' "$fixture" > "$config"
FUNCTIONS_DISCOVERY_TIMEOUT=120 firebase emulators:exec --config "$config" --project demo-wa-order-service-http --only auth,firestore,functions 'GCLOUD_PROJECT=demo-wa-order-service-http node functions/test/orderServiceReview.transport.mjs'
