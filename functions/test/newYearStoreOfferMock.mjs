import fs from 'node:fs';
const original=globalThis.fetch;
if(process.env.GCLOUD_PROJECT==='demo-new-year-store-transport'&&process.env.NEW_YEAR_MOCK==='1'){
 const trace=process.env.NEW_YEAR_TRACE;const read=()=>{try{return JSON.parse(fs.readFileSync(trace,'utf8'));}catch{return [];}};
 globalThis.fetch=async(input,init)=>{const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);if(url.hostname!=='api.razorpay.com')return original(input,init);const path=url.pathname,method=init?.method??'GET';
 if(path==='/v1/orders'&&method==='POST'){const v=JSON.parse(String(init.body));const rows=read();if(rows.some(x=>x.receipt===v.receipt)||!Number.isSafeInteger(v.amount)||v.amount<70000||v.amount>3500000||v.amount%70000||v.currency!=='INR')throw Error('unexpected duplicate or amount');const order={id:rows.length?'order_synthetic2':'order_synthetic',amount:v.amount,currency:'INR',receipt:v.receipt,status:'created'};fs.writeFileSync(trace,JSON.stringify([...rows,order]));return Response.json(order);}
 const rows=read(),id=path.split('/').at(-1),o=rows.find(x=>x.id===id||x.id===id.replace('pay_','order_'));if(!o)throw Error('provider order missing');if(path.startsWith('/v1/orders/'))return Response.json(o);if(path.startsWith('/v1/payments/'))return Response.json({id,order_id:o.id,amount:o.amount,currency:'INR',status:'captured',created_at:Math.floor(Date.parse('2026-12-31T18:31:00Z')/1000),method:'upi'});throw Error('unexpected provider request');};
}
