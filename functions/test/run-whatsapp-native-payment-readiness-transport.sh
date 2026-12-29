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
 if(url.origin==='https://api.razorpay.com'){
  if(options?.redirect!=='error'||options.headers.Authorization!=='Basic '+Buffer.from('rzp_live_synthetic:synthetic-key').toString('base64'))throw Error('Nonfixture Razorpay call denied');
  const {getFirestore}=require('firebase-admin/firestore'),d=(await getFirestore().doc('whatsappOwnerPaymentVerifications/one-live-inr-v1').get()).data();if(!d||d.kind!=='owner_live_payment_verification'||d.amountPaise!==100||d.notSale!==true||!/^wwt_[a-f0-9]{30}$/.test(d.reference))throw Error('Unrecognized synthetic owner verification');
  const e=d.expected,at=Math.floor(e.createdAtMs/1000),link={id:'plink_ownerfixture',reference_id:e.reference,amount:100,currency:'INR',accept_partial:false,upi_link:false,expire_by:Math.floor(e.expiresAtMs/1000),created_at:at,notes:{wellwith_reference:e.reference},status:'created',amount_paid:0,short_url:'https://rzp.io/rzp/OwnerFixture123',reminder_enable:false,notify:{sms:false,email:false}};
  if(options.method==='POST'&&url.pathname==='/v1/payment_links'){const b=JSON.parse(options.body);if(d.state!=='create_reserved'||b.amount!==100||b.reference_id!==e.reference||b.accept_partial!==false||b.notify?.sms!==false||b.notify?.email!==false||b.reminder_enable!==false||b.customer!==undefined)throw Error('Wrong owner test POST');return Response.json(link);}
  if(options.method!=='GET')throw Error('Forbidden synthetic provider method');
  const paid={...link,status:'paid',updated_at:at+2,amount_paid:100,order_id:'order_ownerfixture',payments:[{payment_id:'pay_ownerfixture',amount:100,method:'upi',status:'captured'}]};
  if(url.pathname==='/v1/payment_links/plink_ownerfixture')return Response.json(paid);
  if(url.pathname==='/v1/payments/pay_ownerfixture')return Response.json({id:'pay_ownerfixture',order_id:'order_ownerfixture',amount:100,currency:'INR',status:'captured',captured:true,amount_refunded:0,refund_status:null,method:'upi',created_at:at+1});
  if(url.pathname==='/v1/orders/order_ownerfixture')return Response.json({id:'order_ownerfixture',receipt:e.reference,status:'paid',amount:100,amount_paid:100,amount_due:0,currency:'INR'});
  throw Error('Forbidden synthetic Razorpay route');
 }
 if(url.origin!=='https://graph.facebook.com'||options?.method!=='GET'||options.redirect!=='error'||options.headers.Authorization!=='Bearer synthetic-native-meta')throw Error('Nonfixture provider call denied');
 if(url.pathname.endsWith('/phone_numbers')&&url.searchParams.get('fields')==='id')return Response.json({data:[{id:'999000111'}]});
 if(url.pathname.endsWith('/payment_configuration')&&url.searchParams.get('configuration_name')==='wellwith_razorpay')return Response.json({data:[{configuration_name:'wellwith_razorpay',provider_name:'Razorpay',status:'Active',provider_mid:'private-fixture'}]});
 if(url.pathname.endsWith('/message_templates')&&url.searchParams.get('name')==='wellwith_order_payment_v1'&&url.searchParams.get('fields')==='name,status,category,sub_category,language,components')return Response.json({data:[{name:'wellwith_order_payment_v1',status:'APPROVED',category:'UTILITY',sub_category:'ORDER_DETAILS',language:'en',components:[{type:'BODY',text:'private-fixture text'},{type:'BUTTONS',buttons:[{type:'PAYMENT_REQUEST',text:'Review and Pay'}]}]}]});
 throw Error('Unexpected provider route');
};
const {checkWhatsAppPaymentConfiguration,sendApprovedWhatsAppTemplate,manageWhatsAppPulpCampaignOffer,dispatchWhatsAppPaymentLink,razorpayCustomerWebhook,manageWhatsAppOwnerPaymentLinkVerification}=require('../lib/index.js');
module.exports={checkWhatsAppPaymentConfiguration,sendApprovedWhatsAppTemplate,manageWhatsAppPulpCampaignOffer,dispatchWhatsAppPaymentLink,razorpayCustomerWebhook,manageWhatsAppOwnerPaymentLinkVerification};
JS
printf '%s\n' 'WHATSAPP_PHONE_NUMBER_ID=999000111' 'WHATSAPP_ACCESS_TOKEN=synthetic-native-meta' 'RAZORPAY_KEY_ID=rzp_live_synthetic' 'RAZORPAY_KEY_SECRET=synthetic-key' 'RAZORPAY_WEBHOOK_SECRET=synthetic-webhook' > "$fixture/.secret.local"
printf '{"functions":{"source":"%s","runtime":"nodejs22"},"firestore":{"rules":"firestore.rules","indexes":"firestore.indexes.json"},"emulators":{"auth":{"host":"127.0.0.1","port":9099},"firestore":{"host":"127.0.0.1","port":8080},"functions":{"host":"127.0.0.1","port":5001},"ui":{"enabled":false},"singleProjectMode":true}}\n' "$fixture" > "$config"
FUNCTIONS_DISCOVERY_TIMEOUT=120 firebase emulators:exec --config "$config" --project demo-wa-native-payment --only auth,firestore,functions 'GCLOUD_PROJECT=demo-wa-native-payment node functions/test/whatsappNativePaymentReadiness.transport.mjs'
