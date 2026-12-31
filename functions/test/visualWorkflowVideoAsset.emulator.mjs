import test from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {reviewOwnerWorkflowVideo,readPinnedWorkflowVideo,workflowVideoRecordStillMatches,workflowVideoDigest} from '../lib/whatsapp/visualWorkflowVideoAsset.js';
if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Isolated Firestore emulator required; never run against production');
const app=initializeApp({projectId:'demo-visual-video-asset'}),db=getFirestore(app);
const scope={accountId:'1024692244044681',phoneNumberId:'123456789'},path='whatsappMedia/uploader/asset.mp4';
const bytes=Buffer.alloc(28);bytes.writeUInt32BE(20);bytes.write('ftyp',4);bytes.write('isom',8);bytes.write('mp42',16);bytes.writeUInt32BE(8,20);bytes.write('mdat',24);
const row={type:'video',mimeType:'video/mp4',uploadedBy:'uploader',storagePath:path,name:'asset.mp4',size:bytes.length};
const result={bytes,generation:'12345',mimeType:'video/mp4',size:bytes.length};
test('owner immutable video review and pinned read, reject role/identity/data/generation changes',async()=>{
 const user=db.doc('users/owner1'),media=db.doc('whatsappMedia/asset1');
 try{
  await user.set({status:'active',role:'owner'});await media.set(row);
  const reader=async p=>{assert.equal(p,path);return result};
  const b=await reviewOwnerWorkflowVideo(db,'owner1','owner',scope,'asset1',reader);
  assert.equal(b.id,'asset1');assert.equal(b.generation,'12345');assert.equal(workflowVideoRecordStillMatches(await media.get(),b),true);
  const pinned=await readPinnedWorkflowVideo(db,scope,b,reader);assert.equal(workflowVideoDigest(pinned.binding),workflowVideoDigest(b));
  let calls=0;const wrong=async()=>{calls++;return result};
  await assert.rejects(reviewOwnerWorkflowVideo(db,'owner1','manager',scope,'asset1',wrong),/Active owner/);assert.equal(calls,0);
  await assert.rejects(readPinnedWorkflowVideo(db,{...scope,phoneNumberId:'123'},b,wrong));assert.equal(calls,0);
  await assert.rejects(readPinnedWorkflowVideo(db,scope,b,async()=>({...result,generation:'12346'})));
  const changed=Buffer.from(bytes);changed[27]=1;await assert.rejects(readPinnedWorkflowVideo(db,scope,b,async()=>({...result,bytes:changed})));
  await media.update({name:'modified.mp4'});assert.equal(workflowVideoRecordStillMatches(await media.get(),b),false);await assert.rejects(readPinnedWorkflowVideo(db,scope,b,wrong));assert.equal(calls,0);
  await media.set({...row,storagePath:'whatsappMedia/someoneelse/asset.mp4'});await assert.rejects(reviewOwnerWorkflowVideo(db,'owner1','owner',scope,'asset1',wrong));assert.equal(calls,0);
  await media.set({...row,mimeType:'video/3gpp'});await assert.rejects(reviewOwnerWorkflowVideo(db,'owner1','owner',scope,'asset1',wrong));assert.equal(calls,0);
  await media.set(row);await assert.rejects(reviewOwnerWorkflowVideo(db,'owner1','owner',scope,'asset1',async()=>{await user.update({status:'inactive'});return result}),/Active owner/);
  await user.update({status:'active'});await assert.rejects(reviewOwnerWorkflowVideo(db,'owner1','owner',scope,'asset1',async()=>{await media.delete();return result}));
 }finally{await Promise.all([user.delete(),media.delete()]);await deleteApp(app);}
});
