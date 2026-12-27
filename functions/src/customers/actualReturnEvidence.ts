import type {Firestore,Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
type ReturnEvidence={productIds:Set<string>;unknown:boolean;stockQty:Map<string,number>;proven:boolean};
export async function readActualReturnEvidence(db:Firestore,tx:Transaction,saleIds:string[]){
    const returned=new Map<string,ReturnEvidence>();
    let returnRecords=0;
    // Return quantities are stock units, not necessarily selling units. Only
    // mark full/partial when a unique explicit stockQuantity and deduplicated
    // canonical return/credit/progress references agree.
    for(let i=0;i<saleIds.length;i+=30){
     const ids=saleIds.slice(i,i+30);
     const snapshots=await Promise.all(['salesReturns','customerCreditNotes','salesReturnProgress'].map(table=>tx.get(db.collection(table).where('saleId','in',ids).limit(1001))));
     returnRecords+=snapshots.reduce((n,s)=>n+s.size,0);
     if(returnRecords>1000)throw new HttpsError('resource-exhausted','Return history exceeds this view; latest prices cannot be verified.');
     const returns=snapshots[0].docs,credits=snapshots[1].docs,progress=snapshots[2].docs;
     for(const r of [...returns,...credits,...progress]){
      const saleId=r.get('saleId'),productId=r.get('productId');
      if(typeof saleId!=='string')continue;
      const e=returned.get(saleId)??{productIds:new Set<string>(),unknown:false,stockQty:new Map<string,number>(),proven:true};
      if(typeof productId==='string'&&productId)e.productIds.add(productId);else e.unknown=true;
      returned.set(saleId,e);
     }
     for(const r of returns){
      const e=returned.get(r.get('saleId'))!,prod=r.get('productId'),quantity=r.get('quantity'),creditId=r.get('creditNoteId'),movementId=r.get('sourceMovementId');
      const credit=credits.find(c=>c.id===creditId&&c.get('saleId')===r.get('saleId')&&c.get('productId')===prod&&c.get('quantity')===quantity&&c.get('sourceMovementId')===movementId&&c.get('saleReturnId')===r.id);
      const p=progress.find(p=>p.id===movementId&&p.get('saleId')===r.get('saleId')&&p.get('productId')===prod);
      if(typeof prod!=='string'||!prod||typeof quantity!=='number'||!Number.isFinite(quantity)||quantity<=0||!credit||!p)e.proven=false;
      else e.stockQty.set(prod,(e.stockQty.get(prod)??0)+quantity);
     }
     // Orphan notes/progress or incomplete cumulative movement quantities do not
     // authorize us to infer retained units.
     for(const c of credits)if(!returns.some(r=>r.id===c.get('saleReturnId')&&r.get('creditNoteId')===c.id))returned.get(c.get('saleId'))!.proven=false;
     for(const p of progress){
      const matched=returns.filter(r=>r.get('saleId')===p.get('saleId')&&r.get('productId')===p.get('productId')&&r.get('sourceMovementId')===p.id);
      const actual=matched.reduce((n,r)=>n+Number(r.get('quantity')??0),0),recorded=p.get('returnedQty'),sourceQty=p.get('sourceQuantity');
      if(!matched.length||!Number.isFinite(actual)||actual<=0||typeof recorded!=='number'||!Number.isFinite(recorded)||typeof sourceQty!=='number'||!Number.isFinite(sourceQty)||sourceQty<=0||recorded>sourceQty||Math.abs(actual-recorded)>0.00000001)returned.get(p.get('saleId'))!.proven=false;
     }
    }
    return returned;
}
