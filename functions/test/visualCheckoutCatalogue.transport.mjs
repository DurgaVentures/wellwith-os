import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {initializeApp,deleteApp} from 'firebase-admin/app';import {getFirestore} from 'firebase-admin/firestore';import {getAuth} from 'firebase-admin/auth';
const project='demo-checkout-authoring-transport';assert.equal(process.env.GCLOUD_PROJECT,project);assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=initializeApp({projectId:project},'checkout-authoring-test'),db=getFirestore(app),auth=getAuth(app),root='http://127.0.0.1:5001/'+project+'/asia-south1/manageAutomationWorkflowDrafts';
async function identity(uid,role){await auth.createUser({uid,email:uid+'@example.test'});await auth.setCustomUserClaims(uid,{role});await db.doc('users/'+uid).set({role,status:'active'});const custom=await auth.createCustomToken(uid),r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:custom,returnSecureToken:true})});assert.ok(r.ok);return (await r.json()).idToken;}
async function call(token,data){const r=await fetch(root,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});return {status:r.status,body:await r.json()};}
try{
 const owner=await identity('test-owner','super_admin'),cashier=await identity('test-cashier','cashier');
 await db.doc('products/demo-product').set({status:'active',name:'Sample Product',sku:'sample',onlinePrice:750,mrp:849,minimumOnlinePrice:700,costPrice:1});
 await db.doc('products/inactive').set({status:'inactive',name:'Inactive',sku:'inactive'});
 const action={action:'listCheckoutProducts',afterId:null},review={action:'reviewCheckoutProduct',productId:'demo-product'};
 assert.notEqual((await call(null,action)).status,200);assert.notEqual((await call(cashier,action)).status,200);assert.notEqual((await call(cashier,review)).status,200);
 const rows=await call(owner,action);assert.equal(rows.status,200);assert.deepEqual(rows.body.result,{products:[{id:'demo-product',name:'Sample Product',sku:'sample'}],nextAfterId:null,executionEnabled:false});
 const price=await call(owner,review);assert.equal(price.status,200);assert.deepEqual(price.body.result,{productId:'demo-product',name:'Sample Product',mrpPaise:84900,standardOnlinePaise:75000,executionEnabled:false});
 assert.notEqual((await call(owner,{...review,price:749})).status,200);assert.notEqual((await call(owner,{...review,productId:'inactive'})).status,200);
 assert.equal((await db.doc('products/demo-product').get()).get('onlinePrice'),750);assert.equal((await db.collection('automationWorkflows').get()).size,0);assert.equal((await db.collection('customerStoreOrders').get()).size,0);
 console.log('Actual registered Auth/Firestore owner-only product catalogue and verified current standard price read-only; no workflow, price or order mutation.');
}finally{await db.terminate();await deleteApp(app);}
