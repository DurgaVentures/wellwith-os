import {createHash} from 'node:crypto';
import type {Firestore,QueryDocumentSnapshot,Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
const scale=100_000_000;
const units=(v:any)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*scale))?Math.round(v*scale):null;
const validId=(v:any)=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/');
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m);};
const hash=(v:any)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export async function readOpeningShortage(db:Firestore,tx:Transaction,s:QueryDocumentSnapshot){
 const d=s.data(),invoiceNo=String(d.invoiceNo??''),label='Sale '+(invoiceNo||s.id);
 if(d.channel!=='exhibition'||d.status!=='completed'||d.stockOverride?.type!=='exhibition_overstock'||d.stockFulfilmentStatus!=='shortage_pending'||!invoiceNo||d.openingStockHistoricalReconciliationId||d.lastEditHistoryId||d.adjustedStock||d.cancelledAt||d.cancellationId)fail(label+' is outside historical exhibition delivery scope. Separate review required.');
 if(!Array.isArray(d.stockShortageLines)||!d.stockShortageLines.length||d.stockShortageLines.length>100||!Array.isArray(d.items)||!d.items.length||d.items.length>100)fail(label+' has invalid original shortage lines.');
 const short=new Map<string,number>(),allocated=new Map<string,number>(),itemPending=new Map<string,number>(),items:any[]=[];
 const sum=(map:Map<string,number>,key:string,n:number)=>{const v=(map.get(key)??0)+n;if(!Number.isSafeInteger(v))fail(label+' has quantity beyond supported precision.');map.set(key,v);};
 for(const l of d.stockShortageLines){const q=units(l?.quantity);if(!validId(l?.productId)||q===null||q<=0)fail(label+' has inconsistent shortage quantity.');sum(short,l.productId,q!);}
 for(const i of d.items){const q=units(i?.stockQuantity),a=units(i?.stockFulfilment?.allocatedFromStock),p=units(i?.stockFulfilment?.pendingQuantity);
  if(!validId(i?.productId)||q===null||q<=0||a===null||p===null||Math.abs(q-a-p)>1||i.stockFulfilment.status!==(p>0?'shortage_pending':'stock_fulfilled'))fail(label+' has inconsistent original product allocation. Separate review required.');
  sum(allocated,i.productId,a!);sum(itemPending,i.productId,p!);items.push({productId:i.productId,productName:String(i.productName??i.productId),sku:String(i.sku??''),stockQuantity:q!/scale,allocatedFromStock:a!/scale,pendingQuantity:p!/scale});
 }
 if([...new Set([...short.keys(),...itemPending.keys()])].some(k=>(short.get(k)??0)!==(itemPending.get(k)??0)))fail(label+' total pending quantities differ between original product lines and shortage summary. Separate review required.');
 const [same,bySource,byInvoice,returns,credits,edits]=await Promise.all([
  tx.get(db.collection('sales').where('invoiceNo','==',invoiceNo).limit(2)),
  tx.get(db.collection('inventoryMovements').where('sourceId','==',s.id).limit(151)),
  tx.get(db.collection('inventoryMovements').where('referenceNo','==',invoiceNo).limit(151)),
  tx.get(db.collection('salesReturns').where('saleId','==',s.id).limit(1)),
  tx.get(db.collection('customerCreditNotes').where('saleId','==',s.id).limit(1)),
  tx.get(db.collection('salesEditHistory').where('saleId','==',s.id).limit(1))
 ]);
 if(same.size!==1||same.docs[0].id!==s.id||bySource.size>150||byInvoice.size>150||!returns.empty||!credits.empty||!edits.empty)fail(label+' has ambiguous or adjusted linked records. Separate review required.');
 if(bySource.size!==byInvoice.size||byInvoice.docs.some(m=>!bySource.docs.some(n=>n.id===m.id)))fail(label+' has existing stock movements missing exact invoice/source linkage. Separate review required.');
 const moved=new Map<string,number>(),movements=bySource.docs.map(m=>{
  const v=m.data(),q=units(v.quantity);
  if(v.type!=='sales_out'||v.sourceType!=='pos_sale'||v.sourceId!==s.id||v.referenceNo!==invoiceNo||v.channel!=='exhibition'||!allocated.has(v.productId)||!validId(v.batchId)||q===null||q<=0)fail(label+' has an existing stock movement with missing or inconsistent source, invoice, type, warehouse-channel or quantity fields.');
  sum(moved,v.productId,q!);
  return {id:m.id,batchId:v.batchId,productId:v.productId,quantity:q!/scale,version:[m.updateTime?.seconds??0,m.updateTime?.nanoseconds??0]};
 }).sort((a,b)=>a.id.localeCompare(b.id));
 if([...allocated].some(([k,v])=>Math.abs((moved.get(k)??0)-v)>1))fail(label+' existing allocation differs from recorded stock movements. Separate review required.');
 const version=[s.updateTime?.seconds??0,s.updateTime?.nanoseconds??0],snapshot={saleId:s.id,invoiceNo,channel:'exhibition',version,items,movements,originalShortageLines:d.stockShortageLines};
 return {...snapshot,digest:hash(snapshot),ref:s.ref};
}
