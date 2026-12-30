import {readAutomationControl,automationEventAllowed,recheckAutomationBeforeProvider} from './conversationAutomationControl.js';
/** One-use owner-authorized INR 1 WhatsApp automation. No ordinary order,
 * stock, invoice, marketing, or customer writes. Existing owner verification
 * singleton and signed Razorpay capture remain the only payment records. */
import {randomBytes} from 'node:crypto';
import {getApps,getApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,FieldValue,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {onDocumentCreated} from 'firebase-functions/v2/firestore';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {hash,millis,revision,validHash} from './paymentLinkQuote.js';
import {parseOwnerVerificationLink,parseRecoveredOwnerVerificationLink,razorpayOwnerVerificationProvider,safePaymentLinkUrl,type LinkExpected} from './paymentLinkProvider.js';

export const OWNER_WHATSAPP_INR1_PILOT_ENABLED=true;
const pilotPath='whatsappOwnerVerificationPilot/one-live-inr-v1',singleton='whatsappOwnerPaymentVerifications/one-live-inr-v1',outbox='whatsappOwnerVerificationPilotOutbox';
const token=defineSecret('WHATSAPP_ACCESS_TOKEN'),line=defineSecret('WHATSAPP_PHONE_NUMBER_ID'),key=defineSecret('RAZORPAY_KEY_ID'),secret=defineSecret('RAZORPAY_KEY_SECRET');
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m);};
const mobile=(v:unknown)=>{if(typeof v!=='string'||!/^[+0-9 ()-]+$/.test(v.trim()))return '';let n=v.replace(/\D/g,'');if(n.length===12&&n.startsWith('91'))n=n.slice(2);if(n.length===11&&n.startsWith('0'))n=n.slice(1);return /^[6-9]\d{9}$/.test(n)?'91'+n:'';};
const numeric=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,63}$/.test(v);
const wamid=(v:unknown):v is string=>typeof v==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(v);
const keyBinding=(v:string)=>{if(!/^rzp_live_[A-Za-z0-9]{4,80}$/.test(v))return fail('Live owner verification credentials unavailable.');return hash('owner-inr1-key-v1:'+v);};
const noncePattern=/^[a-f0-9]{32}$/;
const keywordPrefix='WW OWNER INR1 TEST ';
const buttonPrefix='ww_owner_inr1_confirm_';
type Provider=ReturnType<typeof razorpayOwnerVerificationProvider>;
type Stage='confirm'|'pay';
type BindingKind='primary_phone'|'legacy_mobile'|'auth_phone'|'private_pairing';
type PilotRecord={schema:1,bindingKind?:BindingKind,actorUid:string,actorRevision:string,targetUid:string,targetRevision:string,recipient:string,accountId:string,phoneNumberId:string,conversationId:string,nonce:string,armedAtMs:number,expiresAtMs:number,state:string,keywordMessageId?:string,keywordAtMs?:number,confirmWamid?:string,confirmMessageId?:string,confirmAtMs?:number,reference?:string};
type SignedInput={accountId:unknown,phoneNumberId:string,waId:string,conversationId:string,messageId:string,wamid:string,message:Record<string,any>,atMs:number,now:number};
const demoOnly=(db:Firestore)=>{const a=getApps().find(x=>x.name==='owner-auto-pilot-test'&&x.options.projectId==='demo-wa-owner-auto-pilot');if(!a||getFirestore(a)!==db||process.env.GCLOUD_PROJECT!=='demo-wa-owner-auto-pilot'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18495')return fail('Only isolated synthetic pilot rehearsal is permitted.');};
const gate=(db:Firestore,demo:boolean)=>{if(demo){demoOnly(db);return true;}return OWNER_WHATSAPP_INR1_PILOT_ENABLED;};
const eligible=(x:any)=>x?.status==='active'&&x?.role==='super_admin';
const absent=(v:unknown)=>v===undefined||v===null||typeof v==='string'&&!v.trim();
async function actorProof(db:Firestore,tx:Transaction,uid:string){const a=await tx.get(db.doc('users/'+uid));if(!eligible(a.data()))throw new HttpsError('permission-denied','Only an active Super Admin may arm the owner test.');return a;}
/** Only the authenticated actor can pair the one-use pilot. An absent staff
 * phone is not an identity claim: signed private keyword and contextual
 * confirmation prove possession before any payment. No profile mutation. */
async function uniqueTarget(db:Firestore,tx:Transaction,actor:Awaited<ReturnType<typeof actorProof>>,recipient:string,demo:boolean):Promise<BindingKind>{
 const rows=await tx.get(db.collection('users').select('phone','mobile','role','status').limit(1001));if(rows.size>1000)return fail('Owner phone uniqueness needs review.');
 if(rows.docs.some(d=>d.id!==actor.id&&[mobile(d.data().phone),mobile(d.data().mobile)].includes(recipient)))return fail('Owner phone belongs to another staff profile.');
 const profile=actor.data(),primary=profile?.phone,legacy=profile?.mobile;
 if(!absent(primary)){if(mobile(primary)!==recipient||!absent(legacy)&&mobile(legacy)!==recipient)return fail('Exact active Super Admin own phone required.');return 'primary_phone';}
 if(!absent(legacy)){if(mobile(legacy)!==recipient)return fail('Exact active Super Admin own phone required.');return 'legacy_mobile';}
 // Email/password staff accounts need not have a mobile in Authentication.
 // Current actor must exist and be enabled. Any canonical Auth conflict
 // blocks pairing, including a different Auth UID already owning the number.
 const auth=getAuth(demo?getApp('owner-auto-pilot-test'):undefined);
 let user:Awaited<ReturnType<typeof auth.getUser>>;
 try{user=await auth.getUser(actor.id);}catch{return fail('Owner Authentication identity needs review.');}
 if(user.uid!==actor.id||user.disabled)return fail('Owner Authentication identity needs review.');
 if(!absent(user.phoneNumber)&&user.phoneNumber!=='+'+recipient)return fail('Owner Authentication phone conflicts with the test recipient.');
 if(user.providerData.some(x=>!absent(x.phoneNumber)&&x.phoneNumber!=='+'+recipient))return fail('Owner Authentication phone conflicts with the test recipient.');
 let linked:Awaited<ReturnType<typeof auth.getUser>>|undefined;
 try{linked=await auth.getUserByPhoneNumber('+'+recipient);}catch(e){if((e as {code?:string})?.code!=='auth/user-not-found')return fail('Owner Authentication identity needs review.');}
 if(linked&&(linked.uid!==actor.id||linked.disabled))return fail('Owner Authentication phone conflicts with the test recipient.');
 if(user.phoneNumber==='+'+recipient&&linked?.uid!==actor.id)return fail('Owner Authentication identity needs review.');
 return user.phoneNumber==='+'+recipient&&user.providerData.some(x=>x.providerId==='phone'&&x.phoneNumber==='+'+recipient)?'auth_phone':'private_pairing';
}
async function currentSource(db:Firestore,tx:Transaction,p:{recipient:string,phoneNumberId:string,conversationId:string},sourceId:string|undefined,atMs:number|undefined,now:number,requireMarker:boolean,maxAgeMs=10*60000){
 const path='whatsappConversations/'+p.conversationId,c=(await tx.get(db.doc(path))).data(),last=millis(c?.lastInboundAt);
 if(!c||c.waId!==p.recipient||c.phoneNumberId!==p.phoneNumberId||p.conversationId!==hash(p.phoneNumberId+':'+p.recipient)||last===null||last>now||now-last>maxAgeMs||(maxAgeMs===86400000&&now-last>=maxAgeMs)||(atMs!==undefined&&last!==atMs))return null;
 const rows=await tx.get(db.collection(path+'/messages').where('messageAt','>=',c.lastInboundAt).limit(20)),inbounds=rows.docs.filter(d=>d.data().direction==='inbound');if(rows.size>=20||inbounds.length!==1)return null;
 const d=inbounds[0],m=d.data();if((sourceId!==undefined&&d.id!==sourceId)||millis(m.messageAt)!==last||m.waId!==p.recipient||m.phoneNumberId!==p.phoneNumberId||!wamid(m.wamid)||hash(p.phoneNumberId+':'+m.wamid)!==d.id||(requireMarker&&m.ownerPaymentPilotEvidenceId!==d.id))return null;
 return {messageId:d.id,atMs:last};
}
function publicPilot(p:PilotRecord|undefined,record:any,now=Date.now()){
 return {state:p?.state??'not_armed',verificationState:record?.state??'not_created',amountPaise:100,currency:'INR',notSale:true,orderCollectionEnabled:false,profileLast4:p?.recipient?.slice(-4)??null,...(p?.state==='armed'?{expiresAtMs:p.expiresAtMs,...(p.expiresAtMs>=now?{keyword:keywordPrefix+p.nonce}:{})}:{})};
}
export async function armOwnerPaymentPilot(db:Firestore,uid:string,recipientInput:string,accountId:string,phoneNumberId:string,confirmed:boolean,now:number,demo=false){
 if(!gate(db,demo))return fail('Owner WhatsApp test is not enabled.');const recipient=mobile(recipientInput);if(!recipient||!numeric(accountId)||!numeric(phoneNumberId)||confirmed!==true||!Number.isSafeInteger(now))return fail('Confirm the exact Super Admin own-phone INR 1 test.');
 return db.runTransaction(async tx=>{const actor=await actorProof(db,tx,uid),bindingKind=await uniqueTarget(db,tx,actor,recipient,demo),[current,existing]=await Promise.all([tx.get(db.doc(pilotPath)),tx.get(db.doc(singleton))]);if(existing.exists)return fail('The single INR 1 verification is already reserved; review its status.');const old=current.data() as PilotRecord|undefined;
  if(old){if(old.actorUid===uid&&old.recipient===recipient&&old.accountId===accountId&&old.phoneNumberId===phoneNumberId&&old.state==='armed'&&old.expiresAtMs>=now&&old.actorRevision===revision(actor)&&old.targetUid===uid&&old.targetRevision===revision(actor)&&(old.bindingKind??'primary_phone')===bindingKind)return publicPilot(old,undefined,now);return fail('The single WhatsApp test is already armed or used; review its status.');}
  const conversationId=hash(phoneNumberId+':'+recipient);if(!await currentSource(db,tx,{recipient,phoneNumberId,conversationId},undefined,undefined,now,false,86400000))return fail('A signed inbound within the service window from the exact Super Admin own phone is required.');
  const p:PilotRecord={schema:1,bindingKind,actorUid:uid,actorRevision:revision(actor),targetUid:uid,targetRevision:revision(actor),recipient,accountId,phoneNumberId,conversationId,nonce:randomBytes(16).toString('hex'),armedAtMs:now,expiresAtMs:now+30*60000,state:'armed'};tx.create(db.doc(pilotPath),{...p,createdAt:FieldValue.serverTimestamp()});return publicPilot(p,undefined,now);
 });
}
export async function readOwnerPaymentPilot(db:Firestore,uid:string){
 return db.runTransaction(async tx=>{await actorProof(db,tx,uid);const [pilot,record]=await Promise.all([tx.get(db.doc(pilotPath)),tx.get(db.doc(singleton))]),p=pilot.data() as PilotRecord|undefined,r=record.data();if(p&&p.actorUid!==uid||r&&r.uid!==uid)throw new HttpsError('permission-denied','This test belongs to a different Super Admin.');return publicPilot(p,r);},{readOnly:true});
}
function inboundKind(i:SignedInput){const m=i.message;if(m?.type==='text'&&typeof m.text?.body==='string'&&m.text.body.startsWith(keywordPrefix))return 'keyword';if(m?.type==='interactive'&&m.interactive?.type==='button_reply'&&typeof m.interactive.button_reply?.id==='string'&&m.interactive.button_reply.id.startsWith(buttonPrefix))return 'button';return null;}
/** Only called inside the authenticated signed Meta webhook transaction. No
 * lookup for unrelated messages; only exact armed scope is accepted. */
export async function inspectOwnerPaymentPilotInbound(db:Firestore,tx:Transaction,i:SignedInput,demo=false){
 if(!gate(db,demo))return null;const kind=inboundKind(i);if(!kind)return null;
 const [snap,record]=await Promise.all([tx.get(db.doc(pilotPath)),tx.get(db.doc(singleton))]),p=snap.data() as PilotRecord|undefined;if(!Number.isSafeInteger(Number(i.message.timestamp))||Number(i.message.timestamp)*1000!==i.atMs||!p||p.schema!==1||!noncePattern.test(p.nonce)||i.accountId!==p.accountId||i.phoneNumberId!==p.phoneNumberId||i.waId!==p.recipient||i.conversationId!==p.conversationId||i.conversationId!==hash(i.phoneNumberId+':'+i.waId)||!wamid(i.wamid)||i.messageId!==hash(i.phoneNumberId+':'+i.wamid)||!Number.isSafeInteger(i.atMs))return null;
 // Even a replay/wrong context of the exact private challenge remains a test
 // message, never a new CRM lead. Other numbers/keywords remain ordinary.
 if(kind==='keyword'?i.message.text.body!==keywordPrefix+p.nonce:i.message.interactive.button_reply.id!==buttonPrefix+p.nonce)return null;
 const ignored={stage:'ignored' as const,messageId:i.messageId,atMs:i.atMs,nonce:p.nonce};if(record.exists||i.atMs<Math.floor(p.armedAtMs/1000)*1000||i.atMs>i.now||i.now-i.atMs>5*60000||p.expiresAtMs<i.now)return ignored;
 if(kind==='keyword'){if(p.state!=='armed')return ignored;return {stage:'confirm' as const,messageId:i.messageId,atMs:i.atMs,nonce:p.nonce};}
 if(p.state!=='confirm_sent'||!wamid(p.confirmWamid)||i.message.context?.id!==p.confirmWamid||i.atMs<(p.keywordAtMs??Infinity))return ignored;
 return {stage:'pay' as const,messageId:i.messageId,atMs:i.atMs,nonce:p.nonce};
}
export function writeOwnerPaymentPilotInbound(db:Firestore,tx:Transaction,p:NonNullable<Awaited<ReturnType<typeof inspectOwnerPaymentPilotInbound>>>){
 if(p.stage==='ignored')return;
 const state=p.stage==='confirm'?{state:'confirm_queued',keywordMessageId:p.messageId,keywordAtMs:p.atMs}:{state:'payment_queued',confirmMessageId:p.messageId,confirmAtMs:p.atMs};
 tx.update(db.doc(pilotPath),{...state,updatedAt:FieldValue.serverTimestamp()});tx.create(db.doc(outbox+'/'+hash('owner-inr1:'+p.nonce+':'+p.stage)),{schema:1,stage:p.stage,nonce:p.nonce,messageId:p.messageId,createdAt:FieldValue.serverTimestamp()});
}
async function currentPilot(db:Firestore,tx:Transaction,p:PilotRecord,stage:Stage,now:number,expectedLine:string,demo:boolean){
 if(p.actorUid!==p.targetUid||p.actorRevision!==p.targetRevision||p.phoneNumberId!==expectedLine||p.expiresAtMs<now||!numeric(p.phoneNumberId))return false;
 let a,bindingKind;try{a=await actorProof(db,tx,p.actorUid);if(revision(a)!==p.actorRevision)return false;bindingKind=await uniqueTarget(db,tx,a,p.recipient,demo);}catch(e){if(e instanceof HttpsError&&['failed-precondition','permission-denied'].includes(e.code))return false;throw e;}if(bindingKind!==(p.bindingKind??'primary_phone'))return false;
 const id=stage==='confirm'?p.keywordMessageId:p.confirmMessageId,at=stage==='confirm'?p.keywordAtMs:p.confirmAtMs;if(!validHash(id)||typeof at!=='number')return false;
 return automationEventAllowed(await readAutomationControl(db,tx,p.conversationId),at,stage==='pay'?p.keywordAtMs??0:undefined)&&!!await currentSource(db,tx,p,id,at,now,true);
}
type Sender=(p:PilotRecord,stage:Stage,url?:string)=>Promise<string>;
async function saveSent(db:Firestore,p:PilotRecord,stage:Stage,id:string|null,now:number){
 const state=stage==='confirm'?'confirm_send_reserved':'pay_send_reserved',sent=stage==='confirm'?'confirm_sent':'pay_sent',unknown=stage==='confirm'?'confirm_send_unknown':'pay_send_unknown';
 await db.runTransaction(async tx=>{const ref=db.doc(pilotPath),current=(await tx.get(ref)).data();if(current?.nonce!==p.nonce||current.state!==state)return;const messageRef=id&&wamid(id)?db.doc('whatsappConversations/'+p.conversationId+'/messages/'+hash(p.phoneNumberId+':'+id)):null,existing=messageRef?await tx.get(messageRef):null;tx.update(ref,{state:id?sent:unknown,...(stage==='confirm'&&id?{confirmWamid:id}:stage==='pay'&&id?{payWamidHash:hash(id)}:{}),updatedAt:FieldValue.serverTimestamp()});if(messageRef&&!existing?.exists)tx.create(messageRef,{wamid:id,direction:'outbound',type:'interactive',content:{text:stage==='confirm'?'Owner verification: Confirm real INR 1 (no product order).':'Owner verification: Pay Now INR 1 (no product order).'},status:'sent',phoneNumberId:p.phoneNumberId,waId:p.recipient,ownerPaymentPilotEvidenceId:messageRef.id,messageAt:Timestamp.fromMillis(now),createdAt:FieldValue.serverTimestamp()});});
}
export async function dispatchOwnerPaymentPilot(db:Firestore,outboxId:string,expectedLine:string,keyId:string,provider:Provider|undefined,send:Sender,clock:()=>number=Date.now,demo=false){
 if(!gate(db,demo)||!validHash(outboxId))return 'disabled';const event=(await db.doc(outbox+'/'+outboxId).get()).data();if(!event||event.schema!==1||!noncePattern.test(event.nonce)||!['confirm','pay'].includes(event.stage)||outboxId!==hash('owner-inr1:'+event.nonce+':'+event.stage))return 'ignored';
 const stage=event.stage as Stage,ref=db.doc(pilotPath),payment=db.doc(singleton);
 if(stage==='confirm'){
  const p=await db.runTransaction(async tx=>{const [snap,record]=await Promise.all([tx.get(ref),tx.get(payment)]),p=snap.data() as PilotRecord|undefined;if(!p||record.exists||p.nonce!==event.nonce||p.state!=='confirm_queued'||p.keywordMessageId!==event.messageId||!await currentPilot(db,tx,p,'confirm',clock(),expectedLine,demo))return null;const automation=await readAutomationControl(db,tx,p.conversationId);tx.update(ref,{state:'confirm_send_reserved',automationClaimRevision:automation.revision,updatedAt:FieldValue.serverTimestamp()});return {...p,automationRevision:automation.revision};});
  if(!p)return 'held';if(!await recheckAutomationBeforeProvider(db,p.conversationId,p.automationRevision,p.keywordAtMs)){await db.runTransaction(async tx=>{const r=await tx.get(ref);if(r.get('nonce')===p.nonce&&r.get('state')==='confirm_send_reserved')tx.update(ref,{state:'confirm_send_held',updatedAt:FieldValue.serverTimestamp()});});return 'held';}let id:string|null=null;try{const x=await send(p,'confirm');if(wamid(x))id=x;}catch{/* never repeat unknown send */}await saveSent(db,p,'confirm',id,clock());return id?'confirm_sent':'confirm_send_unknown';
 }
 if(!provider)return 'held';const keyBindingDigest=keyBinding(keyId);
 const reservation=await db.runTransaction(async tx=>{const [snap,record]=await Promise.all([tx.get(ref),tx.get(payment)]),p=snap.data() as PilotRecord|undefined,d=record.data();if(!p||p.nonce!==event.nonce||p.confirmMessageId!==event.messageId||!['payment_queued','create_reserved','create_unknown','link_created'].includes(p.state)||!await currentPilot(db,tx,p,'pay',clock(),expectedLine,demo))return null;
  const automation=await readAutomationControl(db,tx,p.conversationId);
  if(d){if(d.kind!=='owner_live_payment_verification'||d.pilotNonce!==p.nonce||d.uid!==p.actorUid||d.keyBindingDigest!==keyBindingDigest||d.reference!==p.reference||d.amountPaise!==100||d.notSale!==true||!['create_reserved','create_unknown','link_created'].includes(d.state))return null;return {p,expected:d.expected as LinkExpected,mode:d.state==='link_created'?'existing':'recover',automationRevision:automation.revision};}
  if(p.state!=='payment_queued')return null;const now=clock(),reference='wwt_'+hash(JSON.stringify(['owner-whatsapp-inr1-v1',p.actorUid,p.targetUid,p.accountId,p.phoneNumberId,p.nonce,p.confirmMessageId])).slice(0,30),reviewToken=hash(JSON.stringify(['owner-whatsapp-inr1-review-v1',p.actorUid,p.targetUid,p.actorRevision,p.targetRevision,p.accountId,p.phoneNumberId,p.conversationId,p.nonce,p.confirmMessageId,reference,keyBindingDigest,100,'INR'])),expected:LinkExpected={reference,totalPaise:100,createdAtMs:now,expiresAtMs:Math.floor(now/1000)*1000+30*60000};
  tx.create(payment,{schema:1,kind:'owner_live_payment_verification',reference,uid:p.actorUid,ownerRevision:p.actorRevision,reviewToken,keyBindingDigest,expected,state:'create_reserved',currency:'INR',amountPaise:100,notSale:true,pilotNonce:p.nonce,createdAt:FieldValue.serverTimestamp()});tx.update(ref,{state:'create_reserved',reference,updatedAt:FieldValue.serverTimestamp()});return {p:{...p,reference},expected,mode:'create',automationRevision:automation.revision};
 });
 if(!reservation)return 'held';
 if(reservation.mode==='create'&&!await recheckAutomationBeforeProvider(db,reservation.p.conversationId,reservation.automationRevision,reservation.p.confirmAtMs)){await db.runTransaction(async tx=>{const [r,p]=await Promise.all([tx.get(ref),tx.get(payment)]);if(r.get('nonce')===event.nonce&&r.get('state')==='create_reserved'&&p.get('pilotNonce')===event.nonce&&p.get('state')==='create_reserved'){tx.update(ref,{state:'create_held',updatedAt:FieldValue.serverTimestamp()});tx.update(payment,{state:'create_held',updatedAt:FieldValue.serverTimestamp()});}});return 'held';}
 if(reservation.mode!=='existing'){let link:ReturnType<typeof parseOwnerVerificationLink>=null;try{link=reservation.mode==='create'?parseOwnerVerificationLink(reservation.expected,await provider.create(reservation.expected)):parseRecoveredOwnerVerificationLink(reservation.expected,await provider.recover(reservation.expected.reference));}catch{/* recovery GET only, never another POST */}
  if(!link&&reservation.mode==='create')try{link=parseRecoveredOwnerVerificationLink(reservation.expected,await provider.recover(reservation.expected.reference));}catch{/* hold unknown */}
  await db.runTransaction(async tx=>{const [snap,record]=await Promise.all([tx.get(ref),tx.get(payment)]),p=snap.data(),d=record.data();if(!p||!d||p.nonce!==event.nonce||d.pilotNonce!==p.nonce||d.reference!==reservation.expected.reference||!['create_reserved','create_unknown'].includes(d.state)||!['create_reserved','create_unknown'].includes(p.state))return;tx.update(payment,link?{state:'link_created',linkId:link.linkId,url:link.shortUrl,expected:{...reservation.expected,linkId:link.linkId},updatedAt:FieldValue.serverTimestamp()}:{state:'create_unknown',updatedAt:FieldValue.serverTimestamp()});tx.update(ref,{state:link?'link_created':'create_unknown',updatedAt:FieldValue.serverTimestamp()});});if(!link)return 'create_unknown';
 }
 const claim=await db.runTransaction(async tx=>{const [snap,record]=await Promise.all([tx.get(ref),tx.get(payment)]),p=snap.data() as PilotRecord|undefined,d=record.data();if(!p||!d||p.nonce!==event.nonce||p.state!=='link_created'||d.state!=='link_created'||d.pilotNonce!==p.nonce||d.reference!==p.reference||!safePaymentLinkUrl(d.url)||d.expected?.expiresAtMs<=clock()||!await currentPilot(db,tx,p,'pay',clock(),expectedLine,demo))return null;const automation=await readAutomationControl(db,tx,p.conversationId);tx.update(ref,{state:'pay_send_reserved',automationClaimRevision:automation.revision,updatedAt:FieldValue.serverTimestamp()});return {p,url:d.url,automationRevision:automation.revision};});if(!claim)return 'held';
 if(!await recheckAutomationBeforeProvider(db,claim.p.conversationId,claim.automationRevision,claim.p.confirmAtMs)){await db.runTransaction(async tx=>{const r=await tx.get(ref);if(r.get('nonce')===claim.p.nonce&&r.get('state')==='pay_send_reserved')tx.update(ref,{state:'pay_send_held',updatedAt:FieldValue.serverTimestamp()});});return 'held';}
 let id:string|null=null;try{const x=await send(claim.p,'pay',claim.url);if(wamid(x))id=x;}catch{/* never repeat unknown send */}await saveSent(db,claim.p,'pay',id,clock());return id?'pay_sent':'pay_send_unknown';
}
export function ownerPilotPayload(p:Pick<PilotRecord,'recipient'|'nonce'>,stage:Stage,url?:string){
 if(!/^91[6-9]\d{9}$/.test(p.recipient)||!noncePattern.test(p.nonce))return fail('Invalid owner test recipient.');
 const base={messaging_product:'whatsapp',recipient_type:'individual',to:p.recipient,type:'interactive'};
 if(stage==='confirm')return {...base,interactive:{type:'button',body:{text:'WELLWITH owner verification: real ₹1 only. No product order or invoice. Confirm to continue.'},action:{buttons:[{type:'reply',reply:{id:buttonPrefix+p.nonce,title:'Confirm ₹1'}}]}}};
 if(stage!=='pay'||!safePaymentLinkUrl(url))return fail('Invalid owner test payment link.');return {...base,interactive:{type:'cta_url',body:{text:'WELLWITH owner verification: ₹1 only. No product order or invoice. Pay once only.'},action:{name:'cta_url',parameters:{display_text:'Pay Now',url}}}};
}
async function sendOwnerPilot(p:PilotRecord,stage:Stage,url:string|undefined,access:string,fetcher:typeof fetch=fetch){
 if(!numeric(p.phoneNumberId)||!access)throw Error('Owner pilot provider unavailable.');const response=await fetcher('https://graph.facebook.com/v27.0/'+p.phoneNumberId+'/messages',{method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify(ownerPilotPayload(p,stage,url)),redirect:'error',signal:AbortSignal.timeout(7000)});if(!response.ok||response.redirected){await response.body?.cancel().catch(()=>undefined);throw Error('Owner pilot provider unverified.');}const rd=response.body?.getReader();if(!rd)throw Error('Owner pilot provider unverified.');const parts:Uint8Array[]=[];let n=0;try{while(true){const r=await rd.read();if(r.done)break;n+=r.value.byteLength;if(n>65536)throw Error('Owner pilot provider unverified.');parts.push(r.value);}}finally{await rd.cancel().catch(()=>undefined);}const data=JSON.parse(Buffer.concat(parts).toString('utf8'));if(!Array.isArray(data?.contacts)||data.contacts.length!==1||data.contacts[0]?.wa_id!==p.recipient||!Array.isArray(data.messages)||data.messages.length!==1||!wamid(data.messages[0]?.id))throw Error('Owner pilot provider unverified.');return data.messages[0].id as string;
}
export const manageWhatsAppOwnerPaymentPilot=onCall({cors:callableCors,region:'asia-south1',serviceAccount:runtime,secrets:[line]},async req=>{if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in.');const db=getFirestore(),d=req.data,uid=req.auth.uid;await db.runTransaction(tx=>actorProof(db,tx,uid),{readOnly:true});if(!d||typeof d!=='object'||Array.isArray(d)||!['status','arm'].includes(d.action)||Object.keys(d).some(k=>!(d.action==='arm'?['action','recipient','confirmed']:['action']).includes(k)))throw new HttpsError('invalid-argument','Exact owner test inputs required.');if(d.action==='status')return {...await readOwnerPaymentPilot(db,uid),automationEnabled:OWNER_WHATSAPP_INR1_PILOT_ENABLED};if(!OWNER_WHATSAPP_INR1_PILOT_ENABLED)return fail('Owner WhatsApp test is not enabled.');return armOwnerPaymentPilot(db,uid,d.recipient,WHATSAPP_BUSINESS_ACCOUNT_ID,line.value().trim(),d.confirmed,Date.now());});
export const dispatchOwnerPaymentPilotReply=onDocumentCreated({document:outbox+'/{outboxId}',region:'asia-south1',serviceAccount:runtime,secrets:[token,line,key,secret],retry:true,timeoutSeconds:60,maxInstances:1},async event=>{if(!OWNER_WHATSAPP_INR1_PILOT_ENABLED)return;const db=getFirestore(),currentLine=line.value().trim();if(!numeric(currentLine))return;const stage=event.data?.data()?.stage;if(stage!=='confirm'&&stage!=='pay')return;const provider=stage==='pay'?razorpayOwnerVerificationProvider(key.value(),secret.value()):undefined;await dispatchOwnerPaymentPilot(db,event.params.outboxId,currentLine,stage==='pay'?key.value():'',provider,(p,s,url)=>sendOwnerPilot(p,s,url,token.value()));});

