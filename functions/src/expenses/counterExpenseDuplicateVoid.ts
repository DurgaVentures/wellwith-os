// Pure shared projection of a server-authorized, audited duplicate expense void.
// Never infer a void from documentation rejection or an arbitrary status string.
import {moneyPaise} from '../pos/closingPayments.js';
export type CounterExpenseDuplicateVoid={version:1;eventId:string;shiftId:string;expenseNo:string;retainedExpenseNo:string;paidPaise:number};
export const validCounterExpenseNo=(v:unknown):v is string=>typeof v==='string'&&/^PC-\d{8}-[A-F0-9]{6,10}$/.test(v);
export const validCounterCorrectionVersion=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const isEligibleDirectCounterExpense=(v:Record<string,any>)=>{
 const paid=moneyPaise(v.paidAmount),total=moneyPaise(v.totalAmount);
 return v.businessUnit==='store'&&v.exhibitionId===''&&v.exhibitionName===''&&v.allocationType==='direct'&&v.recordedFrom==='cashier_shift'&&v.paymentSource==='store_counter'&&v.staffExpenseRequestId==null
  &&typeof v.cashierShiftId==='string'&&v.cashierShiftId.length>0&&validCounterExpenseNo(v.expenseNo)
  &&v.paymentMode==='Cash'&&v.paymentStatus==='paid'&&v.status==='paid'&&paid!==null&&paid>0&&paid===total
  &&moneyPaise(v.amountEntered)===paid&&moneyPaise(v.taxableAmount)===paid&&v.outstandingAmount===0&&v.gstRate===0&&v.gstAmount===0&&v.itcAmount===0&&v.itcEligible===false;
};
export function counterExpenseDuplicateVoid(v:Record<string,any>):CounterExpenseDuplicateVoid|null{
 const m=v.counterExpenseDuplicateVoid;
 if(!m||typeof m!=='object'||Array.isArray(m)||Object.keys(m).sort().join(',')!=='eventId,expenseNo,paidPaise,retainedExpenseNo,shiftId,version'
  ||m.version!==1||!validCounterCorrectionVersion(m.eventId)||!isEligibleDirectCounterExpense(v)
  ||m.shiftId!==v.cashierShiftId||m.expenseNo!==v.expenseNo||!validCounterExpenseNo(m.retainedExpenseNo)||m.retainedExpenseNo===m.expenseNo
  ||m.paidPaise!==moneyPaise(v.paidAmount))return null;
 return m as CounterExpenseDuplicateVoid;
}
