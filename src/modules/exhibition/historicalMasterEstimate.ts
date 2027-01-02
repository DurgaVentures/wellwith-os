// Explicitly illustrative, current Product Master values only. Never writes an
// invoice or replaces actual recorded batch COGS. Karavali and later retain
// actual batch evidence only, even when that evidence is incomplete.
import {isDate,type Raw,type EventPeriod} from '../../../functions/src/exhibition/exhibitionPredictorMath';
import type {ExhibitionPnl} from './exhibitionPnl';
export const MASTER_HISTORY_CUTOFF='2026-12-19'; // owner: start batch-based reporting at Karavali
export const historicalMasterEligible=(e:EventPeriod,asOf:string)=>isDate(e.startDate)&&isDate(e.endDate)&&e.startDate<MASTER_HISTORY_CUTOFF&&e.endDate<asOf;
const text=(v:unknown)=>typeof v==='string'?v:'';
const paise=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-4?Math.round(v*100):null;
const amount=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0&&v<=1e6;
const same=(a:number,b:number)=>Math.abs(a-b)<=1e-7;
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const safeSku=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&v.trim()===v;
// Verified legacy display aliases only, scoped to completed pre-Karavali reports.
// The original immutable document IDs match the current Master rows exactly.
// Never use these aliases for a new sale, a different product ID or a changed pack.
const HISTORICAL_MASTER_ALIASES=[
 {id:'GuaXILDu4T1NOFgwLQE9',oldSku:'Dry BerrY Powder',oldNames:['Dry Berry Powder 100gms'],sku:'powder',name:'Sea Buckthorn Dry Berry Powder 100gm',pieces:0},
 {id:'YazyWiFCli382aU073YG',oldSku:'Gummies',oldNames:['Gummies 60','SEA BUCKTHORN GUMMIES WITH NATURAL SUGAR (FOS)'],sku:'Gummies 60',name:'SEA BUCKTHORN GUMMIES WITH NATURAL SUGAR (FOS) 60 GUMMIES',pieces:60},
 {id:'io9TuFLjlrmxG0EDVSth',oldSku:'Omega',oldNames:['Omega Foot Cream'],sku:'foot cream',name:'Sea Buckthorn Foot cream 50gm',pieces:0},
 {id:'71CLRWpat2xFfudoNVzM',oldSku:'Strect SCare',oldNames:['Stretch & Scar Cream'],sku:'stretch scar',name:'STRETCH & SCAR CREAM 50GM',pieces:0},
] as const;
function verifiedHistoricalAlias(l:any,m:Raw,bySku:Map<string,Raw[]>):boolean {
 const a=HISTORICAL_MASTER_ALIASES.find(a=>a.id===l?.productId);
 if(!a||m.id!==a.id||l.sku!==a.oldSku||!a.oldNames.some(n=>n===l.productName)||m.data.sku!==a.sku||m.data.name!==a.name||m.data.unit!=='pcs'||(m.data.piecesPerPack??0)!==a.pieces)return false;
 if((bySku.get(a.oldSku)??[]).some(p=>p.id!==a.id)||(bySku.get(a.sku)??[]).some(p=>p.id!==a.id))return false;
 if(l.saleUnit==='piece')return a.pieces===60&&l.unit==='piece'&&l.piecesPerPack===60;
 if(l.saleUnit!=='pack'||l.unit!=='pcs'||l.piecesPerPack!=null&&l.piecesPerPack!==0&&l.piecesPerPack!==a.pieces)return false;
 // Explicit recorded pack sale; lineEstimate independently validates quantities.
 return a.pieces===0||l.productName==='SEA BUCKTHORN GUMMIES WITH NATURAL SUGAR (FOS)';
}
const uniq=(rows:Raw[])=>new Set(rows.map(r=>r.id)).size===rows.length;
const safe=(a:number,b:number)=>{const n=a+b;return Number.isSafeInteger(n)?n:null;};
export function masterEstimateCohort(event:EventPeriod,asOf:string,sales:Raw[],actual:ExhibitionPnl){
 const excluded=new Set(actual.exceptionRows.map(r=>r.id));
 return sales.filter(r=>!excluded.has(r.id)&&r.data.exhibitionId===event.id&&r.data.channel==='exhibition'&&r.data.status==='completed'&&isDate(r.data.saleDate)&&r.data.saleDate>=event.startDate&&r.data.saleDate<=event.endDate&&r.data.saleDate<=asOf);
}
export function masterRequests(sales:Raw[]){
 const ids=new Set<string>(),skus=new Set<string>();
 for(const r of sales)for(const line of Array.isArray(r.data.items)?r.data.items:[]){
  if(validId(line?.productId))ids.add(line.productId);
  else if((line?.productId===undefined||line?.productId===null||line?.productId==='')&&safeSku(line?.sku))skus.add(line.sku);
 }
 return {ids:[...ids],skus:[...skus]};
}
type MasterLine={price:number;cost:number;stockQty:number;pieces:number};
function lineEstimate(line:any,master:Record<string,any>,free:boolean):MasterLine|null{
 const q=line?.quantity,stock=line?.stockQuantity,units=line?.saleUnit;
 const cost=paise(master.purchaseCost),retail=paise(master.retailPrice);
 if(!amount(q)||cost===null||cost<=0||units!==undefined&&units!==null&&units!=='pack'&&units!=='piece')return null;
 const pieces=master.piecesPerPack??0;
 if(!Number.isSafeInteger(pieces)||pieces<0)return null;
 const recordedPieces=line.piecesPerPack;
 let stockQty:number,pricePaise:number;
 if(units==='piece'||units==null&&line.unit==='piece'){
  // A current pack size must agree with the saved historical conversion.
  if(!Number.isSafeInteger(q)||!Number.isSafeInteger(recordedPieces)||recordedPieces<=1||pieces!==recordedPieces)return null;
  stockQty=q/recordedPieces;
  const piecePrice=paise(master.piecePrice);
  if(!free&&(piecePrice===null||piecePrice<=0))return null;
  pricePaise=free?0:Math.round(q*piecePrice!);
 }else{
  // Explicit pack lines or non-piece legacy products only. Never guess
  // historical loose pieces from a repacked/current catalog count.
  if(units!=='pack'){
   if(pieces>1&&!(stock!==undefined&&stock!==null&&amount(stock)&&same(stock,q)&&line.unit==='pack'))return null;
   if(line.unit==='piece'||line.unit&&master.unit&&line.unit!==master.unit&&line.unit!=='pack')return null;
  }
  stockQty=q;
  if(!free&&(retail===null||retail<=0))return null;
  pricePaise=free?0:Math.round(q*retail!);
 }
 if(stock!==undefined&&stock!==null&&(!amount(stock)||!same(stock,stockQty)))return null;
 const costPaise=Math.round(stockQty*cost);
 if(!Number.isSafeInteger(pricePaise)||!Number.isSafeInteger(costPaise)||pricePaise<0||costPaise<0)return null;
 return {price:pricePaise,cost:costPaise,stockQty,pieces:units==='piece'||units==null&&line.unit==='piece'?q:0};
}
export type MasterProductEstimate={id:string;sku:string;name:string;packs:number;pieces:number;stockEquivalent:number;freeLines:number;sellingPaise:number;costPaise:number;spreadPaise:number;retailPaise:number|null;piecePricePaise:number|null;purchaseCostPaise:number|null};
export type MasterIdentityReview={key:string;productId:string;sku:string;name:string;unit:string;saleUnit:string;piecesPerPack:number|null;bills:number;quantity:number|null;candidate:{kind:string;id:string;sku:string;name:string;unit:string;piecesPerPack:number|null}|null;candidateAmbiguous:boolean};
export type HistoricalMasterEstimate={identityReviews:MasterIdentityReview[];verifiedAliasLines:number;productRows:MasterProductEstimate[];eligibleBills:number;coveredBills:number;heldBills:number;freeLines:number;coveredMasterSellingPaise:number|null;coveredMasterCostPaise:number|null;coveredSpreadPaise:number|null;recordedExpensesPaise:number|null;inDateEstimatePaise:number|null;heldReasons:Record<string,number>;complete:boolean;unavailableReason?:string};
export function estimateHistoricalMaster(event:EventPeriod,asOf:string,sales:Raw[],actual:ExhibitionPnl,products:Raw[],credits:Raw[],returns:Raw[],progress:Raw[]):HistoricalMasterEstimate{
 const cohort=masterEstimateCohort(event,asOf,sales,actual);
 const result:HistoricalMasterEstimate={identityReviews:[],verifiedAliasLines:0,productRows:[],eligibleBills:cohort.length,coveredBills:0,heldBills:0,freeLines:0,coveredMasterSellingPaise:0,coveredMasterCostPaise:0,coveredSpreadPaise:0,recordedExpensesPaise:actual.expenses,inDateEstimatePaise:null,heldReasons:{},complete:false};
 if(!historicalMasterEligible(event,asOf)||actual.cogs!==null||!actual.valid||!cohort.length||![products,credits,returns,progress].every(uniq)||actual.bills!==cohort.length){
  return {...result,heldBills:cohort.length,coveredMasterSellingPaise:null,coveredMasterCostPaise:null,coveredSpreadPaise:null,unavailableReason:'No complete eligible older in-date invoice cohort / return evidence.'};
 }
 const byId=new Map(products.map(r=>[r.id,r])),bySku=new Map<string,Raw[]>();
 for(const p of products){const sku=text(p.data.sku);if(sku){const arr=bySku.get(sku)??[];arr.push(p);bySku.set(sku,arr);}}
 // Any recorded return is held unless exact net line evidence is available;
 // we never subtract a guessed number of units from a credit-note amount.
 const returnIds=new Set([...credits,...returns,...progress].map(r=>r.data.saleId));
 const productRows=new Map<string,MasterProductEstimate>();
 const reviews=new Map<string,MasterIdentityReview>(),normalize=(v:unknown)=>text(v).normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
 const findMaster=(l:any)=>{const sku=text(l?.sku),id=l?.productId,explicitId=id!==undefined&&id!==null&&id!=='';
  const m=explicitId?(validId(id)?byId.get(id):undefined):safeSku(sku)&&bySku.get(sku)?.length===1?bySku.get(sku)![0]:undefined;
  return m&&(!sku||m.data.sku===sku||explicitId&&verifiedHistoricalAlias(l,m,bySku))?m:undefined;};
 const reviewIdentity=(l:any,seen:Set<string>)=>{
  const productId=validId(l?.productId)?l.productId:'',sku=text(l?.sku),name=text(l?.productName),unit=text(l?.unit),saleUnit=text(l?.saleUnit),piecesPerPack=Number.isSafeInteger(l?.piecesPerPack)&&l.piecesPerPack>0?l.piecesPerPack:null;
  const key=JSON.stringify([productId,sku,name,unit,saleUnit,piecesPerPack]);let item=reviews.get(key);
  if(!item){
   const candidates=products.filter(p=>productId&&p.id===productId||sku&&normalize(p.data.sku)===normalize(sku)||name&&normalize(p.data.name)===normalize(name));
   const p=candidates.length===1?candidates[0]:undefined;
   const candidate=p?{kind:productId===p.id?'Same saved product ID; verify differences':sku&&normalize(p.data.sku)===normalize(sku)?'Normalized SKU; verify identity':'Normalized name; verify identity',id:p.id,sku:text(p.data.sku),name:text(p.data.name),unit:text(p.data.unit),piecesPerPack:Number.isSafeInteger(p.data.piecesPerPack)&&p.data.piecesPerPack>0?p.data.piecesPerPack:null}:null;
   item={key,productId,sku,name,unit,saleUnit,piecesPerPack,bills:0,quantity:0,candidate,candidateAmbiguous:candidates.length>1};reviews.set(key,item);
  }
  if(!seen.has(key)){seen.add(key);item.bills++;}
  if(item.quantity!==null)item.quantity=amount(l?.quantity)?item.quantity+l.quantity:null;
 };
 const hold=(why:string)=>{result.heldBills++;result.heldReasons[why]=(result.heldReasons[why]??0)+1;};
 for(const row of cohort){
  const s=row.data;
  if(returnIds.has(row.id)||s.lastCreditNoteId||s.lastSalesReturnId||s.creditNoteAmount!==undefined&&s.creditNoteAmount!==0){hold('Return or credit: retained units need reconciliation');continue;}
  if(s.adjustedStock||s.saleDateCorrectionId||!Array.isArray(s.items)||!s.items.length||paise(s.total)===null){hold('Corrected or missing invoice line evidence');continue;}
  const seenReview=new Set<string>();for(const l of s.items)if(!findMaster(l))reviewIdentity(l,seenReview);
  let price=0,cost=0,freeLines=0,aliasLines=0,lineGross=0,reason='';const billProducts:MasterProductEstimate[]=[];
  for(const l of s.items){
   const masterRow=findMaster(l),matched=masterRow?.data;
   if(!masterRow||!matched){reason='Missing or conflicting Product Master identity';break;}
   const gross=paise(l?.lineTotal),flag=l?.isFree===true||l?.lineType==='free_item';
   if(gross===null||flag&&gross!==0){reason='Missing or inconsistent free-item/line evidence';break;}
   const free=flag||gross===0,a=lineEstimate(l,matched,free);
   if(!a){reason='Missing master selling price, cost or exact pack/piece quantity';break;}
   const p=safe(price,a.price),c=safe(cost,a.cost),g=safe(lineGross,gross);
   if(p===null||c===null||g===null){reason='Amount exceeds safe precision';break;}
   price=p;cost=c;lineGross=g;if(free)freeLines++;if(l.sku&&matched.sku!==l.sku)aliasLines++;
   billProducts.push({id:masterRow.id,sku:text(matched.sku),name:text(matched.name)||text(l.productName)||text(matched.sku)||'Product',packs:a.pieces?0:a.stockQty,pieces:a.pieces,stockEquivalent:a.stockQty,freeLines:free?1:0,sellingPaise:a.price,costPaise:a.cost,spreadPaise:a.price-a.cost,retailPaise:paise(matched.retailPrice),piecePricePaise:paise(matched.piecePrice),purchaseCostPaise:paise(matched.purchaseCost)});
  }
  if(reason||lineGross!==paise(s.total)){hold(reason||'Incomplete invoice line total');continue;}
  const p=safe(result.coveredMasterSellingPaise!,price),c=safe(result.coveredMasterCostPaise!,cost);
  if(p===null||c===null){hold('Amount exceeds safe precision');continue;}
  result.coveredMasterSellingPaise=p;result.coveredMasterCostPaise=c;result.coveredBills++;result.freeLines+=freeLines;result.verifiedAliasLines+=aliasLines;
  for(const line of billProducts){const old=productRows.get(line.id);if(!old)productRows.set(line.id,line);else{old.packs+=line.packs;old.pieces+=line.pieces;old.stockEquivalent+=line.stockEquivalent;old.freeLines+=line.freeLines;old.sellingPaise+=line.sellingPaise;old.costPaise+=line.costPaise;old.spreadPaise=old.sellingPaise-old.costPaise;}}

 }
 result.identityReviews=[...reviews.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.sku.localeCompare(b.sku)||a.key.localeCompare(b.key));
 result.productRows=[...productRows.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.sku.localeCompare(b.sku));
 if(!result.coveredBills){result.coveredMasterSellingPaise=null;result.coveredMasterCostPaise=null;result.coveredSpreadPaise=null;}
 else result.coveredSpreadPaise=result.coveredMasterSellingPaise!-result.coveredMasterCostPaise!;
 // Known excluded dates do not belong to the requested in-date estimate.
 // An undated/duplicate/in-date conflicting record may belong to that scope.
 const ambiguous=actual.exceptionRows.some(r=>!isDate(r.date)||r.date>=event.startDate&&r.date<=event.endDate);
 result.complete=result.heldBills===0&&result.coveredBills===cohort.length&&!ambiguous&&!actual.unknownSales&&!actual.unknownExpenses&&!actual.rejectedExpenses&&actual.expenseComplete&&actual.expenses!==null;
 if(result.complete&&result.coveredSpreadPaise!==null){const value=result.coveredSpreadPaise-actual.expenses!;if(Number.isSafeInteger(value))result.inDateEstimatePaise=value;else result.complete=false;}
 return result;
}
