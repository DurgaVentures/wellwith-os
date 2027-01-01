// Read-only reconciliation. Never use current Product Master prices or this
// diagnostic as a payable, journal, or settlement instruction.
type Data=Record<string,any>; // Firestore records are untrusted; runtime checks below establish usable evidence.
type Raw={id:string;data:Data};
type Inputs={sales:Raw[];movements:Raw[];batches:Raw[];purchases:Raw[];creditNotes:Raw[];warehouseMaster:Data|undefined};
type Trace={reason?:string;unitCost?:number;source?:string;supplierId?:string;ref?:string;originBatchId?:string};
type Row={id:string;invoice:string;date:string;channel:string;warehouse:string;product:string;batchId:string;quantity:number;unitCost:number|null;amountPaise:number|null;state:'unknown'|'source-linked'|'unassigned';supplierId:string;source:string;sourceRef:string;originBatchId:string;reason:string;paymentStatus:string};
type Diagnostic={cutover:string|null;blocked:string;prior:number;unsupported:{b2b:number;other:number};excluded:Record<string,number>;rows:Row[];linkedPaise:number;unassignedPaise:number;unknownUnits:number;excludedCount:number};
const SCALE=1e8;
const channels=['store','exhibition','online'];
const isText=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0;
const units=(x:unknown):number|null=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&Number.isSafeInteger(Math.round(x*SCALE))?Math.round(x*SCALE):null;
const timestamp=(x:Data|null|undefined):number|null=>x&&Number.isSafeInteger(x.seconds)&&Number.isInteger(x.nanoseconds)&&x.nanoseconds>=0&&x.nanoseconds<1e9?x.seconds*1000+x.nanoseconds/1e6:null;
const compareStamp=(a:Data|null|undefined,b:Data|null|undefined):number|null=>timestamp(a)===null||timestamp(b)===null?null:Math.sign(a!.seconds-b!.seconds||a!.nanoseconds-b!.nanoseconds);
const sameStamp=(a:Data|null|undefined,b:Data|null|undefined)=>compareStamp(a,b)===0;
const date=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
// Existing sale/transfer writers omit the duplicate warehouse fields. Allow
// only absence of both; explicit or partial contradictions are never inferred.
const matchingOrOmitted=(m:Data,b:Data)=>m.warehouseId==null&&m.warehouseType==null||m.warehouseId===b.warehouseId&&m.warehouseType===b.warehouseType;
const cost=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>0&&x<=1e9;
const money=(qty:number,value:number)=>Math.round(qty/SCALE*value*100);
const grp=(rows:Raw[],key:(data:Data)=>unknown)=>{const out=new Map<string,Raw[]>();for(const r of rows){const k=key(r.data);if(!isText(k))continue;const a=out.get(k)??[];a.push(r);out.set(k,a);}return out;};
const map=(rows:Raw[])=>new Map<string,Data>(rows.map(r=>[r.id,r.data]));
const empty=():Diagnostic=>({cutover:null,blocked:'',prior:0,unsupported:{b2b:0,other:0},excluded:{},rows:[],linkedPaise:0,unassignedPaise:0,unknownUnits:0,excludedCount:0});
export function reconcileGodownCosts({sales,movements,batches,purchases,creditNotes,warehouseMaster}:Inputs):Diagnostic{
 const result=empty(),all=[sales,movements,batches,purchases,creditNotes];
 if(all.some(a=>!Array.isArray(a)||a.length>30000||new Set(a.map(r=>r.id)).size!==a.length)){result.blocked='Source size or identity exceeds this bounded diagnostic. No totals calculated.';return result;}
 const gate=warehouseMaster?.channelIsolation,epoch=gate?.openingStockId,cutoverTime=timestamp(gate?.activatedAt);
 const opening=movements.filter(r=>r.data.type==='opening_stock_inward'&&r.data.sourceType==='opening_stock_balance'&&r.data.sourceId===epoch&&sameStamp(r.data.createdAt,gate?.activatedAt));
 const days=new Set(opening.map(r=>r.data.movementDate));
 if(gate?.version!==1||gate?.status!=='active'||!isText(epoch)||cutoverTime===null||days.size!==1||!date([...days][0])){result.blocked='Active warehouse cutover and original opening-stock posting could not be verified. No totals calculated.';return result;}
 const cutoverDay=[...days][0];result.cutover=cutoverDay;
 const bm=map(batches),mm=map(movements),pm=map(purchases),byBatch=grp(movements,v=>v.batchId),bySale=grp(movements,v=>v.sourceId),notes=grp(creditNotes,v=>v.saleId);
 const byInvoice=grp(movements,v=>v.referenceNo),salesByInvoice=grp(sales,v=>v.invoiceNo);
 const exclude=(reason:string)=>{result.excluded[reason]=(result.excluded[reason]??0)+1;result.excludedCount++;};
 const balanceCache=new Map<string,Trace>();
 const checkBalance=(id:string,product:string,b:Data,m:Data,inwardUnits:number):Trace=>{
  // Account for every movement on this lot, including allocations belonging to
  // invoices excluded from the report. Never consume the same inward twice.
  let outbound=0;
  for(const r of byBatch.get(id)??[]){
   if(r.id===b.initialMovementId)continue;
   const v=r.data,q=units(v.quantity);
   if(v.productId!==product||q===null||q<=0||timestamp(v.createdAt)===null||(compareStamp(v.createdAt,m.createdAt)??-1)<0)return {reason:'Incomplete, mismatched or pre-inward lot movement'};
   if(v.type==='physical_count_adjustment'&&v.stockDirection!=='out')return {reason:'Stock adjustment needs provenance review'};
   if(!['sales_out','warehouse_transfer_out','supplier_return','manual_issue'].includes(v.type)&&!(v.type==='physical_count_adjustment'&&v.stockDirection==='out'))return {reason:'Unclassified movement or stock restoration needs review'};
   outbound+=q;
   if(!Number.isSafeInteger(outbound)||outbound>inwardUnits)return {reason:'Cumulative lot outflow exceeds original inward quantity'};
  }
  const remaining=units(b.remainingQty);
  if(remaining===null||remaining!==inwardUnits-outbound)return {reason:'Incomplete lot movement history or current balance mismatch'};
  return {};
 };
 const trace=(id:string,product:string,latestTime:Data,requiredUnits:number,seen=new Set<string>()):Trace=>{
  if(seen.has(id)||seen.size>=20)return {reason:'Transfer cycle/depth'};
  const b=bm.get(id);if(!b||b.productId!==product||!isText(b.initialMovementId))return {reason:'Missing or mismatched batch'};
  const m=mm.get(b.initialMovementId),inTime=timestamp(m?.createdAt);if(!m||m.batchId!==id||m.productId!==product||inTime===null||(compareStamp(m.createdAt,latestTime)??1)>0)return {reason:'Missing, mismatched or later inbound movement'};
  const inbound=(byBatch.get(id)??[]).filter(r=>['purchase_inward','opening_stock_inward','warehouse_transfer_in','opening_balance','manual_goods_receipt'].includes(r.data.type));
  if(inbound.length!==1||inbound[0].id!==b.initialMovementId)return {reason:'Mixed or reused lot'};
  const inwardUnits=units(m.quantity);if(inwardUnits===null||inwardUnits<requiredUnits||units(b.quantityReceived)!==inwardUnits)return {reason:'Original inward quantity does not cover allocation'};
  let balanceEvidence=balanceCache.get(id);
  if(!balanceEvidence){balanceEvidence=checkBalance(id,product,b,m,inwardUnits);balanceCache.set(id,balanceEvidence);}
  if(balanceEvidence.reason)return balanceEvidence;
  if(m.type==='warehouse_transfer_in'){
   const prior=bm.get(b.sourceBatchId),peer=(byBatch.get(b.sourceBatchId)??[]).filter(r=>r.data.type==='warehouse_transfer_out'&&r.data.sourceType==='warehouse_transfer'&&r.data.sourceId===m.sourceId&&r.data.relatedBatchId===id);
   if(!prior||m.sourceType!=='warehouse_transfer'||m.relatedBatchId!==b.sourceBatchId||b.sourceTransferId!==m.sourceId||peer.length!==1||peer[0].data.productId!==product||units(peer[0].data.quantity)!==units(m.quantity)||!sameStamp(peer[0].data.createdAt,m.createdAt)||!channels.includes(b.warehouseId)||!channels.includes(prior.warehouseId)||b.warehouseId===prior.warehouseId||b.warehouseId!==b.warehouseType||prior.warehouseId!==prior.warehouseType||!matchingOrOmitted(m,b)||!matchingOrOmitted(peer[0].data,prior)||!isText(prior.warehouseName)||!isText(b.warehouseName)||m.warehouseFrom!==prior.warehouseName||m.warehouseTo!==b.warehouseName||peer[0].data.warehouseFrom!==m.warehouseFrom||peer[0].data.warehouseTo!==m.warehouseTo||m.referenceNo!==m.sourceId||m.sourceDocumentNo!==m.sourceId||peer[0].data.referenceNo!==m.sourceId||peer[0].data.sourceDocumentNo!==m.sourceId||b.unitCost!==prior.unitCost||String(b.supplierId??'')!==String(prior.supplierId??''))return {reason:'Transfer provenance mismatch'};
   return trace(b.sourceBatchId,product,m.createdAt,inwardUnits,new Set([...seen,id]));
  }
  if(m.warehouseId!==b.warehouseId||m.warehouseType!==b.warehouseType||!cost(m.unitCost)||m.unitCost!==b.unitCost||units(m.quantity)===null||units(m.quantity)===0)return {reason:'Missing, zero or changed source cost'};
  if(m.type==='opening_stock_inward'&&m.sourceType==='opening_stock_balance'&&m.sourceId===epoch&&b.openingStockId===epoch)return {unitCost:m.unitCost,source:'Opening count',supplierId:'',ref:epoch,originBatchId:id};
  if(m.type!=='purchase_inward'||m.sourceType!=='goods_receipt'||b.openingStockEpochId!==epoch||b.stockLotKind!=='post_opening_purchase_receipt'||m.goodsReceiptId!==b.goodsReceiptId||m.sourceId!==b.goodsReceiptId||m.purchaseInvoiceId!==b.purchaseInvoiceId||!isText(b.supplierId)||m.supplierId!==b.supplierId)return {reason:'No unique post-opening purchase evidence'};
  const invoice=pm.get(b.purchaseInvoiceId);
  const lines=Array.isArray(invoice?.items)?invoice.items.filter(x=>x.productId===product&&x.unitCost===m.unitCost):[];
  if(!invoice||invoice.status!=='active'||invoice.supplierId!==b.supplierId||lines.length!==1)return {reason:'Purchase invoice/supplier or rate mismatch'};
  return {unitCost:m.unitCost,source:'Purchase inward + invoice',supplierId:b.supplierId,ref:b.purchaseInvoiceId,originBatchId:id};
 };
 for(const {id,data:s} of sales){
  if(!channels.includes(s.channel)){result.unsupported[s.channel==='b2b'?'b2b':'other']++;continue;}
  const stamp=timestamp(s.createdAt);
  if((stamp!==null&&(compareStamp(s.createdAt,gate.activatedAt)??0)<0)||(date(s.saleDate)&&s.saleDate<cutoverDay)){result.prior++;continue;}
  if(stamp===null||!date(s.saleDate)){exclude('Unverified sale date');continue;}
  if(s.status==='cancelled'||s.status==='void'){exclude('Cancelled / void');continue;}
  if(s.status!=='completed'||!isText(s.invoiceNo)||salesByInvoice.get(s.invoiceNo)?.length!==1){exclude('Incomplete or duplicate invoice');continue;}
  const linked=bySale.get(id)??[],byNo=byInvoice.get(s.invoiceNo)??[];
  if(s.adjustedStock||s.saleDateCorrectionId||s.cancellationId||s.creditNoteAmount>0||notes.has(id)||byNo.some(r=>['customer_return_in','customer_return_quarantine','invoice_cancel_reversal'].includes(r.data.type)||r.data.sourceType==='pos_invoice_edit')){exclude('Return / cancellation / correction review');continue;}
  if(s.stockDeficitId||s.stockFulfilmentStatus==='shortage_pending'||s.stockShortageLines?.length||s.procurementShortfalls?.length||(Array.isArray(s.items)&&s.items.some(i=>i?.stockFulfilment?.status==='shortage_pending'))){exclude('Stock shortage / procurement');continue;}
  if(!Array.isArray(s.items)||!s.items.length||s.items.some(i=>!i||i.isFree||i.lineType==='free_item'||i.unitPrice===0)){exclude('Free item or incomplete lines');continue;}
  const expected=new Map<string,number>(),warehouses=new Map<string,string>();let bad=false;
  for(const i of s.items){const q=units(i.stockQuantity),sold=units(i.quantity);if(!isText(i.productId)||q===null||q===0||sold===null||sold===0||!['pack','piece'].includes(i.saleUnit)||i.saleUnit==='pack'&&q!==sold||i.saleUnit==='piece'&&(!Number.isSafeInteger(i.piecesPerPack)||i.piecesPerPack<=0||Math.abs(q-Math.round(sold/i.piecesPerPack))>1)){bad=true;break;}const target=s.channel==='online'&&i.offerCode==='amla_bhringraj_seabuckthorn_hair_oil_652'?gate.quantityOfferWarehouse:s.channel;if(!channels.includes(target)||warehouses.has(i.productId)&&warehouses.get(i.productId)!==target){bad=true;break;}warehouses.set(i.productId,target);expected.set(i.productId,(expected.get(i.productId)??0)+q);}
  const used=linked.filter(r=>r.data.type==='sales_out'),actual=new Map<string,number>();
  for(const r of used){const m=r.data,q=units(m.quantity),b=bm.get(m.batchId);if(m.sourceType!=='pos_sale'||m.channel!==s.channel||m.referenceNo!==s.invoiceNo||m.sourceDocumentNo!==s.invoiceNo||m.movementDate!==s.saleDate||q===null||q<=0||!expected.has(m.productId)||!b||b.productId!==m.productId||b.warehouseId!==warehouses.get(m.productId)||b.warehouseType!==warehouses.get(m.productId)){bad=true;break;}actual.set(m.productId,(actual.get(m.productId)??0)+q);}
  if(bad||!used.length||[...expected].some(([p,q])=>actual.get(p)!==q)){exclude('Sale / allocation / warehouse mismatch');continue;}
  for(const r of used){const m=r.data,q=units(m.quantity)!,e:Trace=!matchingOrOmitted(m,bm.get(m.batchId)!)?{reason:'Sale movement lacks matching warehouse evidence'}:!sameStamp(m.createdAt,s.createdAt)?{reason:'Sale movement timestamp differs from invoice'}:trace(m.batchId,m.productId,s.createdAt,q);let paise:number|null=null;
   if(e.unitCost!==undefined){paise=money(q,e.unitCost);if(!Number.isSafeInteger(paise)||paise<=0)paise=null;}
   const state=paise===null?'unknown':e.supplierId?'source-linked':'unassigned';
   if(paise!==null&&state==='source-linked')result.linkedPaise+=paise;else if(paise!==null&&state==='unassigned')result.unassignedPaise+=paise;else result.unknownUnits+=q/SCALE;
   result.rows.push({id:r.id,invoice:s.invoiceNo,date:s.saleDate,channel:s.channel,warehouse:warehouses.get(m.productId)!,product:String(m.productName??m.productId),batchId:m.batchId,quantity:q/SCALE,unitCost:paise===null?null:e.unitCost!,amountPaise:paise,state,supplierId:e.supplierId??'',source:e.source??'',sourceRef:e.ref??'',originBatchId:e.originBatchId??'',reason:e.reason??(paise===null?'Cost resolution required':''),paymentStatus:String(s.paymentStatus??'unknown')});
  }
 }
 if(!Number.isSafeInteger(result.linkedPaise)||!Number.isSafeInteger(result.unassignedPaise)){const out=empty();out.blocked='Cost totals exceed safe precision. No totals calculated.';return out;}
 result.rows.sort((a,b)=>b.date.localeCompare(a.date)||a.invoice.localeCompare(b.invoice)||a.id.localeCompare(b.id));return result;
}
