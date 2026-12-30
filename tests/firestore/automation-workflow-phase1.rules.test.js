import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {doc,getDoc,setDoc} from 'firebase/firestore';
test('private workflow drafts, immutable versions and receipts deny every client role',async()=>{
 const endpoint=process.env.FIRESTORE_EMULATOR_HOST;if(!endpoint)throw Error('Emulator required.');
 const [host,port]=endpoint.split(':');
 const env=await initializeTestEnvironment({projectId:'demo-automation-workflow-phase1',firestore:{host,port:Number(port),rules:readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8')}});
 const paths=['automationWorkflows/synthetic','automationWorkflows/synthetic/versions/draft-1','automationWorkflows/synthetic/receipts/r1','automationWorkflows/synthetic/runs/run1','automationWorkflowRuntime/probe'];
 try{
  await env.withSecurityRulesDisabled(async ctx=>{for(const [i,role] of ['owner','super_admin','manager','marketing','telecaller','cashier'].entries())await setDoc(doc(ctx.firestore(),'users/phase-role-'+i),{status:'active',role});for(const path of paths)await setDoc(doc(ctx.firestore(),path),{synthetic:true});});
  const contexts=['owner','super_admin','manager','marketing','telecaller','cashier'].map((role,i)=>env.authenticatedContext('phase-role-'+i,{role}));contexts.push(env.unauthenticatedContext());
  for(const ctx of contexts)for(const path of paths){const ref=doc(ctx.firestore(),path);await assertFails(getDoc(ref));await assertFails(setDoc(ref,{synthetic:false}));}
  assert.equal(true,true);
 }finally{await env.cleanup();}
});
