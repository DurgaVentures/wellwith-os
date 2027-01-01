/** Read-only monthly goods, collections and supplier-cost evidence.
 * No December data is accepted by the January-forward report. No inferred
 * payment allocation from invoice percentages, no new financial posting. */
export type RawMonthRecord={id:string;data:Record<string,unknown>};
export type CostEvidenceRow={id:string;invoice:string;date:string;amountPaise:number|null;state:string;source:string;sourceRef:string;supplierId:string};
export type MonthlyGoodsData={sales:RawMonthRecord[];receipts:RawMonthRecord[];creditNotes:RawMonthRecord[];purchases:RawMonthRecord[];supplierPayments:RawMonthRecord[]};
export type DirectPaymentReader=(sale:Record<string,unknown>)=>{parts:{method:string;paise:number}[];issue:string|null};
export const emptyMonthlyGoods:MonthlyGoodsData={sales:[],receipts:[],creditNotes:[],purchases:[],supplierPayments:[]};
const cutoffStart='2027-01-01';
const str=(v:unknown)=>typeof v==='string'?v.trim():'';
const date=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v?v:'';
const cents=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-5?Math.round(v*100):null;
const units=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*1000))&&Math.abs(v*1000-Math.round(v*1000))<1e-5?Math.round(v*1000):null;
const tenders=['cash','upi','card','bank transfer','cheque'];
const validDateIn=(v:unknown,month:string,end:string)=>{const d=date(v);return !!d&&d>=cutoffStart&&d.slice(0,7)===month&&d<=end;};
const validTo=(v:unknown,end:string)=>{const d=date(v);return !!d&&d>=cutoffStart&&d<=end;};
const unique=(rows:RawMonthRecord[])=>{const counts=new Map<string,number>();for(const r of rows)counts.set(r.id,(counts.get(r.id)??0)+1);return rows.filter(r=>r.id&&counts.get(r.id)===1);};
const itemArray=(v:unknown):Record<string,unknown>[]=>Array.isArray(v)?v.filter(x=>x&&typeof x==='object'&&!Array.isArray(x)):[];
export function januaryGoodsInputs(input:MonthlyGoodsData):MonthlyGoodsData{
 // Existing Books source read stays unchanged; only explicit January-forward dates
 // are retained in the new reporting component.
 const pick=(rows:RawMonthRecord[],field:string)=>rows.filter(r=>date(r.data[field])>=cutoffStart);
 return {sales:pick(input.sales,'saleDate'),receipts:pick(input.receipts,'receiptDate'),creditNotes:pick(input.creditNotes,'returnDate'),purchases:pick(input.purchases,'invoiceDate'),supplierPayments:pick(input.supplierPayments,'paymentDate')};
}
export function buildMonthlySoldGoods(input:MonthlyGoodsData,costRows:CostEvidenceRow[],month:string,end:string,netCogsPaise:number,signedCogs:Map<string,number>,readDirect:DirectPaymentReader){
 if(month<'2027-01'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!validDateIn(end,month,end))throw Error('January onward only.');
 const source=januaryGoodsInputs(input),sales=unique(source.sales.filter(r=>validDateIn(r.data.saleDate,month,end)&&r.data.status==='completed')),bySale=new Map(sales.map(r=>[r.id,r.data])),byInvoice=new Map<string,typeof sales>();
 for(const s of sales){const no=str(s.data.invoiceNo),list=byInvoice.get(no)??[];list.push(s);byInvoice.set(no,list);}
 const products=new Map<string,{key:string;name:string;unit:string;soldMilli:number;returnedMilli:number;billedPaise:number;returnedPaise:number;valueIncomplete:boolean}>(),holds:string[]=[];
 const groups=(p:string,unit:string,name:string)=>{const key=p+'|'+unit,row=products.get(key)??{key,name,unit:unit||'Unit unrecorded',soldMilli:0,returnedMilli:0,billedPaise:0,returnedPaise:0,valueIncomplete:false};products.set(key,row);return row;};
 let salesGross=0,collectionHeld=0,directPaid=0,receiptsPaid=0,creditAgainstMonthSales=0,unmatchedCredits=0;
 const collections=new Map<string,number>(),salesTaxable=new Map<string,number>();
 for(const row of sales){const v=row.data,reference=str(v.invoiceNo)||row.id,items=itemArray(v.items),gross=cents(v.total);let itemTotal=0,taxable=0,validItems=items.length>0;
  if(gross===null){holds.push(reference+': invoice total missing.');}else salesGross+=gross;
  if(!items.length)holds.push(reference+': no product quantities.');
  for(const line of items){const q=units(line.quantity),p=str(line.productId),u=str(line.unit),amount=cents(line.lineTotal),rate=line.gstRate;
   if(!p||q===null||q<=0){holds.push(reference+': product or quantity unavailable.');validItems=false;continue;}
   const g=groups(p,u,str(line.productName)||str(line.name)||p);g.soldMilli+=q;
   if(amount===null){g.valueIncomplete=true;validItems=false;}else{g.billedPaise+=amount;itemTotal+=amount;}
   if(amount===null||typeof rate!=='number'||!Number.isFinite(rate)||rate<0||rate>100){validItems=false;}else taxable+=Math.round(amount/(1+rate/100));
  }
  if(validItems&&gross!==null&&itemTotal===gross&&byInvoice.get(str(v.invoiceNo))?.length===1)salesTaxable.set(str(v.invoiceNo),taxable);
  const mode=str(v.paymentMode).toLowerCase();
  if(!['credit','cod'].includes(mode)){const proof=readDirect(v),recorded=cents(v.paidAmount);
   if(proof.issue||recorded===null||recorded!==gross||str(v.paymentStatus)!=='paid'&&str(v.paymentStatus)!=='completed'||proof.parts.reduce((n,x)=>n+x.paise,0)!==recorded){collectionHeld++;holds.push(reference+': direct payment evidence incomplete.');}
   else {directPaid+=recorded;collections.set(row.id,recorded);}
  }
 }
 const creditIds=new Set<string>(),receiptKeys=new Set<string>();
 for(const r of unique(source.receipts.filter(r=>validDateIn(r.data.receiptDate,month,end)))){const v=r.data,s=bySale.get(str(v.saleId));if(!s)continue;
  const amt=cents(v.amount),key=str(v.referenceNoNormalized)||str(v.referenceNo)||str(v.receiptNo)||r.id;
  if(!['credit','cod'].includes(str(s.paymentMode).toLowerCase())||!str(s.customerId)||v.customerId!==s.customerId||str(v.invoiceNo)!==str(s.invoiceNo)||!tenders.includes(str(v.paymentMode).toLowerCase())||amt===null||amt<=0||receiptKeys.has(key)){collectionHeld++;holds.push('Receipt '+r.id+': linked payment evidence incomplete or duplicate.');continue;}
  receiptKeys.add(key);const next=(collections.get(str(v.saleId))??0)+amt;
  if(cents(s.total)===null||next>cents(s.total)!){collectionHeld++;holds.push('Receipt '+r.id+': amount exceeds invoice.');continue;}
  collections.set(str(v.saleId),next);receiptsPaid+=amt;
 }
 for(const r of unique(source.creditNotes.filter(r=>validDateIn(r.data.returnDate,month,end)))){const v=r.data,amt=cents(v.totalAmount),p=str(v.productId),q=units(v.quantity),s=bySale.get(str(v.saleId));if(!s){unmatchedCredits++;continue;}
  creditIds.add(str(s.invoiceNo));if(amt!==null)creditAgainstMonthSales+=amt;
  const matching=itemArray(s.items).filter(l=>str(l.productId)===p),possible=[...new Set(matching.map(l=>str(l.unit)))],u=str(v.unit)|| (possible.length===1?possible[0]:'');
  if(!p||q===null||q<=0||possible.length!==1||u!==possible[0]||!products.has(p+'|'+u)){unmatchedCredits++;continue;}
  const g=products.get(p+'|'+u)!;g.returnedMilli+=q;if(amt===null)g.valueIncomplete=true;else g.returnedPaise+=amt;
 }
 const recordedCollections=directPaid+receiptsPaid,receivableEstimate=salesGross-creditAgainstMonthSales-recordedCollections;
 // The Godown diagnostic already validates source inventory movement and invoice
 // provenance. A supplier-level or partial payment does not settle particular units.
 const invoiceMap=new Map(unique(source.purchases.filter(r=>validTo(r.data.invoiceDate,end)&&r.data.status==='active')).map(r=>[r.id,r.data])),supplierPaid=new Map<string,number>(),supplierHeld=new Set<string>();let januarySupplierCash=0;
 for(const row of unique(source.supplierPayments.filter(r=>validTo(r.data.paymentDate,end)))){const v=row.data,pid=str(v.purchaseInvoiceId),p=invoiceMap.get(pid),a=cents(v.amount);
  if(!p)continue;
  if(!str(p.supplierId)||p.supplierId!==v.supplierId||!tenders.includes(str(v.paymentMode).toLowerCase())||a===null||a<=0||date(v.paymentDate)<date(p.invoiceDate)){supplierHeld.add(pid);continue;}
  supplierPaid.set(pid,(supplierPaid.get(pid)??0)+a);if(validDateIn(v.paymentDate,month,end))januarySupplierCash+=a;
 }
 const lotStates=new Map<string,{total:number;allPaid:boolean}>();let fullyPaidCost=0,unpaidCost=0,unallocatedCost=0;const rowCounts=new Map<string,number>();
 for(const r of costRows.filter(r=>validDateIn(r.date,month,end)))rowCounts.set(r.id,(rowCounts.get(r.id)??0)+1);
 for(const r of costRows){if(!validDateIn(r.date,month,end)||!byInvoice.has(r.invoice)||byInvoice.get(r.invoice)!.length!==1||rowCounts.get(r.id)!==1||!Number.isSafeInteger(r.amountPaise)||r.amountPaise===null||r.amountPaise<=0)continue;
  const amount=r.amountPaise,p=invoiceMap.get(r.sourceRef),payment=p?supplierPaid.get(r.sourceRef)??0:0,invoiceTotal=p?cents(p.totalAmount):null,recorded=p?cents(p.paidAmount):null,returned=p?cents(p.purchaseReturnAmount??0):null;
  const exact=r.state==='source-linked'&&r.source==='Purchase inward + invoice'&&!!p&&r.supplierId===p.supplierId&&!supplierHeld.has(r.sourceRef)&&invoiceTotal!==null&&invoiceTotal>0&&recorded!==null&&returned===0&&payment<=invoiceTotal;
  const paid=exact&&payment===invoiceTotal&&recorded===invoiceTotal,unpaid=exact&&payment===0&&recorded===0;
  if(paid)fullyPaidCost+=amount;else if(unpaid)unpaidCost+=amount;else unallocatedCost+=amount;
  const x=lotStates.get(r.invoice)??{total:0,allPaid:true};x.total+=amount;x.allPaid&&=paid;lotStates.set(r.invoice,x);
 }
 let whollyPaidGrossProfit=0,whollyPaidSaleCount=0;
 for(const [invoice,v] of lotStates){const revenue=salesTaxable.get(invoice);if(v.allPaid&&revenue!==undefined&&!creditIds.has(invoice)&&signedCogs.get(invoice)===v.total){whollyPaidGrossProfit+=revenue-v.total;whollyPaidSaleCount++;}}
 const residual=netCogsPaise-fullyPaidCost-unpaidCost-unallocatedCost;
 return {products:[...products.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.key.localeCompare(b.key)).map(p=>({...p,netMilli:p.soldMilli-p.returnedMilli,netBilledPaise:p.billedPaise-p.returnedPaise})),invoiceCount:sales.length,salesGrossPaise:salesGross,creditAgainstMonthSalesPaise:creditAgainstMonthSales,directPaidPaise:directPaid,receiptsPaidPaise:receiptsPaid,recordedCollectionsPaise:recordedCollections,receivableEstimatePaise:receivableEstimate,collectionHeld,unmatchedCredits,holds,fullyPaidCostPaise:fullyPaidCost,unpaidCostPaise:unpaidCost,unallocatedCostPaise:unallocatedCost,residualCogsPaise:residual,whollyPaidSaleCount,whollyPaidGrossProfitPaise:whollyPaidGrossProfit,januarySupplierCashPaise:januarySupplierCash};
}
