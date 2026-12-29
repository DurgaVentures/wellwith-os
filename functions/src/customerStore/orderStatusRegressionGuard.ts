// Only accepts previously verified provider data; never performs a payment or status mutation.
type Row=Record<string,any>;
export function capturedPaymentAction(current:Row,verified:{orderId:string;paymentId:string;amount:number;currency:string;status:string}):'apply'|'already_captured'|'conflict'{
 if(!verified.orderId||!verified.paymentId||current.payment?.provider!=='razorpay'||current.payment?.orderId!==verified.orderId||verified.status!=='captured'||verified.currency!=='INR'||current.currency!=='INR'||!Number.isSafeInteger(verified.amount)||verified.amount<1||verified.amount!==Math.round(Number(current.total)*100))return 'conflict';
 if(current.payment.status==='captured')return current.payment.paymentId===verified.paymentId?'already_captured':'conflict';
 // A canonical pending order may receive a successful retry after failed payment.
 // Any other status must be investigated rather than silently reset.
 if(current.status!=='payment_pending'||current.invoiceNo||current.saleId||!['created','failed'].includes(current.payment.status))return 'conflict';
 return 'apply';
}
export function canRecordFailedPayment(current:Row,gatewayOrderId:string){
 return current.status==='payment_pending'&&current.payment?.provider==='razorpay'&&current.payment?.orderId===gatewayOrderId&&['created','failed'].includes(current.payment.status)&&!current.invoiceNo&&!current.saleId;
}
// Dispatch pending is an initial state; never turn a later actual order stage back into accepted.
const protectedFromPending=new Set(['ready_to_pack','packed','dispatched','in_transit','delivered','returned','cancelled','rejected','contact_customer']);
export function preserveLaterOrderStatus(current:string,dispatchStatus:string){
 return dispatchStatus==='pending'&&protectedFromPending.has(current);
}
