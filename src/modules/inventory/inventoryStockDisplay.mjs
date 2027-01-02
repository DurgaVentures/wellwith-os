// Display-only quantities. Never use these strings or rounded estimates in a stock write.
const decimal=new Intl.NumberFormat('en-IN',{maximumFractionDigits:3});
export const validPiecesPerPack=(value,piecePrice)=>Number.isSafeInteger(value)&&value>=2&&value<=1000000&&typeof piecePrice==='number'&&Number.isFinite(piecePrice)&&piecePrice>0?value:null;
export function formatStockQuantity(value){
 if(!Number.isFinite(value))return '—';
 if(value!==0&&Math.abs(value)<0.001)return value>0?'<0.001':'>−0.001';
 return decimal.format(Object.is(value,-0)?0:value);
}
export function stockQuantityLabel(value,unit='units',divisor=null){
 if(!Number.isFinite(value))return '—';
 if(Number.isSafeInteger(divisor)&&divisor>=2&&value>=0){
  const exact=value*divisor,pieces=Math.round(exact);
  // Match the existing exact-remainder transfer's tolerance. If the ledger
  // cannot be represented as whole physical pieces, display its pack equivalent
  // instead of inventing a physical count. The decimal remains unchanged.
  if(Number.isSafeInteger(pieces)&&Math.abs(exact-pieces)<=0.0001&&(pieces>0||value===0)){
   const packs=Math.floor(pieces/divisor),loose=pieces%divisor;
   if(!pieces)return '0 packs';
   const parts=[];if(packs)parts.push(decimal.format(packs)+(packs===1?' full pack':' full packs'));if(loose)parts.push(decimal.format(loose)+(loose===1?' piece':' pieces'));
   return parts.join(' + ');
  }
  return formatStockQuantity(value)+' pack eq.';
 }
 return formatStockQuantity(value)+' '+(unit||'units');
}
export function groupStockBatches(rows,products,statusFor){
 const master=new Map(products.map(p=>[p.id,p])),groups=new Map();
 for(const row of rows){
  // Unknown or ambiguous product identity must not be merged into another SKU.
  const key=row.productId&&row.sku?'product:'+JSON.stringify([row.productId,row.sku]):'batch:'+row.id;
  if(!groups.has(key))groups.set(key,{key,id:row.productId,name:row.productName||'Unidentified batch',sku:row.sku||'—',rows:[]});
  groups.get(key).rows.push(row);
 }
 return [...groups.values()].map(group=>{
  const product=master.get(group.id),match=!!product&&group.rows.every(b=>!!b.sku&&b.sku===product.sku);
  const rows=group.rows.slice().sort((a,b)=>(a.expiryDate||'9999').localeCompare(b.expiryDate||'9999')||a.batchNo.localeCompare(b.batchNo)||a.id.localeCompare(b.id));
  const saleable=rows.filter(b=>['available','near expiry'].includes(statusFor(b))),expired=rows.filter(b=>statusFor(b)==='expired');
  const quantity=saleable.reduce((sum,b)=>sum+Math.max(0,b.remainingQty),0);
  // Preserve the batch's historic names when a product master mismatch exists.
  return {...group,name:match?product.name:group.name,sku:match?product.sku:group.sku,unit:match?product.unit:'units',divisor:match?product.piecesPerPack??null:null,rows,quantity,expiredCount:expired.length,nearExpiryCount:saleable.filter(b=>statusFor(b)==='near expiry').length,status:saleable.length?(saleable.some(b=>statusFor(b)==='near expiry')?'near expiry':'available'):expired.length?'expired':'depleted'};
 }).sort((a,b)=>a.name.localeCompare(b.name)||a.sku.localeCompare(b.sku)||a.key.localeCompare(b.key));
}
