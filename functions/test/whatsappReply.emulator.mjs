import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,createHash} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18496');
initializeApp({projectId:'demo-wa-replies'});
const db=getFirestore();
after(()=>db.terminate());
const phone='999000111',to='919999999999',name='demo_invoice_help',language='en_IN';
Object.assign(process.env,{WHATSAPP_APP_SECRET:'fixture',WHATSAPP_PHONE_NUMBER_ID:phone,WHATSAPP_ACCESS_TOKEN:'fixture'});
const {WHATSAPP_BUSINESS_ACCOUNT_ID:account}=await import('../lib/whatsapp/templateSync.js');
const {sendApprovedWhatsAppTemplate}=await import('../lib/whatsapp/inbox.js');
const {whatsappWebhook}=await import('../lib/whatsapp/webhook.js');
const key=id=>createHash('sha256').update(phone+':'+id).digest('hex');
const messages=db.collection('whatsappConversations').doc(key(to)).collection('messages');
const read=async id=>(await messages.doc(key(id)).get()).data();
let i=0;
const next=()=>'wamid.demo'+ ++i;
async function webhook(message,waba=account,secret='fixture'){
  const rawBody=Buffer.from(JSON.stringify({object:'whatsapp_business_account',entry:[{id:waba,changes:[
    {field:'messages',value:{metadata:{phone_number_id:phone},messages:[message]}}]}]}));
  const signature='sha256='+createHmac('sha256',secret).update(rawBody).digest('hex');
  let code;
  await whatsappWebhook({method:'POST',rawBody,get:h=>h==='x-hub-signature-256'?signature:''},
    {status(n){code=n;return this},send(){}});
  return code;
}
test('mocked send and signed webhook pin the exact origin and consume it only once',async t=>{
  await db.doc('users/staff').set({role:'marketing',status:'active'});
  let sent,lang,posts=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(init.method!=='POST')return Response.json({data:[{name,id:'demo-v1',status:'APPROVED',language:lang,
      components:[{type:'BODY',text:'Synthetic'},{type:'BUTTONS',buttons:[{type:'QUICK_REPLY',text:'Help'}]}]}]});
    posts++;
    sent=JSON.parse(init.body).template;
    return Response.json({messages:[{id:next()}]});
  });
  async function send(l=language){
    lang=l;
    return (await sendApprovedWhatsAppTemplate.run({auth:{uid:'staff'},data:{to,name,language:l,payload:'ignored'}})).wamid;
  }
  const legacy=await send('en');
  assert.equal(sent.components,undefined);
  const id=await send();
  const payload=sent.components[0].parameters[0].payload;
  assert.notEqual(payload,'ignored');
  const o=await read(id);
  assert.equal(o.replyOrigin.payload,payload);
  assert.deepEqual(o.content.templateSnapshot.buttonLabels,['Help']);
  const other=await send();
  assert.notEqual(sent.components[0].parameters[0].payload,payload);
  const reply={from:to,type:'button',button:{text:'Different label',payload},context:{id},
    timestamp:String(Math.floor(Date.now()/1000)),id:next()};
  assert.equal(await webhook(reply,account,'invalid'),401);
  assert.equal(await read(reply.id),undefined);
  for(const patch of [{context:null},{context:{id:legacy}},{context:{id:other}},{context:{id:next()}},
    {button:{text:'Help',payload:payload+' '}},{type:'interactive'},{timestamp:'0'}, {from:'918888888888'}]){
    const m={...reply,...patch,id:next()};
    assert.equal(await webhook(m),200);
    assert.equal((await read(m.id))?.replyPreview,undefined);
  }
  const wrong={...reply,id:next()};
  assert.equal(await webhook(wrong,'wrong'),200);
  assert.equal((await read(wrong.id)).replyPreview,undefined);
  await messages.doc(key(id)).update({'content.language':'en'});
  const mismatch={...reply,id:next()};
  assert.equal(await webhook(mismatch),200);
  assert.equal((await read(mismatch.id)).replyPreview,undefined);
  await messages.doc(key(id)).update({'content.language':language});
  assert.equal(await webhook(reply),200);
  assert.equal(await webhook(reply),200);
  const replay={...reply,id:next()};
  assert.equal(await webhook(replay),200);
  assert.equal((await read(replay.id)).replyPreview,undefined);
  assert.equal((await read(id)).replyClaim,key(reply.id));
  const saved=await read(reply.id);
  assert.deepEqual(saved.replyPreview,{contextWamid:id,name,language,templateId:'demo-v1',index:0,mode:'preview',team:'support'});
  assert.equal(saved.content.text,'Different label');
  assert.equal(posts,3);
});
