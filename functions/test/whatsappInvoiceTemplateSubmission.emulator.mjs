import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {createInvoiceTemplateSubmissionProvider,invoiceTemplateSubmission,syntheticInvoiceTemplatePdf,INVOICE_TEMPLATE} from '../lib/whatsapp/invoiceTemplateSubmission.js';
assert.equal(process.env.GCLOUD_PROJECT,'demo-wa-invoice-template-submission');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
assert.equal(INVOICE_TEMPLATE.body,'Your WELLWITH invoice {{1}} is attached.\n\nThank you for shopping with WELLWITH!');
const db=getFirestore(initializeApp({projectId:process.env.GCLOUD_PROJECT}));
const owner='synthetic-owner',staff='synthetic-cashier',gate=db.doc('whatsappInvoiceConfig/invoiceTemplateSubmission');
const matching={id:'123',...INVOICE_TEMPLATE,status:'PENDING',category:'UTILITY',parameter_format:'POSITIONAL',components:[{type:'HEADER',format:'DOCUMENT'},{type:'BODY',text:INVOICE_TEMPLATE.body}]};
const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{'Content-Type':'application/json'}});
let rows=[],hits=[],uploadFail=false,uncertain=false,submitCalls=0;
const fetcher=async(url,options={})=>{
 const u=new URL(url),method=options.method||'GET';assert.equal(u.origin,'https://graph.facebook.com');assert.equal(options.redirect,'error');hits.push([method,u.pathname]);
 if(u.pathname.endsWith('/message_templates')&&method==='GET'){assert.equal(u.searchParams.get('name'),INVOICE_TEMPLATE.name);return json({data:rows});}
 if(u.pathname.endsWith('/uploads')){assert.equal(method,'POST');assert.equal(u.searchParams.get('file_type'),'application/pdf');assert.equal(u.searchParams.has('access_token'),false);if(uploadFail)return json({},403);return json({id:'upload:abc123?sig=demo'});}
 if(u.pathname.includes('/upload:')){assert.equal(options.headers.Authorization,'OAuth synthetic-token');assert.equal(options.headers.file_offset,'0');assert.match(Buffer.from(options.body).toString('ascii',0,5),/%PDF-/);return json({h:'synthetic-handle'});}
 if(u.pathname.endsWith('/message_templates')&&method==='POST'){submitCalls++;const body=JSON.parse(options.body);assert.equal(body.category,'UTILITY');assert.equal(body.parameter_format,'POSITIONAL');assert.deepEqual(body.components,[{type:'HEADER',format:'DOCUMENT',example:{header_handle:['synthetic-handle']}},{type:'BODY',text:INVOICE_TEMPLATE.body,example:{body_text:[['INV-SAMPLE-001']]}}]);if(uncertain)throw Error('mock network timeout');rows=[matching];return json({id:'123'});}
 assert.fail('Unexpected provider endpoint: '+u.pathname);
};
const provider=createInvoiceTemplateSubmissionProvider('synthetic-token',fetcher);
try{
 await db.doc('users/'+owner).set({role:'owner',status:'active'});await db.doc('users/'+staff).set({role:'cashier',status:'active'});
 const pdf=await syntheticInvoiceTemplatePdf();assert.ok(pdf.length>100&&pdf.subarray(0,5).toString()==='%PDF-');
 await assert.rejects(()=>invoiceTemplateSubmission(db,staff,true,provider),/Only active Owner/);assert.equal(hits.length,0);
 assert.equal((await invoiceTemplateSubmission(db,owner,false,provider)).state,'not_submitted');assert.equal(submitCalls,0);assert.equal((await gate.get()).exists,false);
 uploadFail=true;assert.equal((await invoiceTemplateSubmission(db,owner,true,provider)).state,'upload_failed');assert.equal(submitCalls,0);
 uploadFail=false;const pair=await Promise.all([invoiceTemplateSubmission(db,owner,true,provider),invoiceTemplateSubmission(db,owner,true,provider)]);assert.ok(pair.some(x=>x.state==='pending'));assert.equal(submitCalls,1);
 assert.equal((await invoiceTemplateSubmission(db,owner,true,provider)).state,'pending');assert.equal(submitCalls,1);
 rows=[{...matching,status:'APPROVED'}];assert.equal((await invoiceTemplateSubmission(db,owner,false,provider)).state,'approved');
 rows=[{...matching,status:'REJECTED'}];assert.equal((await invoiceTemplateSubmission(db,owner,true,provider)).state,'rejected');
 rows=[{...matching,category:'MARKETING'}];assert.equal((await invoiceTemplateSubmission(db,owner,true,provider)).state,'review');
 // Fresh synthetic scenario: ambiguous POST permanently blocks repeated submission.
 rows=[];await gate.delete();uncertain=true;assert.equal((await invoiceTemplateSubmission(db,owner,true,provider)).state,'unconfirmed');assert.equal(submitCalls,2);
 assert.equal((await invoiceTemplateSubmission(db,owner,true,provider)).state,'unconfirmed');assert.equal(submitCalls,2);
 rows=[matching];assert.equal((await invoiceTemplateSubmission(db,owner,false,provider)).state,'pending');
 assert.equal((await db.doc('whatsappInvoiceConfig/delivery').get()).exists,false);assert.equal((await db.collection('whatsappInvoiceOutbox').get()).size,0);
 assert.equal(hits.some(([_,p])=>p.endsWith('/messages')),false);
 console.log('PASS synthetic PDF upload, exact Meta contract, authorization, concurrent submission, explicit upload retry, no duplicate after ambiguous POST, approval polling and no delivery.');
}finally{await db.terminate();}
