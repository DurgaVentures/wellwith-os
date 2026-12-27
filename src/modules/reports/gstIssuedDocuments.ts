// Separate document-number history; never contributes to taxable outward sales.
type Raw={id:string;data:Record<string,any>};
const validDay=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const dateFrom=(v:unknown)=>{try{const d=v instanceof Date?v:(v as {toDate?:()=>Date})?.toDate?.();return d&&Number.isFinite(d.getTime())?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(d):'';}catch{return ''}};
export type IssuedDocumentRow={id:string;invoiceNo:string;issueDate:string;channel:string;status:string;cancelledAt:string;cancellationId:string;replacementInvoiceNo:string;originalInvoiceNo:string;linkStatus:string;duplicate:boolean};
export function gstIssuedDocuments(sales:Raw[]):IssuedDocumentRow[]{
 const map=new Map(sales.map(s=>[s.id,s.data])),numbers=new Map<string,number>();
 for(const s of sales){const n=s.data.invoiceNo;if(typeof n==='string'&&n.trim())numbers.set(n,(numbers.get(n)??0)+1);}
 return sales.map(({id,data:s})=>{
  const invoiceNo=typeof s.invoiceNo==='string'?s.invoiceNo:'',status=String(s.status??'unknown').toLowerCase(),issueDate=validDay(s.invoiceIssueDate)?s.invoiceIssueDate:'';
  const next=typeof s.replacementSaleId==='string'?map.get(s.replacementSaleId):undefined,prior=typeof s.invoiceReplacement?.originalSaleId==='string'?map.get(s.invoiceReplacement.originalSaleId):undefined;
  const linkedNext=!!next&&status==='cancelled'&&s.channel==='store'&&next.channel==='exhibition'&&s.cancellationId===id&&typeof s.replacementReceiptId==='string'&&/^[a-f0-9]{64}$/.test(s.replacementReceiptId)&&next.invoiceReplacement?.receiptId===s.replacementReceiptId&&next.invoiceNo===s.replacementInvoiceNo&&next.invoiceReplacement?.originalSaleId===id&&next.invoiceReplacement?.originalInvoiceNo===invoiceNo;
  const linkedPrior=!!prior&&prior.status==='cancelled'&&prior.channel==='store'&&s.channel==='exhibition'&&prior.cancellationId===s.invoiceReplacement?.originalSaleId&&typeof prior.replacementReceiptId==='string'&&/^[a-f0-9]{64}$/.test(prior.replacementReceiptId)&&s.invoiceReplacement?.receiptId===prior.replacementReceiptId&&prior.replacementSaleId===id&&prior.replacementInvoiceNo===invoiceNo&&prior.invoiceNo===s.invoiceReplacement?.originalInvoiceNo;
  const duplicate=!!invoiceNo&&(numbers.get(invoiceNo)??0)>1;
  return {id,invoiceNo,issueDate,channel:String(s.channel??''),status,cancelledAt:dateFrom(s.cancelledAt),cancellationId:typeof s.cancellationId==='string'?s.cancellationId:'',replacementInvoiceNo:linkedNext?String(next!.invoiceNo):'',originalInvoiceNo:linkedPrior?String(prior!.invoiceNo):'',linkStatus:s.replacementSaleId||s.invoiceReplacement?(linkedNext||linkedPrior?'Reciprocal links match':'Link requires review'):'',duplicate};
 }).sort((a,b)=>a.issueDate.localeCompare(b.issueDate)||a.invoiceNo.localeCompare(b.invoiceNo)||a.id.localeCompare(b.id));
}
export const documentCsvCell=(v:unknown)=>{let s=String(v??'');if(/^[\s\p{Cc}\p{Cf}]*[=+@-]/u.test(s))s="'"+s;return s;};
