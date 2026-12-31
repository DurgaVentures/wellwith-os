import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {getStorage} from 'firebase-admin/storage';
const project='demo-whatsapp-video-upload';assert.equal(process.env.GCLOUD_PROJECT,project);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');assert.match(process.env.FIREBASE_STORAGE_EMULATOR_HOST??'',/^(http:\/\/)?127\.0\.0\.1:9199$/);
const app=initializeApp({projectId:project,storageBucket:project+'.appspot.com'}),db=getFirestore(app),auth=getAuth(app),bucket=getStorage(app).bucket();
const fixture=Buffer.alloc(16*1024*1024);fixture.writeUInt32BE(24,0);fixture.write('ftypisom',4);fixture.writeUInt32BE(0,12);fixture.write('isommp42',16);fixture.writeUInt32BE(fixture.length-24,24);fixture.write('mdat',28); // bounded synthetic ISO BMFF envelope, not playable media.
const data={action:'uploadVideo',requestId:randomUUID(),name:'synthetic-product.mp4',mimeType:'video/mp4',base64:fixture.toString('base64'),category:'Product Demo'};
async function token(uid,profileRole,claimRole,status='active'){
 await auth.createUser({uid,email:uid+'@example.test',password:'Synthetic123!'});
 await db.doc('users/'+uid).set({role:profileRole,status,displayName:'Synthetic'});
 await auth.setCustomUserClaims(uid,{role:claimRole});
 const custom=await auth.createCustomToken(uid,{role:claimRole});
 const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});
 const {idToken}=await r.json();assert.ok(r.ok&&idToken);assert.equal((await auth.verifyIdToken(idToken)).role,claimRole);return idToken;
}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const body=JSON.stringify({data});assert.ok(Buffer.byteLength(body)<32_000_000);const r=await fetch('http://127.0.0.1:5001/'+project+'/asia-south1/manageWhatsAppMedia',{method:'POST',headers,body});return{ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false,JSON.stringify(r.body));assert.equal(r.body.error?.status,code,JSON.stringify(r.body));}
try {
 const owner='owner-'+randomUUID(),t=await token(owner,'owner','owner'),cashier=await token('cashier-'+randomUUID(),'cashier','cashier'),mismatch=await token('mismatch-'+randomUUID(),'owner','manager'),inactive=await token('inactive-'+randomUUID(),'owner','owner','inactive');
 const tiny={...data,base64:fixture.subarray(0,40).toString('base64')};
 deny(await call(tiny),'UNAUTHENTICATED');deny(await call(tiny,cashier),'PERMISSION_DENIED');deny(await call(tiny,mismatch),'PERMISSION_DENIED');deny(await call(tiny,inactive),'PERMISSION_DENIED');
 for(const bad of [{...tiny,mimeType:'image/png'},{...tiny,name:'bad.3gp'},{...tiny,base64:Buffer.from('fake video').toString('base64')},{...tiny,storagePath:'whatsappMedia/other/a.mp4'},{...tiny,category:''},{...tiny,base64:Buffer.alloc(16*1024*1024+1).toString('base64')}])deny(await call(bad,t),'INVALID_ARGUMENT');
 assert.equal((await db.collection('whatsappMedia').get()).size,0);
 const a=await call(data,t);assert.ok(a.ok,JSON.stringify(a.body));const id=a.body.result.id;assert.match(id,/^[a-f0-9]{64}$/);assert.equal(a.body.result.duplicate,false);
 const d=(await db.doc('whatsappMedia/'+id).get()).data();assert.equal(d.uploadedBy,owner);assert.equal(d.type,'video');assert.equal(d.mimeType,'video/mp4');assert.equal(d.name,data.name);assert.equal(d.category,data.category);assert.equal(d.size,fixture.length);assert.equal(d.sha256,createHash('sha256').update(fixture).digest('hex'));assert.equal(d.storagePath,'whatsappMedia/'+owner+'/'+id+'.mp4');
 const [bytes]=await bucket.file(d.storagePath).download();assert.deepEqual(bytes,fixture);const [metadata]=await bucket.file(d.storagePath).getMetadata();assert.equal(String(metadata.generation),d.storageGeneration);assert.equal(metadata.contentType,'video/mp4');
 const replay=await call(data,t);assert.ok(replay.ok,JSON.stringify(replay.body));assert.equal(replay.body.result.id,id);assert.equal(replay.body.result.duplicate,true);
 deny(await call({...tiny,requestId:data.requestId},t),'ALREADY_EXISTS');deny(await call({...data,name:'other.mp4'},t),'ALREADY_EXISTS');
 const list=await call({action:'list'},t);assert.ok(list.ok);assert.equal(list.body.result.media.length,1);assert.equal(list.body.result.media[0].mimeType,'video/mp4');assert.ok(!JSON.stringify(list).includes(d.storagePath));
 for(const name of ['whatsappConversations','whatsappBroadcastAttempts'])assert.equal((await db.collection(name).get()).size,0);
 console.log('PASS actual authenticated callable: full 16 MiB MP4/22.37 MB JSON, immutable bytes and generation, role/strict envelope/size/path checks, retry and list; no message');
}finally{await db.terminate();}
