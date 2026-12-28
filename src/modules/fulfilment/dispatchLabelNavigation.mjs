// One-time in-memory route handoff; no customer data, no persistent storage.
let target=null;
export function requestLabelTarget(uid,saleId){
 if(typeof uid==='string'&&uid&&typeof saleId==='string'&&saleId&&saleId.length<=150&& !saleId.includes('/'))target={uid,saleId};
}
export function takeLabelTarget(uid){const saved=target;target=null;return saved?.uid===uid?saved.saleId:null;}
