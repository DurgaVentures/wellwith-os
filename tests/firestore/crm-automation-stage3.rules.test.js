import {after,before,test} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {collection,deleteDoc,doc,getDoc,getDocs,setDoc,updateDoc} from 'firebase/firestore';
let env;
const paths=['crmAutomationRuntime/settings','crmAutomationSettingsReceipts/fixture','crmStaffAlerts/fixture','crmReorderFollowUps/fixture','crmLeadDispositions/fixture','crmLeadDispositionReceipts/fixture','crmCallerStats/fixture','crmCallerStatContributions/fixture','crmCallerStatContributionRevisions/fixture'];
before(async()=>{env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});await env.clearFirestore();await env.withSecurityRulesDisabled(async ctx=>{
 const db=ctx.firestore();for(const role of ['owner','super_admin','cashier','manager','marketing','telecaller'])await setDoc(doc(db,'users',role+'_crm3'),{role,status:'active'});
 for(const path of paths)await setDoc(doc(db,path),{fixture:true});
 await setDoc(doc(db,'leads','fixture'),{leadNo:'LD-901',name:'Synthetic',mobile:'9000000000',stage:'new',customerType:'retail',estimatedValue:0,createdBy:'owner_crm3',createdAt:1,assignedToUid:'telecaller_crm3',automaticAssignmentHistoryId:'server-proof',automaticAssignedToUid:'telecaller_crm3',lastAssignmentHistoryId:'server-proof'});
});});
after(async()=>await env?.cleanup());
test('private CRM config, receipts, alerts, reminders, dispositions and reporting projections are callable-only; protected assignment fields cannot be forged',async()=>{
 for(const role of ['owner','super_admin','cashier','manager','marketing','telecaller']){
  const db=env.authenticatedContext(role+'_crm3',{role}).firestore();for(const p of paths){const ref=doc(db,p),group=p.split('/')[0];await assertFails(getDoc(ref));await assertFails(getDocs(collection(db,group)));await assertFails(updateDoc(ref,{fixture:false}));await assertFails(setDoc(doc(db,group,'forged-'+role),{fixture:false}));await assertFails(deleteDoc(ref));}
  await assertFails(updateDoc(doc(db,'leads','fixture'),{automaticAssignmentHistoryId:'forged',automaticAssignedToUid:'owner_crm3',updatedBy:role+'_crm3',updatedAt:1}));
 }
 const anon=env.unauthenticatedContext().firestore();for(const path of paths)await assertFails(getDoc(doc(anon,path)));
});
