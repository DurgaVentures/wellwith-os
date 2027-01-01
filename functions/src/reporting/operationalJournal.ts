// Canonical pure Books journal projection shared by the existing UI and read-only BI.
// Extracted without changing calculations or adding operational writes.
import {directPaidParts} from '../pos/closingPayments.js';
import {counterExpenseDuplicateVoid} from '../expenses/counterExpenseDuplicateVoid.js';
  export type AccountType = 'Asset' | 'Liability' | 'Equity' | 'Income' | 'Expense';
  export type Account = { code:string; name:string; type:AccountType; normal:'debit'|'credit'; description:string };
  export type JournalLine = { accountCode:string; accountName:string; accountType:AccountType; debit:number; credit:number; memo:string };
  export type Journal = { id:string; entryNo:string; date:string; reference:string; description:string; source:string; lines:JournalLine[]; debitTotal:number; creditTotal:number; createdAt?:unknown; manual:boolean };
  export type Raw = { id:string; data:Record<string, any> };
  export type ReconciliationIssue = { id:string; severity:'error'|'warning'|'info'; area:string; reference:string; detail:string };
  export type PaymentIssue = { id:string; severity:'error'|'warning'|'info'; reference:string; customer:string; mode:string; detail:string; amount:number };

  export const accounts:Account[] = [
    {code:'1000',name:'Cash in Hand',type:'Asset',normal:'debit',description:'Physical cash held at the store'},
    {code:'1010',name:'Bank – UPI',type:'Asset',normal:'debit',description:'UPI collections and settlements'},
    {code:'1020',name:'Bank – Transfers / Cheques',type:'Asset',normal:'debit',description:'Bank transfer and cheque movements'},
    {code:'1030',name:'Card Settlement Clearing',type:'Asset',normal:'debit',description:'Card receipts pending bank settlement'},
    {code:'1040',name:'Unclassified POS Collections',type:'Asset',normal:'debit',description:'Recorded amounts from invalid split tenders pending source review; not a cash or bank balance'},
    {code:'1100',name:'Accounts Receivable',type:'Asset',normal:'debit',description:'Customer invoice balances'},
    {code:'1200',name:'Inventory / Goods in Transit',type:'Asset',normal:'debit',description:'Stock and invoiced goods not yet received'},
    {code:'1300',name:'Input GST Recoverable',type:'Asset',normal:'debit',description:'Input GST marked recoverable in the source transaction'},
    {code:'1500',name:'Fixed Assets',type:'Asset',normal:'debit',description:'Capital expenditure pending depreciation and disposal accounting'},
    {code:'2000',name:'Accounts Payable',type:'Liability',normal:'credit',description:'Supplier invoice balances'},
    {code:'2100',name:'Output GST Payable',type:'Liability',normal:'credit',description:'GST collected on sales, net of sales returns'},
    {code:'2200',name:'Customer Credits / Advances',type:'Liability',normal:'credit',description:'Credit notes due to customers or unapplied customer balances'},
    {code:'3000',name:"Owner's Capital",type:'Equity',normal:'credit',description:'Owner or partner capital introduced'},
    {code:'3100',name:'Retained Earnings',type:'Equity',normal:'credit',description:'Accumulated prior-period profits or losses'},
    {code:'4000',name:'Sales Revenue',type:'Income',normal:'credit',description:'Sales excluding GST'},
    {code:'4050',name:'Sales Returns',type:'Income',normal:'debit',description:'Taxable value of customer returns'},
    {code:'5000',name:'Cost of Goods Sold',type:'Expense',normal:'debit',description:'Cost of stock sold, based on batch cost'},
    {code:'6000',name:'Rent Expense',type:'Expense',normal:'debit',description:'Rent and premises cost'},
    {code:'6010',name:'Salaries & Wages',type:'Expense',normal:'debit',description:'Employee salaries and wages'},
    {code:'6020',name:'Electricity Expense',type:'Expense',normal:'debit',description:'Electricity and utilities'},
    {code:'6030',name:'Internet & Telephone',type:'Expense',normal:'debit',description:'Internet and telephone charges'},
    {code:'6040',name:'Marketing & Advertising',type:'Expense',normal:'debit',description:'Marketing and advertising expenses'},
    {code:'6050',name:'Travel & Conveyance',type:'Expense',normal:'debit',description:'Travel and conveyance'},
    {code:'6060',name:'Fuel Expense',type:'Expense',normal:'debit',description:'Fuel and vehicle running costs'},
    {code:'6070',name:'Repairs & Maintenance',type:'Expense',normal:'debit',description:'Repairs and maintenance'},
    {code:'6080',name:'Office Supplies',type:'Expense',normal:'debit',description:'Office and shop supplies'},
    {code:'6090',name:'Professional Fees',type:'Expense',normal:'debit',description:'Professional and consultancy fees'},
    {code:'6100',name:'Bank Charges',type:'Expense',normal:'debit',description:'Bank and payment charges'},
    {code:'6110',name:'Courier & Delivery',type:'Expense',normal:'debit',description:'Courier and delivery expenses'},
    {code:'6120',name:'Software & Subscriptions',type:'Expense',normal:'debit',description:'Software and recurring subscriptions'},
    {code:'6130',name:'Staff Welfare',type:'Expense',normal:'debit',description:'Staff welfare and food expenses'},
    {code:'6140',name:'Insurance Expense',type:'Expense',normal:'debit',description:'Insurance expenses'},
    {code:'6190',name:'Other Operating Expenses',type:'Expense',normal:'debit',description:'Other operating expenses'}
  ];
  const expenseAccount:Record<string,string> = {
    'Rent':'6000','Salaries & wages':'6010','Electricity':'6020','Internet & telephone':'6030',
    'Marketing & advertising':'6040','Travel & conveyance':'6050','Fuel':'6060',
    'Repairs & maintenance':'6070','Office supplies':'6080','Professional fees':'6090',
    'Bank charges':'6100','Courier & delivery':'6110','Software & subscriptions':'6120',
    'Food & staff welfare':'6130','Insurance':'6140','Other':'6190'
  };
  export const accountByCode = new Map(accounts.map(a=>[a.code,a]));
  export const today = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  export const round = (n:number) => Math.round((Number(n)||0)*100)/100;
  export const num = (v:unknown) => Number(v ?? 0) || 0;
  export const money = (n:number) => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2,maximumFractionDigits:2}).format(Number.isFinite(n)?n:0);
  export const dateValue = (v:unknown, fallback='') => {
    if(typeof v==='string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0,10);
    if(v && typeof (v as {toDate?:()=>Date}).toDate==='function') return (v as {toDate:()=>Date}).toDate().toISOString().slice(0,10);
    if(v instanceof Date) return v.toISOString().slice(0,10);
    return fallback || today();
  };
  export const modeAccount = (mode:string) => {
    const m=mode.toLowerCase();
    if(m==='cash') return '1000';
    if(m==='card') return '1030';
    if(m==='upi') return '1010';
    return '1020';
  };
  export const bankLine = (mode:string, amount:number, side:'debit'|'credit', memo:string):JournalLine => makeLine(modeAccount(mode),side==='debit'?amount:0,side==='credit'?amount:0,memo);
  export function makeLine(code:string,debit:number,credit:number,memo=''):JournalLine {
    const a=accountByCode.get(code) ?? accounts[accounts.length-1];
    return {accountCode:a.code,accountName:a.name,accountType:a.type,debit:round(debit),credit:round(credit),memo};
  }
  export function roundLines(lines:JournalLine[]) { return lines.filter(l=>l.debit>0.001||l.credit>0.001); }
  export function pushEntry(out:Journal[],warnings:string[],entry:Omit<Journal,'debitTotal'|'creditTotal'>) {
    const lines=roundLines(entry.lines);
    const debitTotal=round(lines.reduce((s,l)=>s+l.debit,0));
    const creditTotal=round(lines.reduce((s,l)=>s+l.credit,0));
    if(!lines.length) return;
    if(Math.abs(debitTotal-creditTotal)>0.03){warnings.push(`${entry.entryNo}: unbalanced source entry (${money(debitTotal)} Dr / ${money(creditTotal)} Cr)`);return;}
    out.push({...entry,lines,debitTotal,creditTotal});
  }
  export function saleSplit(items:Record<string,any>[],fallbackTotal:number) {
    let taxable=0,tax=0;
    for(const item of items){
      const gross=num(item.lineTotal ?? (num(item.quantity)*num(item.unitPrice)));
      const rate=num(item.gstRate);
      const base=rate>0?round(gross/(1+rate/100)):round(gross);
      taxable+=base; tax+=gross-base;
    }
    if(!items.length) return {taxable:round(fallbackTotal),tax:0,total:round(fallbackTotal)};
    return {taxable:round(taxable),tax:round(tax),total:round(taxable+tax)};
  }
  // POS records both modes as unpaid. Only linked receipts identify a collection account.
  export const isReceivable = (mode:unknown) => ['credit','cod'].includes(String(mode??'').trim().toLowerCase());
  // Only a correctly paired cancellation movement may reverse an original sale stock-out.
  export function cancellationPairs(sales:Raw[],movements:Raw[]){
    const saleById=new Map(sales.map(r=>[r.id,r.data]));
    const originalById=new Map(movements.filter(r=>r.data.type==='sales_out').map(r=>[r.id,r.data]));
    const valid=new Map<string,string>(),counts=new Map<string,number>();
    for(const r of movements){
      const v=r.data;if(v.type!=='invoice_cancel_reversal'||v.sourceType!=='invoice_cancel')continue;
      const o=originalById.get(String(v.reversalOfMovementId??'')),s=saleById.get(String(v.sourceId??''));
      if(!o||!s||s.status!=='cancelled'||s.cancellationId!==v.sourceId||v.cancellationId!==v.sourceId||o.sourceId!==v.sourceId||o.sourceType!=='pos_sale'||o.referenceNo!==v.referenceNo||s.invoiceNo!==v.referenceNo||o.batchId!==v.batchId||o.productId!==v.productId||Number(o.quantity)!==Number(v.quantity)||!(Number(v.quantity)>0)||(o.unitCost!=null&&Number(o.unitCost)!==Number(v.unitCost)))continue;
      const key=String(v.reversalOfMovementId);counts.set(key,(counts.get(key)??0)+1);valid.set(r.id,key);
    }
    for(const [rev,original] of valid)if(counts.get(original)!==1)valid.delete(rev);
    return valid;
  }

  export function buildOperationalEntries(data:{sales:Raw[];receipts:Raw[];creditNotes:Raw[];purchases:Raw[];supplierPayments:Raw[];debitNotes:Raw[];expenses:Raw[];movements:Raw[];batches:Raw[]}) {
    const out:Journal[]=[]; const warnings:string[]=[];
    const saleById=new Map(data.sales.map(s=>[s.id,s.data]));
    const batchById=new Map(data.batches.map(b=>[b.id,b.data]));
    const receiptBySale=new Map<string,number>();
    const cancelledMovements=cancellationPairs(data.sales,data.movements);


    // POS SALES: direct collections debit cash/bank; credit sales debit receivables.
    for(const row of data.sales){
      const v=row.data; if(String(v.status??'completed')!=='completed') continue;
      const total=num(v.total??v.subtotal); if(total<=0) continue;
      const items=Array.isArray(v.items)?v.items as Record<string,any>[]:[];
      const split=saleSplit(items,total);
      const mode=String(v.paymentMode??'UPI');
      const lines:JournalLine[]=[];
      if(isReceivable(mode)) lines.push(makeLine('1100',total,0,'Customer invoice'));
      else if(mode.trim().toLowerCase()==='split'){
        const paid=directPaidParts(v);
        if(paid.issue){warnings.push(String(v.invoiceNo??row.id)+': '+paid.issue+'; payment ledger requires source correction.');lines.push(makeLine('1040',total,0,'Unclassified split collection pending source review'));}
        else {
          const accountsPaid=new Map<string,number>();
          for(const part of paid.parts){const account=modeAccount(part.method);accountsPaid.set(account,(accountsPaid.get(account)??0)+part.paise);}
          for(const [account,paise] of accountsPaid)lines.push(makeLine(account,paise/100,0,'POS split collection'));
        }
      } else lines.push(bankLine(mode,total,'debit','POS collection'));
      lines.push(makeLine('4000',0,split.taxable,'Taxable sales'));
      if(split.tax>0) lines.push(makeLine('2100',0,split.tax,'Output GST'));
      const date=dateValue(v.saleDate,v.createdAt?dateValue(v.createdAt):today());
      pushEntry(out,warnings,{id:`sale-${row.id}`,entryNo:String(v.invoiceNo??row.id),date,reference:String(v.invoiceNo??row.id),description:`POS sale · ${String(v.channel??'store').toUpperCase()} · ${String(v.customerName??'Walk-in customer')}`,source:'POS sale',lines,createdAt:v.createdAt,manual:false});
    }

    // CUSTOMER RECEIPTS against Credit or COD invoices.
    for(const row of data.receipts){
      const v=row.data; const amount=num(v.amount); if(amount<=0) continue;
      const sale=saleById.get(String(v.saleId??''));
      if(sale && !isReceivable(sale.paymentMode)) continue;
      if(String(sale?.paymentMode??'').trim().toLowerCase()==='cod' && (
        sale?.status!=='completed' || !sale.customerId || v.customerId!==sale.customerId ||
        (v.invoiceNo && v.invoiceNo!==sale.invoiceNo) ||
        !['Cash','UPI','Card','Bank transfer','Cheque'].includes(v.paymentMode)
      )){
        warnings.push('COD receipt '+row.id+' requires customer, invoice or tender reconciliation.');
        continue;
      }
      const id=String(v.saleId??'');
      receiptBySale.set(id,round((receiptBySale.get(id)??0)+amount));
      const mode=String(v.paymentMode??'Bank transfer');
      const lines=[bankLine(mode,amount,'debit','Customer receipt'),makeLine('1100',0,amount,'Settle accounts receivable')];
      const date=dateValue(v.receiptDate,v.createdAt?dateValue(v.createdAt):today());
      pushEntry(out,warnings,{id:`receipt-${row.id}`,entryNo:String(v.receiptNo??row.id),date,reference:String(v.receiptNo??row.id),description:`Customer receipt · ${String(v.customerName??'Customer')} · ${String(v.invoiceNo??'')}`,source:'Customer receipt',lines,createdAt:v.createdAt,manual:false});
    }

    // SALES CREDIT NOTES. Credit notes first reduce AR; any excess becomes customer credit liability.
    const notesBySale=new Map<string,Raw[]>();
    for(const r of data.creditNotes){const saleId=String(r.data.saleId??'');const arr=notesBySale.get(saleId)??[];arr.push(r);notesBySale.set(saleId,arr);}
    for(const [saleId,notes] of notesBySale){
      const sale=saleById.get(saleId)??{};
      const total=num(sale.total);
      const mode=String(sale.paymentMode??'Credit').toLowerCase();
      const initialAr=isReceivable(mode)?total:0;
      const receiptTotal=isReceivable(mode)?(receiptBySale.get(saleId)??0):0;
      const salePaid=num(sale.paidAmount);
      // COD paidAmount mirrors receipts. Never book missing evidence as a second payment.
      const extraPaid=mode==='credit'?Math.max(0,round(salePaid-receiptTotal)):0;
      let arRemaining=Math.max(0,round(initialAr-receiptTotal-extraPaid));
      notes.sort((a,b)=>dateValue(a.data.returnDate).localeCompare(dateValue(b.data.returnDate)));
      for(const r of notes){
        const v=r.data; const amount=num(v.totalAmount); if(amount<=0) continue;
        const taxable=num(v.taxableAmount)||amount; const gst=num(v.taxAmount);
        const arPart=Math.min(arRemaining,amount); const creditPart=round(amount-arPart); arRemaining=round(arRemaining-arPart);
        const lines=[makeLine('4050',taxable,0,'Sales return / credit note')];
        if(gst>0) lines.push(makeLine('2100',gst,0,'Reverse output GST'));
        if(arPart>0) lines.push(makeLine('1100',0,arPart,'Reduce customer receivable'));
        if(creditPart>0) lines.push(makeLine('2200',0,creditPart,'Customer credit balance'));
        const date=dateValue(v.returnDate,v.createdAt?dateValue(v.createdAt):today());
        pushEntry(out,warnings,{id:`credit-note-${r.id}`,entryNo:String(v.creditNoteNo??r.id),date,reference:String(v.creditNoteNo??r.id),description:`Sales return · ${String(v.invoiceNo??'')} · ${String(v.productName??'')}`,source:'Sales credit note',lines,createdAt:v.createdAt,manual:false});
      }
    }

    // SUPPLIER PURCHASE INVOICES: inventory / goods-in-transit and input GST against payables.
    for(const row of data.purchases){
      const v=row.data; const total=num(v.totalAmount); if(total<=0||v.status==='void') continue;
      const taxable=num(v.taxableTotal)||Math.max(0,round(total-num(v.cgstTotal)-num(v.sgstTotal)-num(v.igstTotal)));
      const tax=round(num(v.cgstTotal)+num(v.sgstTotal)+num(v.igstTotal)) || round(total-taxable);
      const lines=[makeLine('1200',taxable,0,'Supplier purchase / goods in transit')];
      if(tax>0) lines.push(makeLine('1300',tax,0,'Input GST – assumed recoverable'));
      lines.push(makeLine('2000',0,total,'Supplier payable'));
      const date=dateValue(v.invoiceDate,v.createdAt?dateValue(v.createdAt):today());
      pushEntry(out,warnings,{id:`purchase-${row.id}`,entryNo:String(v.purchaseNo??row.id),date,reference:String(v.supplierInvoiceNo??v.purchaseNo??row.id),description:`Supplier purchase · ${String(v.supplierName??'Supplier')}`,source:'Purchase invoice',lines,createdAt:v.createdAt,manual:false});
    }

    // SUPPLIER PAYMENTS.
    for(const row of data.supplierPayments){
      const v=row.data; const amount=num(v.amount); if(amount<=0) continue;
      const mode=String(v.paymentMode??'Bank transfer');
      const lines=[makeLine('2000',amount,0,'Settle supplier payable'),bankLine(mode,amount,'credit','Supplier payment')];
      const date=dateValue(v.paymentDate,v.createdAt?dateValue(v.createdAt):today());
      pushEntry(out,warnings,{id:`supplier-payment-${row.id}`,entryNo:String(v.paymentNo??row.id),date,reference:String(v.paymentNo??row.id),description:`Supplier payment · ${String(v.supplierName??'Supplier')} · ${String(v.purchaseNo??'')}`,source:'Supplier payment',lines,createdAt:v.createdAt,manual:false});
    }

    // SUPPLIER DEBIT NOTES / PURCHASE RETURNS.
    for(const row of data.debitNotes){
      const v=row.data; const total=num(v.totalAmount); if(total<=0) continue;
      const taxable=num(v.taxableAmount)||total; const tax=num(v.taxAmount);
      const lines=[makeLine('2000',total,0,'Reduce supplier payable'),makeLine('1200',0,taxable,'Reverse returned inventory')];
      if(tax>0) lines.push(makeLine('1300',0,tax,'Reverse input GST'));
      const date=dateValue(v.returnDate,v.createdAt?dateValue(v.createdAt):today());
      pushEntry(out,warnings,{id:`supplier-debit-${row.id}`,entryNo:String(v.debitNoteNo??row.id),date,reference:String(v.debitNoteNo??row.id),description:`Purchase return · ${String(v.supplierName??'Supplier')} · ${String(v.productName??'')}`,source:'Supplier debit note',lines,createdAt:v.createdAt,manual:false});
    }

    // OPERATING EXPENSES.
    for(const row of data.expenses){
      const v=row.data;if(counterExpenseDuplicateVoid(v))continue; const total=num(v.totalAmount); if(total<=0) continue;
      const taxable=num(v.taxableAmount); const gst=num(v.gstAmount); const itc=v.itcEligible?Math.min(gst,num(v.itcAmount)||gst):0;
      const expenseCode=String(v.expenseNature??'operating')==='capital'?'1500':(String(v.ledgerAccountCode??'') && accountByCode.get(String(v.ledgerAccountCode))?.type==='Expense' ? String(v.ledgerAccountCode) : expenseAccount[String(v.category??'Other')]??'6190');
      const expenseValue=round(total-itc);
      const allocation=String(v.allocationType??'shared')==='direct'?'Direct':'Indirect / shared';
      const nature=String(v.expenseNature??'operating');
      const lines=[makeLine(expenseCode,expenseValue,0,`${nature==='capital'?'Capital asset':'Operating expense'} · ${allocation} · ${String(v.description??v.category??'Expense')}`)];
      if(itc>0) lines.push(makeLine('1300',itc,0,'Potentially recoverable input GST; verify eligibility'));
      const paid = v.paidAmount===undefined ? total : Math.max(0,Math.min(total,num(v.paidAmount)));
      const outstanding = round(total-paid);
      if(paid>0) lines.push(bankLine(String(v.paymentMode??'Bank transfer'),paid,'credit','Expense payment made'));
      if(outstanding>0) lines.push(makeLine('2000',0,outstanding,'Unpaid expense payable'));
      const date=dateValue(v.expenseDate,v.createdAt?dateValue(v.createdAt):today());
      pushEntry(out,warnings,{id:`expense-${row.id}`,entryNo:String(v.expenseNo??row.id),date,reference:String(v.expenseNo??row.id),description:`${String(v.category??'Expense')} · ${String(v.description??'')}`,source:'Expense',lines,createdAt:v.createdAt,manual:false});
    }

    // COST OF GOODS SOLD from batch-level sale-out movements. Goods receipts are not reposted here.
    for(const row of data.movements){
      const v=row.data; const type=String(v.type??'');
      const adjusted=type==='physical_count_adjustment'&&v.sourceType==='pos_invoice_edit';
      if(adjusted){
        const sale=saleById.get(String(v.sourceId));
        const batch=batchById.get(String(v.batchId));
        if(!sale?.adjustedStock||sale.invoiceNo!==v.referenceNo||!v.editHistoryId||!batch||batch.productId!==v.productId||!['in','out'].includes(String(v.stockDirection))){
          warnings.push('Review unmatched invoice stock adjustment '+row.id);
          continue;
        }
      }
      const cancellation=type==='invoice_cancel_reversal';
      if(cancellation&&!cancelledMovements.has(row.id)){warnings.push('Review unmatched invoice cancellation movement '+row.id);continue;}
      if(!adjusted&&!cancellation&&type!=='sales_out'&&type!=='customer_return_in') continue;
      const batch=batchById.get(String(v.batchId??''))??{};
      const quantity=num(v.quantity); const cost=num(v.unitCost)||num(batch.unitCost);
      if(quantity<=0||cost<=0) continue;
      const value=round(quantity*cost); const isReturn=type==='customer_return_in'||cancellation||(adjusted&&v.stockDirection==='in');
      const lines=isReturn
        ? [makeLine('1200',value,0,'Resalable customer return to inventory'),makeLine('5000',0,value,'Reverse cost of goods sold')]
        : [makeLine('5000',value,0,'Cost of goods sold – batch cost'),makeLine('1200',0,value,'Reduce inventory asset')];
      // Preserve the original stock posting date and timestamp; only the COGS reporting day
      // follows a verified date-only sale correction for its exact linked original movement.
      const linkedSale=type==='sales_out'&&v.sourceType==='pos_sale'?saleById.get(String(v.sourceId??'')):undefined;
      const correctedDay=linkedSale?.saleDateCorrectionId&&linkedSale.invoiceNo===v.referenceNo&&
        /^\d{4}-\d{2}-\d{2}$/.test(String(linkedSale.saleDate??'')) ? linkedSale.saleDate : '';
      const date=dateValue(correctedDay||v.movementDate,v.createdAt?dateValue(v.createdAt):today());
      pushEntry(out,warnings,{id:`movement-${row.id}`,entryNo:String(v.referenceNo??row.id),date,reference:String(v.referenceNo??row.id),description:`${isReturn?'Returned stock cost':'COGS'} · ${String(v.productName??'Product')} · Batch ${String(v.batchNo??'')}`,source:adjusted?'COGS':isReturn?'Sales return stock':'COGS',lines,createdAt:v.createdAt,manual:false});
    }
    return {entries:out,warnings};
  }

  export function buildReconciliationIssues(data:{sales:Raw[];receipts:Raw[];creditNotes:Raw[];movements:Raw[]}) {
    const issues:ReconciliationIssue[]=[];
    const completed=data.sales.filter(r=>String(r.data.status??'completed')==='completed');
    const cancelledOriginals=new Set(cancellationPairs(data.sales,data.movements).values());
    const saleByInvoice=new Map<string,Raw[]>();
    const saleById=new Map(data.sales.map(r=>[r.id,r]));
    for(const sale of completed){
      const invoice=String(sale.data.invoiceNo??'').trim();
      if(!invoice){issues.push({id:`sale-no-invoice-${sale.id}`,severity:'warning',area:'POS sale',reference:sale.id,detail:'Completed sale has no invoice number.'});continue;}
      const list=saleByInvoice.get(invoice)??[];list.push(sale);saleByInvoice.set(invoice,list);
    }
    for(const [invoice,list] of saleByInvoice) if(list.length>1) issues.push({id:`duplicate-invoice-${invoice}`,severity:'error',area:'POS sale',reference:invoice,detail:`${list.length} completed sales records share this invoice number.`});
    for(const row of data.movements){
      const v=row.data; if(String(v.type??'')!=='sales_out') continue;
      const invoice=String(v.referenceNo??'').trim();
      if(!cancelledOriginals.has(row.id)&&(!invoice||!saleByInvoice.has(invoice))) issues.push({id:`orphan-movement-${row.id}`,severity:'error',area:'Stock movement',reference:invoice||row.id,detail:'Sales stock-out movement does not match a completed POS invoice.'});
      const qty=num(v.quantity);
      if(!String(v.batchId??'').trim()||!String(v.productId??'').trim()||qty<=0) issues.push({id:`incomplete-movement-${row.id}`,severity:'error',area:'Stock movement',reference:invoice||row.id,detail:'Sales stock-out is missing a batch ID, product ID or positive quantity.'});
    }
    for(const row of data.receipts){
      const saleId=String(row.data.saleId??'').trim();
      if(!saleId||!saleById.has(saleId)) issues.push({id:`orphan-receipt-${row.id}`,severity:'error',area:'Customer receipt',reference:String(row.data.receiptNo??row.id),detail:'Receipt does not link to an existing sale record.'});
      if(num(row.data.amount)<=0) issues.push({id:`invalid-receipt-${row.id}`,severity:'warning',area:'Customer receipt',reference:String(row.data.receiptNo??row.id),detail:'Receipt amount is zero or negative.'});
    }
    for(const row of data.creditNotes){
      const saleId=String(row.data.saleId??'').trim();
      if(!saleId||!saleById.has(saleId)) issues.push({id:`orphan-credit-${row.id}`,severity:'error',area:'Sales credit note',reference:String(row.data.creditNoteNo??row.id),detail:'Credit note does not link to an existing sale record.'});
      if(num(row.data.totalAmount)<=0) issues.push({id:`invalid-credit-${row.id}`,severity:'warning',area:'Sales credit note',reference:String(row.data.creditNoteNo??row.id),detail:'Credit note amount is zero or negative.'});
    }
    for(const row of data.movements){
      const v=row.data; const type=String(v.type??'');
      if(['sales_out','customer_return_in','customer_return_quarantine','purchase_return_out','purchase_receipt_in','manual_in','manual_out'].includes(type) && (!String(v.sourceType??'').trim()||!String(v.sourceId??'').trim()))
        issues.push({id:`legacy-source-${row.id}`,severity:'info',area:'Stock movement',reference:String(v.referenceNo??row.id),detail:'Movement has no standardized source metadata; treat as a legacy record and verify its original document manually.'});
    }
    return issues;
  }
  export function buildPaymentAudit(data:{sales:Raw[];receipts:Raw[]}) {
    const issues:PaymentIssue[]=[];
    const receiptsBySale=new Map<string,number>();
    for(const row of data.receipts){
      const v=row.data; const saleId=String(v.saleId??'').trim();
      if(saleId) receiptsBySale.set(saleId,round((receiptsBySale.get(saleId)??0)+num(v.amount)));
      if(!saleId || num(v.amount)<=0) issues.push({id:`payment-receipt-invalid-${row.id}`,severity:'error',reference:String(v.receiptNo??row.id),customer:String(v.customerName??'Unknown customer'),mode:String(v.paymentMode??'—'),detail:!saleId?'Receipt is not linked to a sale.':'Receipt amount must be greater than zero.',amount:num(v.amount)});
    }
    const totals={card:0,upi:0,cash:0,transfer:0,credit:0,cod:0,paidSales:0,receipts:0};
    for(const row of data.receipts) totals.receipts=round(totals.receipts+num(row.data.amount));
    for(const row of data.sales){
      const v=row.data; if(String(v.status??'completed')!=='completed') continue;
      const total=num(v.total??v.subtotal); if(total<=0) continue;
      const mode=String(v.paymentMode??'').trim(); const normalized=mode.toLowerCase();
      const creditNotes=num(v.creditNoteAmount); const netTotal=round(Math.max(0,total-creditNotes));
      const paid=Number.isFinite(v.paidAmount)?round(num(v.paidAmount)):(normalized==='credit'||normalized==='cod'?0:total);
      const balance=Number.isFinite(v.balanceDue)?round(num(v.balanceDue)):round(Math.max(0,netTotal-paid));
      const receiptTotal=round(receiptsBySale.get(row.id)??0);
      const reference=String(v.invoiceNo??row.id); const customer=String(v.customerName??'Walk-in customer');
      if(normalized==='card') totals.card=round(totals.card+Math.max(0,paid));
      else if(normalized==='upi') totals.upi=round(totals.upi+Math.max(0,paid));
      else if(normalized==='cash') totals.cash=round(totals.cash+Math.max(0,paid));
      else if(normalized==='credit') totals.credit=round(totals.credit+Math.max(0,balance));
      else if(normalized==='cod') totals.cod=round(totals.cod+Math.max(0,balance));
      else if(normalized==='split'){
       const portions=directPaidParts(v);
       if(portions.issue)issues.push({id:`payment-split-${row.id}`,severity:'error',reference,customer,mode,detail:portions.issue,amount:total});
       else for(const part of portions.parts){const key=part.method==='Cash'?'cash':part.method==='UPI'?'upi':part.method==='Card'?'card':'transfer';totals[key]=round(totals[key]+part.paise/100);}
      }
      else totals.transfer=round(totals.transfer+Math.max(0,paid));
      totals.paidSales=round(totals.paidSales+Math.max(0,paid));
      if(paid < -0.009 || balance < -0.009) issues.push({id:`payment-negative-${row.id}`,severity:'error',reference,customer,mode:mode||'—',detail:'Recorded paid amount or balance due is negative.',amount:Math.min(paid,balance)});
      if(paid>netTotal+0.02) issues.push({id:`payment-overpaid-${row.id}`,severity:'error',reference,customer,mode:mode||'—',detail:`Paid amount ${money(paid)} exceeds invoice value after credit notes ${money(netTotal)}.`,amount:paid-netTotal});
      if(Math.abs(round(paid+balance-netTotal))>0.02) issues.push({id:`payment-equation-${row.id}`,severity:'error',reference,customer,mode:mode||'—',detail:`Paid amount plus balance due (${money(round(paid+balance))}) does not equal invoice value after credit notes (${money(netTotal)}).`,amount:Math.abs(round(paid+balance-netTotal))});
      const status=String(v.paymentStatus??'').toLowerCase();
      if(status && ((status==='paid'&&balance>0.02)||(status==='unpaid'&&paid>0.02)||(status==='partial'&&(paid<=0.02||balance<=0.02)))) issues.push({id:`payment-status-${row.id}`,severity:'warning',reference,customer,mode:mode||'—',detail:`Payment status is “${status}” but paid/balance amounts indicate a different state.`,amount:balance});
      if(receiptTotal>paid+0.02) issues.push({id:`payment-receipts-exceed-${row.id}`,severity:'error',reference,customer,mode:mode||'—',detail:`Linked customer receipts (${money(receiptTotal)}) exceed the sale's recorded paid amount (${money(paid)}).`,amount:receiptTotal-paid});
      if(isReceivable(normalized) && Math.abs(receiptTotal-paid)>0.009 && (receiptTotal>0||paid>0)) issues.push({id:`payment-receipt-total-${row.id}`,severity:'warning',reference,customer,mode,detail:`Linked receipts total ${money(receiptTotal)} while the sale records ${money(paid)} paid. Check legacy opening payments or missing receipts.`,amount:Math.abs(receiptTotal-paid)});
      if(creditNotes>total+0.02) issues.push({id:`payment-credit-note-${row.id}`,severity:'error',reference,customer,mode:mode||'—',detail:'Recorded credit-note amount exceeds the original invoice total.',amount:creditNotes-total});
      if(!mode) issues.push({id:`payment-mode-${row.id}`,severity:'warning',reference,customer,mode:'—',detail:'Completed sale has no payment mode recorded.',amount:total});
    }
    return {issues,totals};
  }
