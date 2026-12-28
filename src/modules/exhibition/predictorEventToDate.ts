// Read-only UI projection over the Predictor's already-authorized exact event evidence.
import {eventDays,planningCost,type EventPeriod,type Evidence,type buildForecast} from '../../../functions/src/exhibition/exhibitionPredictorMath';
type Forecast=ReturnType<typeof buildForecast>;
const amount=(v:unknown):v is number=>Number.isSafeInteger(v)&&typeof v==='number'&&v>=0;
const safeSum=(values:number[])=>{const total=values.reduce((a,b)=>a+b,0);return Number.isSafeInteger(total)?total:null;};
export function summarizeEventToDate(event:EventPeriod,evidence:Evidence,forecast:Forecast,today:string){
 const span=eventDays(event.startDate,event.endDate),elapsed=span.filter(d=>d<=evidence.asOf),remaining=span.length-elapsed.length;
 const dates=new Map(evidence.days.map(d=>[d.date,d]));
 const days=elapsed.map(d=>dates.get(d));
 const complete=Boolean(span.length&&evidence.complete&&dates.size===evidence.days.length&&evidence.days.length===elapsed.length&&days.every(d=>d&&amount(d.billCount)));
 const sum=(key:'grossPaise'|'creditGrossPaise'|'netSalesPaise'|'savedCostPaise'|'billCount')=>complete&&days.every(d=>amount(d?.[key]))?safeSum(days.map(d=>d![key]!)):null;
 const gross=sum('grossPaise'),credits=sum('creditGrossPaise'),net=sum('netSalesPaise'),bills=sum('billCount'),recordedCost=sum('savedCostPaise');
 const allocated=forecast?safeSum(forecast.rows.slice(0,elapsed.length).map(d=>d.cost)):null;
 const goal=forecast?safeSum(forecast.rows.slice(0,elapsed.length).map(d=>d.goal)):null;
 const recordedProfit=elapsed.length&&recordedCost!==null&&net!==null&&allocated!==null?net-recordedCost-allocated:null;
 const cost=(d:typeof days[number])=>d?planningCost(d):null;
 const matched=complete?days.filter(d=>amount(d?.netSalesPaise)&&amount(cost(d))):[],unmatched=complete?days.filter(d=>!amount(cost(d))):[],missingDays=complete?unmatched.length:null;
 const matchedCost=complete?safeSum(matched.map(d=>cost(d)!)):null;
 const masterFallbackBills=complete?(forecast?.margin.masterFallbackBills??matched.reduce((sum,d)=>sum+(d?.masterFallbackBills??0),0)):0;
 const masterFallbackLines=complete?(forecast?.margin.masterFallbackLines??matched.reduce((sum,d)=>sum+(d?.masterFallbackLines??0),0)):0;
 const allPlanningCost=complete&&days.every(d=>amount(cost(d)))?safeSum(days.map(d=>cost(d)!)):null;
 const ratio=forecast?.margin;
 // Preserve the actual matched pairs inside partially known days. Extrapolate
 // only the positive net remainder of unmatched days; never estimate unknown GST,
 // inconsistent credits, or a zero-net residual with outstanding cost.
 const residuals=unmatched.map(d=>{
  if(!d||!amount(d.netSalesPaise)||d.netSalesPaise===0)return null;
  const p=d.pairedPlanning;
  if(!p)return {net:d.netSalesPaise,knownCost:0};
  if(!amount(p.netPaise)||!amount(p.costPaise)||!amount(p.bills)||p.bills>=d.billCount||p.netPaise>=d.netSalesPaise)return null;
  return {net:d.netSalesPaise-p.netPaise,knownCost:p.costPaise};
 });
 const canEstimate=Boolean(complete&&elapsed.length&&missingDays&&net!==null&&allocated!==null&&matchedCost!==null&&ratio?.numerator!=null&&ratio.denominator!=null&&ratio.denominator>0&&residuals.every(d=>d!==null));
 let estimatedCost:number|null=allPlanningCost!==null&&masterFallbackBills>0?allPlanningCost:null, estimatedProfit:number|null=estimatedCost!==null&&net!==null&&allocated!==null&&elapsed.length?net-estimatedCost-allocated:null;
 if(canEstimate&&ratio?.numerator!=null&&ratio.denominator!=null&&matchedCost!==null&&net!==null&&allocated!==null){
  const unmatchedNet=safeSum(residuals.map(d=>d!.net)),partialCost=safeSum(residuals.map(d=>d!.knownCost));
  if(unmatchedNet!==null&&partialCost!==null){
   const denominator=BigInt(ratio.denominator),costNumerator=BigInt(unmatchedNet)*(denominator-BigInt(ratio.numerator));
   if(costNumerator>=0n){
    const cost=(costNumerator+denominator/2n)/denominator+BigInt(matchedCost)+BigInt(partialCost);
    if(cost<=BigInt(Number.MAX_SAFE_INTEGER)){const candidate=net-Number(cost)-allocated;if(Number.isSafeInteger(candidate)){estimatedCost=Number(cost);estimatedProfit=candidate;}}
   }
  }
 }
 const profit=recordedProfit??estimatedProfit,estimated=recordedProfit===null&&estimatedProfit!==null;
 const loss=profit===null?null:Math.max(0,-profit),goalGap=profit===null||goal===null?null:Math.max(0,goal-profit);
 const target=(need:number|null,divide=1)=>{if(need===null||!Number.isSafeInteger(need)||divide<=0)return null;if(need<=0)return 0;if(!ratio||ratio.numerator===null||ratio.denominator===null||ratio.numerator<=0||ratio.denominator<=0)return null;const n=BigInt(Math.max(0,need))*BigInt(ratio.denominator),d=BigInt(ratio.numerator)*BigInt(divide);const result=(n+d-1n)/d;return result>BigInt(Number.MAX_SAFE_INTEGER)?null:Number(result);};
 const next=forecast?.rows[elapsed.length],rest=forecast?.rows.slice(elapsed.length)??[],restCost=safeSum(rest.map(d=>d.cost)),restGoal=safeSum(rest.map(d=>d.goal));
 const nextRecovery=next&&loss!==null?target(next.cost+loss):null;
 const totalRemainingRecovery=profit!==null&&restCost!==null&&forecast?target(restCost-profit):null;
 const averageRecovery=remaining&&restCost!==null&&profit!==null&&forecast?target(restCost-profit,remaining):null;
 const nextGoal=next&&goalGap!==null?target(next.cost+next.goal+goalGap):null;
 const averageGoal=remaining&&restCost!==null&&restGoal!==null&&goal!==null&&profit!==null&&forecast?target(restCost+goal+restGoal-profit,remaining):null;
 const completedDays=elapsed.filter(d=>d<today),paceNet=complete&&completedDays.length&&completedDays.every(d=>amount(dates.get(d)?.netSalesPaise))?safeSum(completedDays.map(d=>dates.get(d)!.netSalesPaise!)):null;
 const dailyPace=paceNet!==null?Math.floor(paceNet/completedDays.length):null;
 const goalDelta=profit!==null&&goal!==null?profit-goal:null;
 const requiredAverage=forecast?.rows.some(d=>d.goal>0)?averageGoal:averageRecovery;
 let atCurrentPace:number|null=null;
 if(profit!==null&&remaining>0&&restCost!==null&&paceNet!==null&&ratio?.numerator!=null&&ratio.denominator!=null&&ratio.denominator>0){
  const numerator=BigInt(paceNet)*BigInt(remaining)*BigInt(ratio.numerator),denominator=BigInt(completedDays.length)*BigInt(ratio.denominator);
  const contribution=(numerator<0n?-1n:1n)*((numerator<0n?-numerator:numerator)+denominator/2n)/denominator;
  const projected=BigInt(profit)-BigInt(restCost)+contribution;if(projected<=BigInt(Number.MAX_SAFE_INTEGER)&&projected>=BigInt(Number.MIN_SAFE_INTEGER))atCurrentPace=Number(projected);
 }
 const multiplier=requiredAverage!==null&&dailyPace!==null&&dailyPace>0?requiredAverage/dailyPace:null;
 return {completedDays:completedDays.length,dailyPace,goalDelta,requiredAverage,atCurrentPace,multiplier,complete,elapsed:elapsed.length,totalDays:span.length,through:elapsed.at(-1)??null,remaining,gross,credits,net,bills,recordedCost,matchedCost:ratio&&ratio.matchedBills>0?ratio.matchedCostPaise:matched.some(d=>d!.billCount>0)?matchedCost:recordedCost===0?0:null,allocated,recordedProfit,estimatedProfit,estimatedCost,estimated,missingDays,masterFallbackBills,masterFallbackLines,profit,loss,nextDate:next?.date??null,nextRecovery,averageRecovery,totalRemainingRecovery,nextGoal,averageGoal};
}

// Display rent independently from other planned costs, preserving the exact
// allocation already used for total profit. All amounts remain integer paise.
export function rentThrough(totalRent:number,totalDays:number,days:number):number|null{
 if(!amount(totalRent)||!Number.isSafeInteger(totalDays)||totalDays<=0||!Number.isSafeInteger(days)||days<0||days>totalDays)return null;
 const rent=Math.floor(totalRent/totalDays)*days+Math.min(days,totalRent%totalDays);
 return Number.isSafeInteger(rent)?rent:null;
}
export function remainingSalesForDay(profit:number|null|undefined,forecast:Forecast):number|null{
 const m=forecast?.margin;
 if(profit==null||!Number.isSafeInteger(profit))return null;if(profit>=0)return 0;if(!m||m.numerator===null||m.denominator===null||m.numerator<=0||m.denominator<=0)return null;
 const r=(BigInt(Math.max(0,-profit))*BigInt(m.denominator)+BigInt(m.numerator)-1n)/BigInt(m.numerator);
 return r>BigInt(Number.MAX_SAFE_INTEGER)?null:Number(r);
}
