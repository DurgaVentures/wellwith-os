import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore,FieldValue} from 'firebase-admin/firestore';
const projectId='demo-announcement-archive-transport';
assert.equal(process.env.GCLOUD_PROJECT,projectId);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const app=initializeApp({projectId},'announcement-archive-transport'),db=getFirestore(app),auth=getAuth(app);
async function token(role){const uid=role+'-'+randomUUID();await auth.createUser({uid,email:uid+'@example.test',password:'synthetic-password'});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid);const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});const {idToken}=await r.json();assert.ok(r.ok&&idToken);return idToken;}
async function call(data,token){const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const r=await fetch('http://127.0.0.1:5001/'+projectId+'/asia-south1/archiveAnnouncement',{method:'POST',headers,body:JSON.stringify({data})});return {ok:r.ok,body:await r.json()};}
function deny(r,code){assert.equal(r.ok,false);assert.equal(r.body.error?.status,code);}
try{
 const hr=await token('hr'),cashier=await token('cashier'),manager=await token('manager');
 const ref=db.doc('announcements/notice'),initial={recordType:'announcement',status:'published',title:'Synthetic notice',body:'Synthetic body',readBy:['synthetic-reader'],expiryDate:'2099-01-01'};
 await ref.set(initial);const preview={action:'preview',noticeId:'notice'};
 deny(await call(preview),'UNAUTHENTICATED');deny(await call(preview,cashier),'PERMISSION_DENIED');deny(await call(preview,manager),'PERMISSION_DENIED');
 let p=(await call(preview,hr)).body.result;assert.equal(p.acknowledgements,1);await ref.update({readBy:FieldValue.arrayUnion('new-reader')});
 const d={action:'archive',noticeId:'notice',expectedVersion:p.version,requestId:randomUUID()};deny(await call(d,hr),'FAILED_PRECONDITION');
 p=(await call(preview,hr)).body.result;const latest={...d,expectedVersion:p.version};const [a,b]=await Promise.all([call(latest,hr),call(latest,hr)]);assert.ok(a.ok&&b.ok,JSON.stringify([a.body,b.body]));assert.equal([a,b].filter(x=>x.body.result.replayed).length,1);
 const snap=await ref.get(),v=snap.data();assert.ok(snap.exists);assert.equal(v.status,'archived');assert.equal(v.body,initial.body);assert.deepEqual(v.readBy,['synthetic-reader','new-reader']);
 await ref.set({...initial,title:'Recreated synthetic notice'});assert.ok((await call(latest,hr)).body.result.replayed);assert.equal((await ref.get()).data().status,'published');
 assert.equal((await db.collection('announcementArchiveRequests').get()).size,1);
 console.log('PASS registered announcement archive: role, stale acknowledgement, non-destructive retention, exact replay');
}finally{await db.terminate();}
