import fs from 'node:fs';
const original=globalThis.fetch;
if(process.env.GCLOUD_PROJECT==='demo-new-year-store-transport'&&process.env.NEW_YEAR_MOCK==='1'){
 const trace=process.env.NEW_YEAR_TRACE;const read=()=>{try{return JSON.parse(fs.readFileSync(trace,'utf8'));}catch{return null;}};
 globalThis.fetch=async(input,init)=>{const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);if(url.hostname!=='api.razorpay.com')return original(input,init);const path=url.pathname,method=init?.method??'GET';
 if(path==='/v1/orders'&&method==='POST'){const v=JSON.parse(String(init.body));if(read()||v.amount!==70000||v.currency!=='INR')throw Error('unexpected duplicate or amount');const order={id:'order_synthetic',amount:70000,currency:'INR',receipt:v.receipt,status:'created'};fs.writeFileSync(trace,JSON.stringify(order));return Response.json(order);}
 const o=read();if(!o)throw Error('provider order missing');if(path==='/v1/orders/order_synthetic')return Response.json(o);if(path==='/v1/payments/pay_synthetic')return Response.json({id:'pay_synthetic',order_id:o.id,amount:70000,currency:'INR',status:'captured',created_at:Math.floor(Date.parse('2026-12-31T18:31:00Z')/1000),method:'upi'});throw Error('unexpected provider request');};
}
