#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)";cd "$root"
fixture="$(mktemp -d functions/.owner-pilot-fixture.XXXXXX)";config="$(mktemp .owner-pilot-config.XXXXXX.json)";trap 'rm -rf "$fixture";rm -f "$config"' EXIT
printf '%s\n' '{"name":"owner-pilot-fixture","private":true,"main":"index.js","engines":{"node":"22"},"dependencies":{"firebase-admin":"^13.6.0","firebase-functions":"^6.4.0"}}' > "$fixture/package.json"
cat > "$fixture/index.js" <<'JS'
const original=globalThis.fetch;
globalThis.fetch=async(input,options)=>{
 const u=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);if(['127.0.0.1','localhost','::1'].includes(u.hostname))return original(input,options);
 const {getFirestore}=require('firebase-admin/firestore'),db=getFirestore();if(u.origin==='https://graph.facebook.com'){
  const p=(await db.doc('whatsappOwnerVerificationPilot/one-live-inr-v1').get()).data(),body=JSON.parse(options.body);if(!p||u.pathname!=='/v27.0/999000111/messages'||options.method!=='POST'||options.headers.Authorization!=='Bearer synthetic-pilot-token'||body.to!==p.recipient||body.to!=='919987654321')throw Error('Unexpected synthetic owner recipient');
  if(p.state==='confirm_send_reserved'&&body.interactive?.type==='button'&&body.interactive.action?.buttons?.[0]?.reply?.id==='ww_owner_inr1_confirm_'+p.nonce)return Response.json({contacts:[{wa_id:body.to}],messages:[{id:'wamid.owner-pilot-confirm'}]});
  if(p.state==='pay_send_reserved'&&body.interactive?.type==='cta_url'&&body.interactive.action?.parameters?.url==='https://rzp.io/rzp/OwnerPilot123')return Response.json({contacts:[{wa_id:body.to}],messages:[{id:'wamid.owner-pilot-pay'}]});throw Error('Unexpected synthetic owner message');
 }
 if(u.origin==='https://api.razorpay.com'&&options.headers.Authorization==='Basic '+Buffer.from('rzp_live_synthetic:synthetic-key').toString('base64')){
  const d=(await db.doc('whatsappOwnerPaymentVerifications/one-live-inr-v1').get()).data();if(!d||d.amountPaise!==100||d.notSale!==true||!d.pilotNonce)throw Error('Unexpected synthetic owner order');const e=d.expected,t=Math.floor(e.createdAtMs/1000),l={id:'plink_ownerpilot',reference_id:e.reference,amount:100,currency:'INR',accept_partial:false,upi_link:false,expire_by:Math.floor(e.expiresAtMs/1000),created_at:t,notes:{wellwith_reference:e.reference},status:'created',amount_paid:0,short_url:'https://rzp.io/rzp/OwnerPilot123',reminder_enable:false,notify:{sms:false,email:false}};
  if(options.method==='POST'&&u.pathname==='/v1/payment_links'){const b=JSON.parse(options.body);if(d.state!=='create_reserved'||b.amount!==100||b.reference_id!==d.reference||b.accept_partial!==false||b.notify.sms!==false||b.notify.email!==false||b.customer!==undefined)throw Error('Unexpected synthetic INR1 POST');return Response.json(l);}
  if(options.method==='GET'&&u.pathname==='/v1/payment_links/plink_ownerpilot')return Response.json({...l,status:'paid',updated_at:t+2,amount_paid:100,order_id:'order_ownerpilot',payments:[{payment_id:'pay_ownerpilot',amount:100,method:'upi',status:'captured'}]});if(options.method==='GET'&&u.pathname==='/v1/payments/pay_ownerpilot')return Response.json({id:'pay_ownerpilot',order_id:'order_ownerpilot',amount:100,currency:'INR',status:'captured',captured:true,amount_refunded:0,refund_status:null,method:'upi',created_at:t+1});if(options.method==='GET'&&u.pathname==='/v1/orders/order_ownerpilot')return Response.json({id:'order_ownerpilot',receipt:d.reference,status:'paid',amount:100,amount_paid:100,amount_due:0,currency:'INR'});
 }
 throw Error('Nonfixture provider denied');
};
const {manageWhatsAppOwnerPaymentPilot,dispatchOwnerPaymentPilotReply,whatsappWebhook,razorpayCustomerWebhook,captureWhatsAppCrmLead}=require('../lib/index.js');module.exports={manageWhatsAppOwnerPaymentPilot,dispatchOwnerPaymentPilotReply,whatsappWebhook,razorpayCustomerWebhook,captureWhatsAppCrmLead};
JS
printf '%s\n' 'WHATSAPP_PHONE_NUMBER_ID=999000111' 'WHATSAPP_ACCESS_TOKEN=synthetic-pilot-token' 'WHATSAPP_APP_SECRET=synthetic-pilot-hmac' 'WHATSAPP_VERIFY_TOKEN=synthetic-pilot-verify' 'RAZORPAY_KEY_ID=rzp_live_synthetic' 'RAZORPAY_KEY_SECRET=synthetic-key' 'RAZORPAY_WEBHOOK_SECRET=synthetic-pilot-razorpay' > "$fixture/.secret.local"
printf '{"functions":{"source":"%s","runtime":"nodejs22"},"firestore":{"rules":"firestore.rules","indexes":"firestore.indexes.json"},"emulators":{"auth":{"host":"127.0.0.1","port":18883},"firestore":{"host":"127.0.0.1","port":18882},"functions":{"host":"127.0.0.1","port":18884},"ui":{"enabled":false},"singleProjectMode":true}}\n' "$fixture" > "$config"
FUNCTIONS_DISCOVERY_TIMEOUT=120 firebase emulators:exec --config "$config" --project demo-owner-pilot-registered --only auth,firestore,functions 'GCLOUD_PROJECT=demo-owner-pilot-registered node functions/test/ownerPaymentPilot.transport.mjs'
