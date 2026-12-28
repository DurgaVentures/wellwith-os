// Pure planning and evidence helpers. No database reads or financial postings.
export type Raw={id:string;data:Record<string,any>};
export type Plan={rentTotalPaise:number;rentPaidPaise:number;transportPaise:number;hotelPerNightPaise:number;hotelNights:number;otherFixedPaise:number;otherDailyPaise:number;desiredProfitTotalPaise:number;marginBasisPoints:number};
export type EventPeriod={id:string;startDate:string;endDate:string};
export type DayEvidence={date:string;billCount:number;grossPaise:number|null;gstPaise:number|null;creditGrossPaise:number|null;creditTaxPaise:number|null;netSalesPaise:number|null;savedCostPaise:number|null;planningCostPaise?:number|null;masterFallbackBills?:number;masterFallbackLines?:number;pairedPlanning?:{netPaise:number;costPaise:number;bills:number;masterBills:number;masterLines:number};issues:string[]};
export type Evidence={complete:boolean;reason:string;asOf:string;days:DayEvidence[];linkedExpensesPaise:number|null;excludedRows:number;notesThroughAsOf:number;postEventNotes:number};
const MAX_MONEY=1_000_000_000; // INR 10 million per named input.
const MAX_AGGREGATE=10_000_000_000_000; // bound each event-wide evidence total in paise.
const keys=['rentTotalPaise','rentPaidPaise','transportPaise','hotelPerNightPaise','hotelNights','otherFixedPaise','otherDailyPaise','desiredProfitTotalPaise','marginBasisPoints'] as const;
export function isPlan(v:unknown):v is Plan{
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join(',')!==[...keys].sort().join(','))return false;
 const p=v as Plan;
 return keys.every(k=>Number.isSafeInteger(p[k])&&p[k]>=0&&p[k]<=(k==='hotelNights'?366:k==='marginBasisPoints'?10000:MAX_MONEY))&&p.rentPaidPaise<=p.rentTotalPaise;
}
export function isDate(v:unknown):v is string{return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;}
export function eventDays(start:string,end:string):string[]{
 if(!isDate(start)||!isDate(end)||start>end)return [];
 const days:string[]=[];let ms=Date.parse(start);
 for(;ms<=Date.parse(end)&&days.length<=120;ms+=86400000)days.push(new Date(ms).toISOString().slice(0,10));
 return days.length>120?[]:days;
}
const paise=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-4&&Math.round(v*100)<=MAX_MONEY?Math.round(v*100):null;
const noSources=(asOf:string,reason:string):Evidence=>({complete:false,reason,asOf,days:[],linkedExpensesPaise:null,excludedRows:0,notesThroughAsOf:0,postEventNotes:0});
export {noSources};
// Planning-only current Product Master fallback. Stored stockQuantity is in master
// stock units; never reprice a loose piece as a whole pack or infer ambiguous units.
export function planningCost(day:DayEvidence):number|null{return day.planningCostPaise===undefined?day.savedCostPaise:day.planningCostPaise;}
function masterLineCost(i:any,product:Record<string,any>|undefined):number|null{
 const cost=product?.purchaseCost,quantity=i?.quantity;
 if(typeof cost!=='number'||!Number.isFinite(cost)||cost<=0||cost>MAX_MONEY/100||typeof quantity!=='number'||!Number.isFinite(quantity)||quantity<=0||quantity>1e6)return null;
 const q=i.stockQuantity,units=i.saleUnit;
 if(units!==undefined&&units!=='pack'&&units!=='piece')return null;
 let stock:number;
 if(units==='piece'){
  const pieces=i.piecesPerPack;
  if(!Number.isSafeInteger(pieces)||pieces<=0)return null;
  stock=quantity/pieces;
 }else if(units==='pack')stock=quantity;
 else if(typeof q==='number'&&Number.isFinite(q)&&q>0&&q<=quantity)stock=q;
 else if((q===undefined||q===null)&&i.unit!=='piece'&&!(Number(product?.piecesPerPack)>1))stock=quantity;
 else return null;
 if(q!==undefined&&q!==null&&(typeof q!=='number'||!Number.isFinite(q)||q<=0||Math.abs(q-stock)>1e-7))return null;
 // Match POS convention: round each line to paise after converting to stock units.
 const result=Math.round(stock*cost*100);
 return Number.isSafeInteger(result)&&result>0&&result<=MAX_MONEY?result:null;
}
const savedLineCost=(i:any)=>{const cost=paise(i?.costSnapshot?.lineCost);return cost!==null&&cost>0&&i?.costSnapshot?.source==='product_master_at_sale'?cost:null;};
// Completed billed quantities may be costed for a planning estimate even if stock
// allocation is pending. Never use their saved cost as verified stock evidence.
export function hasPendingStock(s:Record<string,any>):boolean{return s.stockFulfilmentStatus==='shortage_pending'||Boolean(s.stockShortageLines?.length)||Array.isArray(s.items)&&s.items.some((i:any)=>i?.stockFulfilment?.status==='shortage_pending');}
export function needsProductMasterCost(i:any,s?:Record<string,any>):boolean{return savedLineCost(i)===null||Boolean(s&&hasPendingStock(s));}
export function reconcileEvidence(event:EventPeriod,asOf:string,sales:Raw[],notes:Raw[],expenses:Raw[],products:ReadonlyMap<string,Record<string,any>>=new Map()):Evidence{
 const span=eventDays(event.startDate,event.endDate);
 if(!span.length||!isDate(asOf))return noSources(asOf,'Invalid event period');
 const byId=new Map(sales.map(r=>[r.id,r.data])),notesBySale=new Map<string,Raw[]>(),invoiceSet=new Set<string>();
 const days=span.filter(d=>d<=asOf).map(date=>({date,billCount:0,grossPaise:0,gstPaise:0,creditGrossPaise:0,creditTaxPaise:0,netSalesPaise:0,savedCostPaise:0,planningCostPaise:0,masterFallbackBills:0,masterFallbackLines:0,pairedPlanning:{netPaise:0,costPaise:0,bills:0,masterBills:0,masterLines:0},issues:[]} satisfies DayEvidence)) as DayEvidence[];
 const dayMap=new Map(days.map(d=>[d.date,d]));
 const evidence:Evidence={complete:true,reason:'',asOf,days,linkedExpensesPaise:0,excludedRows:0,notesThroughAsOf:0,postEventNotes:0};
 if(byId.size!==sales.length||new Set(notes.map(r=>r.id)).size!==notes.length||new Set(expenses.map(r=>r.id)).size!==expenses.length)return noSources(asOf,'Repeated source document identity');
 for(const n of notes){if(typeof n.data.saleId!=='string'||!byId.has(n.data.saleId))return noSources(asOf,'Credit note lacks exact event-sale link');const list=notesBySale.get(n.data.saleId)??[];list.push(n);notesBySale.set(n.data.saleId,list);}
 const invalidate=(d:DayEvidence,why:string)=>{d.issues=[...new Set([...d.issues,why])];d.netSalesPaise=null;d.savedCostPaise=null;d.planningCostPaise=null;};
 // Flag ambiguous completed invoices before summing any day.
 for(const {data:s} of sales){if(s.exhibitionId!==event.id||s.channel!=='exhibition'||s.status!=='completed')continue;
  if(!isDate(s.saleDate)||s.saleDate<event.startDate||s.saleDate>event.endDate){if(!isDate(s.saleDate)||s.saleDate<=asOf)return noSources(asOf,'An event-linked completed invoice has an invalid or out-of-event date');continue;}
  if(s.saleDate<=asOf){if(typeof s.invoiceNo!=='string'||!s.invoiceNo.trim()||invoiceSet.has(s.invoiceNo))return noSources(asOf,'An event invoice is missing or duplicated');invoiceSet.add(s.invoiceNo);}
 }
 for(const {id,data:s} of sales){
  if(s.exhibitionId!==event.id||s.channel!=='exhibition'){evidence.excludedRows++;continue;}
  if(s.status==='cancelled'||s.status==='void'){if((notesBySale.get(id)??[]).length)return noSources(asOf,'A cancelled invoice has linked credits');evidence.excludedRows++;continue;}
  if(s.status!=='completed'){evidence.excludedRows++;continue;}
  const d=dayMap.get(s.saleDate);if(!d)continue;d.billCount++;
  const g=s.gstSnapshot, gross=paise(s.total),tax=paise(g?.totalTax),base=paise(g?.taxableValue),snapshotGross=paise(g?.grossValue),cgst=paise(g?.cgst),sgst=paise(g?.sgst),igst=paise(g?.igst);
  if(gross===null){d.grossPaise=null;}else if(d.grossPaise!==null)d.grossPaise+=gross;
  const validGST=gross!==null&&tax!==null&&base!==null&&snapshotGross===gross&&base+tax===gross&&g?.calculation==='inclusive'&&cgst!==null&&sgst!==null&&igst!==null&&cgst+sgst+igst===tax;
  if(!validGST){d.gstPaise=null;invalidate(d,'Missing or inconsistent invoice GST');}else if(d.gstPaise!==null)d.gstPaise+=tax;
  const linked=notesBySale.get(id)??[];let allCredits=0,creditGross=0,creditTax=0,badCredit=false;const creditIds=new Set<string>();
  for(const {data:n} of linked){
   const ng=paise(n.totalAmount),nt=paise(n.taxAmount),nb=paise(n.taxableAmount);
   const components=[n.cgst,n.sgst,n.igst],hasComponents=components.some(x=>x!==undefined&&x!==null),taxParts=components.map(paise);
   if(hasComponents&&(taxParts.some(x=>x===null)||taxParts.reduce<number>((a,x)=>a+(x??0),0)!==nt)){badCredit=true;break;}
   if(n.invoiceNo!==s.invoiceNo||!isDate(n.returnDate)||n.returnDate<s.saleDate||typeof n.creditNoteNo!=='string'||!n.creditNoteNo.trim()||creditIds.has(n.creditNoteNo)||ng===null||nt===null||nb===null||ng!==nb+nt){badCredit=true;break;}
   creditIds.add(n.creditNoteNo);allCredits+=ng;
   if(n.returnDate<=asOf){creditGross+=ng;creditTax+=nt;evidence.notesThroughAsOf++;if(n.returnDate>event.endDate)evidence.postEventNotes++;}
  }
  // A missing or contradictory aggregate is never interpreted as missing returns.
  const recorded=s.creditNoteAmount===undefined&&linked.length===0?0:paise(s.creditNoteAmount);
  const validCredit=!badCredit&&recorded!==null&&recorded===allCredits&&gross!==null&&allCredits<=gross&&tax!==null&&creditTax<=tax&&base!==null&&creditGross-creditTax<=base;
  if(!validCredit){d.creditGrossPaise=null;d.creditTaxPaise=null;invalidate(d,'Missing or inconsistent linked credit evidence');}
  else{if(d.creditGrossPaise!==null)d.creditGrossPaise+=creditGross;if(d.creditTaxPaise!==null)d.creditTaxPaise+=creditTax;if(d.netSalesPaise!==null&&base!==null)d.netSalesPaise+=base-(creditGross-creditTax);}
  const items=Array.isArray(s.items)?s.items:[];let recordedCost=0,forecastCost=0,itemGross=0,fallbackLines=0;
  const pendingStock=hasPendingStock(s);
  let unsafe=Boolean(linked.length>0||s.adjustedStock||!items.length),missingRecorded=false,missingPlanning=false;
  for(const i of items){
   const line=paise(i?.lineTotal);if(line===null){unsafe=true;break;}itemGross+=line;
   const c=savedLineCost(i);
   if(c!==null){recordedCost+=c;if(!pendingStock){forecastCost+=c;continue;}}else missingRecorded=true;
   const fallback=typeof i?.productId==='string'?masterLineCost(i,products.get(i.productId)):null;
   if(fallback===null)missingPlanning=true;else{forecastCost+=fallback;fallbackLines++;}
  }
  if(unsafe||pendingStock||itemGross!==gross||missingRecorded){d.savedCostPaise=null;d.issues=[...new Set([...d.issues,'Saved invoice cost incomplete, returned or shortage; actual lot cost unknown'])];}else if(d.savedCostPaise!==null)d.savedCostPaise+=recordedCost;
  if(unsafe||itemGross!==gross||missingPlanning||!validGST||!validCredit){d.planningCostPaise=null;}
  else{
   // Bill-level pairs remain useful for margin even when another bill on the
   // same day is inconsistent. A complete day P/L still requires all bills.
   const pair=d.pairedPlanning!;
   pair.netPaise+=base!-(creditGross-creditTax);pair.costPaise+=forecastCost;pair.bills++;
   if(d.planningCostPaise!=null)d.planningCostPaise+=forecastCost;
   if(fallbackLines){pair.masterBills++;pair.masterLines+=fallbackLines;d.masterFallbackBills=(d.masterFallbackBills??0)+1;d.masterFallbackLines=(d.masterFallbackLines??0)+fallbackLines;d.issues=[...new Set([...d.issues,pendingStock?'Pending stock allocation: current Product Master estimate only':'Missing invoice cost estimated using current Product Master'])];}
  }
 }
 for(const {data:e} of expenses){
  if(e.exhibitionId!==event.id||e.businessUnit!=='exhibition'){evidence.excludedRows++;continue;}
  if(!isDate(e.expenseDate)){evidence.linkedExpensesPaise=null;continue;}
  if(e.expenseDate>asOf||e.status==='void'||e.status==='cancelled'||e.reviewStatus==='rejected')continue;
  const v=paise(e.totalAmount);if(v===null)evidence.linkedExpensesPaise=null;else if(evidence.linkedExpensesPaise!==null)evidence.linkedExpensesPaise+=v;
 }
 const amountKeys=['grossPaise','gstPaise','creditGrossPaise','creditTaxPaise','netSalesPaise','savedCostPaise','planningCostPaise'] as const;
 if(amountKeys.some(k=>{const values=days.map(d=>d[k]??0);const total=values.reduce((a,b)=>a+b,0);return values.some(n=>!Number.isSafeInteger(n)||n<0)||!Number.isSafeInteger(total)||total>MAX_AGGREGATE;})||(['netPaise','costPaise'] as const).some(k=>{const v=days.map(d=>d.pairedPlanning?.[k]??0);const n=v.reduce((a,b)=>a+b,0);return v.some(n=>!Number.isSafeInteger(n)||n<0)||!Number.isSafeInteger(n)||n>MAX_AGGREGATE;})||evidence.linkedExpensesPaise!==null&&(!Number.isSafeInteger(evidence.linkedExpensesPaise)||evidence.linkedExpensesPaise>MAX_AGGREGATE))return noSources(asOf,'Evidence amounts exceed safe precision');
 return evidence;
}
// Forecast ratio from paired evidence only. An old positive plan percentage is
// retained solely as optional fallback; zero means no manual estimate.
type MarginBasis={source:'observed'|'observed-partial'|'manual'|'unavailable';percent:number|null;numerator:number|null;denominator:number|null;matchedSalesPaise:number;matchedCostPaise:number;matchedDays:number;unmatchedDays:number;matchedBills:number;knownBills:number;masterFallbackBills?:number;masterFallbackLines?:number};
function observedBasis(event:EventPeriod,plan:Pick<Plan,'marginBasisPoints'>,evidence:Evidence):MarginBasis{
 const dates=eventDays(event.startDate,event.endDate).filter(d=>d<=evidence.asOf),map=new Map(evidence.days.map(d=>[d.date,d]));
 let matchedSalesPaise=0,matchedCostPaise=0,matchedDays=0,unmatchedDays=0,matchedBills=0,knownBills=0,masterFallbackBills=0,masterFallbackLines=0;
 const valid=(n:number|null|undefined):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=MAX_AGGREGATE;
 if(evidence.complete){
  for(const date of dates){
   const d=map.get(date);
   if(!d||!Number.isSafeInteger(d.billCount)||d.billCount<0){unmatchedDays++;continue;}
   knownBills+=d.billCount;
   // A verified zero-bill zero-sales day is known, but does not inflate
   // matched sales-day coverage. Billed freebies still consume saved costs.
   const cost=planningCost(d);
   if(d.billCount===0&&d.netSalesPaise===0&&cost===0)continue;
   const pair=d.pairedPlanning;
   if(pair){
    if(!valid(pair.netPaise)||!valid(pair.costPaise)||!Number.isSafeInteger(pair.bills)||pair.bills<0||pair.bills>d.billCount||!Number.isSafeInteger(pair.masterBills)||pair.masterBills<0||pair.masterBills>pair.bills||!Number.isSafeInteger(pair.masterLines)||pair.masterLines<0){unmatchedDays++;continue;}
    if(pair.bills<d.billCount||!valid(d.netSalesPaise)||!valid(cost))unmatchedDays++;
    if(pair.bills>0){matchedDays++;matchedBills+=pair.bills;matchedSalesPaise+=pair.netPaise;matchedCostPaise+=pair.costPaise;masterFallbackBills+=pair.masterBills;masterFallbackLines+=pair.masterLines;}
    continue;
   }
   if(d.billCount===0||!valid(d.netSalesPaise)||!valid(cost)){unmatchedDays++;continue;}
   matchedDays++;matchedBills+=d.billCount;matchedSalesPaise+=d.netSalesPaise;matchedCostPaise+=cost;masterFallbackBills+=d.masterFallbackBills??0;masterFallbackLines+=d.masterFallbackLines??0;
  }
 }else unmatchedDays=dates.length;
 const coverage={matchedSalesPaise,matchedCostPaise,matchedDays,unmatchedDays,matchedBills,knownBills,masterFallbackBills,masterFallbackLines};
 if(evidence.complete&&matchedSalesPaise>0&&Number.isSafeInteger(matchedSalesPaise)&&Number.isSafeInteger(matchedCostPaise)&&matchedSalesPaise<=MAX_AGGREGATE&&matchedCostPaise<=MAX_AGGREGATE){
  const numerator=matchedSalesPaise-matchedCostPaise,denominator=matchedSalesPaise;
  return {...coverage,source:unmatchedDays?'observed-partial':'observed',percent:100*numerator/denominator,numerator,denominator};
 }
 return plan.marginBasisPoints>0?{...coverage,source:'manual',percent:plan.marginBasisPoints/100,numerator:plan.marginBasisPoints,denominator:10000}:{...coverage,source:'unavailable',percent:null,numerator:null,denominator:null};
}
export {observedBasis};
// Exact paise split, never double-count paid rent or separately recorded expenses.
const split=(total:number,n:number,index:number)=>Math.floor(total/n)+(index<total%n?1:0);
const ceilSales=(need:number,margin:MarginBasis)=>{if(margin.numerator===null||margin.denominator===null||margin.numerator<=0||margin.denominator<=0||!Number.isSafeInteger(need))return null;const n=(BigInt(Math.max(0,need))*BigInt(margin.denominator)+BigInt(margin.numerator)-1n)/BigInt(margin.numerator);return n>BigInt(Number.MAX_SAFE_INTEGER)?null:Number(n);};
// Keep the legacy default while the old Predictor bundle is deployed. New UI
// opts into observed mode explicitly; both routes share allocations/targets.
export function buildForecast(event:EventPeriod,plan:Plan,evidence:Evidence,automatic=false){
 const span=eventDays(event.startDate,event.endDate);
 if(!span.length||!isPlan(plan)||!automatic&&plan.marginBasisPoints===0)return null;
 const n=span.length,totalCost=plan.rentTotalPaise+plan.transportPaise+plan.hotelPerNightPaise*plan.hotelNights+plan.otherFixedPaise+plan.otherDailyPaise*n;
 if(!Number.isSafeInteger(totalCost)||totalCost*10000>Number.MAX_SAFE_INTEGER)return null;
 const margin:MarginBasis=automatic?observedBasis(event,plan,evidence):{source:'manual',percent:plan.marginBasisPoints/100,numerator:plan.marginBasisPoints,denominator:10000,matchedSalesPaise:0,matchedCostPaise:0,matchedDays:0,unmatchedDays:0,matchedBills:0,knownBills:0};
 const dayMap=new Map(evidence.days.map(d=>[d.date,d]));let sumProfit=0,sumGoal=0,known=evidence.complete,elapsed=0,sumSaved=0,savedKnown=evidence.complete;
 const nextIndex=span.findIndex(d=>d>evidence.asOf);
 const rows=span.map((date,i)=>{
  const cost=split(totalCost,n,i),goal=split(plan.desiredProfitTotalPaise,n,i),actual=date<=evidence.asOf?dayMap.get(date):undefined;
  const started=date<=evidence.asOf;
  // Each day's contribution is its own matched saved invoice cost, never a
  // retrospective application of a changing event-wide forecast percentage.
  const savedContribution=actual?.netSalesPaise!=null&&actual.savedCostPaise!=null&&evidence.complete?actual.netSalesPaise-actual.savedCostPaise:null;
  const savedCostProfit=savedContribution===null?null:savedContribution-cost;
  const planCost=actual?planningCost(actual):null;
  const planningContribution=actual?.netSalesPaise!=null&&planCost!==null&&evidence.complete?actual.netSalesPaise-planCost:null;
  const planningProfit=planningContribution===null?null:planningContribution-cost;
  const legacyContribution=!automatic&&actual?.netSalesPaise!=null&&evidence.complete?Number((BigInt(actual.netSalesPaise)*BigInt(plan.marginBasisPoints)+5000n)/10000n):null;
  const marginProfit=legacyContribution===null?null:legacyContribution-cost;
  const contribution=automatic?planningContribution:legacyContribution,profit=automatic?planningProfit:marginProfit;
  const priorKnown=known&&(started||i===nextIndex);
  const priorLossGap=priorKnown?Math.max(0,-sumProfit):null,priorGoalGap=priorKnown?Math.max(0,sumGoal-sumProfit):null;
  const dayRecoveryTarget=priorLossGap===null?null:ceilSales(cost+priorLossGap,margin);
  const dayGoalRecoveryTarget=priorGoalGap===null?null:ceilSales(cost+goal+priorGoalGap,margin);
  const remainingRecoverySales=priorLossGap!==null&&contribution!==null?ceilSales(cost+priorLossGap-contribution,margin):null;
  const remainingGoalSales=priorGoalGap!==null&&contribution!==null?ceilSales(cost+goal+priorGoalGap-contribution,margin):null;
  if(started){elapsed++;sumGoal+=goal;if(profit===null)known=false;else sumProfit+=profit;if(savedCostProfit===null)savedKnown=false;else sumSaved+=savedCostProfit;}
  return {date,cost,goal,breakEven:ceilSales(cost,margin),salesTarget:ceilSales(cost+goal,margin),actual:actual??null,marginProfit,savedCostProfit,planningProfit,priorLossGap,priorGoalGap,dayRecoveryTarget,dayGoalRecoveryTarget,remainingRecoverySales,remainingGoalSales};
 });
 const next=rows[elapsed],lossGap=known?Math.max(0,-sumProfit):null,goalGap=known?Math.max(0,sumGoal-sumProfit):null;
 const remaining=rows.slice(elapsed),restCost=remaining.reduce((a,r)=>a+r.cost,0),restGoal=remaining.reduce((a,r)=>a+r.goal,0);
 const averageTarget=(need:number)=>{const target=ceilSales(need,margin);return target===null?null:Math.ceil(target/remaining.length);};
 return {margin,totalCost,rentRemaining:plan.rentTotalPaise-plan.rentPaidPaise,totalBreakEven:ceilSales(totalCost,margin),totalSalesTarget:ceilSales(totalCost+plan.desiredProfitTotalPaise,margin),rows,elapsed,estimatedProfit:known?sumProfit:null,savedCostEstimatedProfit:savedKnown?sumSaved:null,lossGap,goalGap,nextDate:next?.date??null,nextRecoveryTarget:next&&lossGap!==null?ceilSales(next.cost+lossGap,margin):null,nextPlannedRecoveryTarget:next&&goalGap!==null?ceilSales(next.cost+next.goal+goalGap,margin):null,remainingDailyRecoveryTarget:remaining.length&&lossGap!==null?averageTarget(restCost+lossGap):null,remainingDailyGoalTarget:remaining.length&&goalGap!==null?averageTarget(restCost+restGoal+goalGap):null};
}
