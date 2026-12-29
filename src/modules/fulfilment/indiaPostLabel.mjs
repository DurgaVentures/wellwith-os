// User-confirmed India Post billing customer identifier; not credentials.
export const INDIA_POST_LABEL_CONFIG=Object.freeze({customerId:'1309075351',sender:'DURGA VENTURES',address:['Shop No. 6, Upper Ground Floor','Kadri Mallikatte Market Complex','Mangaluru, Karnataka - 575002'],mobile:'8618486377'});
/** India Post UAT specifies a 13-character article identifier; inspect, do not guess, the physical sticker. */
export function normalizeArticle(value){
 const raw=String(value??'').trim().toUpperCase();
 if(!/^[A-Z0-9]{13}$/.test(raw))return {value:'',error:'Enter the 13-character article number exactly as printed on the India Post sticker.',warning:''};
 let warning='';
 if(/^[A-Z]{2}\d{9}[A-Z]{2}$/.test(raw)){
  const weights=[8,6,4,2,3,5,9,7];
  const remainder=11-raw.slice(2,10).split('').reduce((sum,d,i)=>sum+Number(d)*weights[i],0)%11;
  const check=remainder===10?0:remainder===11?5:remainder;
  if(Number(raw[10])!==check)warning='This S10-shaped number has an unexpected check digit. Confirm it against the original sticker before saving.';
 }
 return {value:raw,error:'',warning};
}
export function isIndiaPostCourier(value){return /\b(?:india\s+post|speed\s+post)\b/i.test(String(value??''));}
export function findDuplicateArticle(records,saleId,value){
 const article=normalizeArticle(value).value;
 return !!article&&Object.values(records).some(r=>r.saleId!==saleId&&r.id!==saleId&&normalizeArticle(r.trackingNumber).value===article);
}
const patterns=('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ');
/** Code128-B representation of the very same article number (not a new postal booking barcode). */
export function code128Modules(value){
 const validation=normalizeArticle(value);if(!validation.value)throw Error(validation.error);
 const chars=Array.from(validation.value,c=>c.charCodeAt(0)-32);
 const check=(104+chars.reduce((sum,n,i)=>sum+n*(i+1),0))%103;
 const codes=[104,...chars,check,106];
 const bits=Array(10).fill(false);
 for(const c of codes){let bar=true;for(const width of patterns[c]){for(let i=0;i<Number(width);i++)bits.push(bar);bar=!bar;}}
 return bits.concat(Array(10).fill(false));
}
export function labelReady(draft,saved,confirmed){
 if(!draft||!saved||!confirmed||!isIndiaPostCourier(draft.courier)||!isIndiaPostCourier(saved.courier))return false;
 if(!normalizeArticle(confirmed).value||normalizeArticle(draft.trackingNumber).value!==confirmed||normalizeArticle(saved.trackingNumber).value!==confirmed)return false;
 if(['cancelled','returned'].includes(draft.status)||draft.status!==saved.status)return false;
 return ['recipientName','recipientMobile','addressLine','city','state','pincode','postOffice','courier','codAmount'].every(k=>String(draft[k]??'').trim()===String(saved[k]??'').trim());
}
const clean=v=>String(v??'').normalize('NFC').replace(/[\r\n\t]+/g,' ').replace(/ +/g,' ').trim();
const num=n=>Number(n.toFixed(3));
const W=419.53,H=595.28;
const text=(value,x,y,size,bold=false)=>({kind:'text',value:clean(value),x,y,size,bold});
const box=(x,y,w,h,fill=false)=>({kind:'box',x,y,w,h,fill});
function wrap(value,chars){
 const input=clean(value);const result=[];let line='';
 for(const word of input.split(' ')){
  let remaining=Array.from(word);
  while(remaining.length){
   const capacity=chars-Array.from(line).length-(line?1:0);
   if(capacity<1){result.push(line);line='';continue;}
   if(remaining.length<=capacity){line+=(line?' ':'')+remaining.join('');remaining=[];}
   else if(line){result.push(line);line='';}
   else{result.push(remaining.splice(0,chars).join(''));}
  }
 }
 if(line)result.push(line);return result;
}
function wrapFields(fields,size){const count=Math.floor(344/size);return fields.flatMap(v=>wrap(v,count));}

/** A compact 100×140 mm parcel-face panel centred in an existing A5 sticker slot.
 * Same document/paper size and same article, confirmation and payment semantics.
 * All non-barcode lines are conservatively wrapped; do not truncate delivery data.
 */
const BOX_W=100*72/25.4, BOX_H=140*72/25.4;
// Conservative character widths in em for Helvetica/Arial and Unicode fallback.
// Leave additional column margin; fixed recipient font sizes are never reduced.
function widthEm(value){
 return Array.from(value).reduce((sum,c)=>sum+(
  c===' '? .38 : /[0-9]/.test(c)? .63 : /[ilIjtfr.,:;!'|]/.test(c)? .43 :
  /[MWmw@%&]/.test(c)? 1.02 : /[A-Z]/.test(c)? .82 : /[a-z]/.test(c)? .7 :
  /^[\x20-\x7e]$/.test(c)? .72 : 1.12),0);
}
function wrapMeasured(value,size,maxWidth){
 const result=[];let line='';
 for(const word of clean(value).split(' ')){
  let remaining=Array.from(word);
  while(remaining.length){
   if(widthEm(line+(line?' ':'')+remaining.join(''))*size<=maxWidth){line+=(line?' ':'')+remaining.join('');remaining=[];}
   else if(line){result.push(line);line='';}
   else{
    let take=0;while(take<remaining.length&&widthEm(remaining.slice(0,take+1).join(''))*size<=maxWidth)take++;
    if(!take)throw Error('A character is too wide for the compact parcel label. Choose Full A5.');
    result.push(remaining.splice(0,take).join(''));
   }
  }
 }
 if(line)result.push(line);return result;
}
function boxedLabelOps({name,mobile,address,city,state,pin,locality,invoice,payment,article,isCod}){
 const ops=[box(4,4,BOX_W-8,14),text('INDIA POST / PARCEL LABEL',9,6,9,true),
 box(4,22,132,34),box(140,22,BOX_W-144,34),
 text('CUSTOMER ID',9,25,7,true),text(INDIA_POST_LABEL_CONFIG.customerId,9,35,14,true),
 text('DESTINATION PIN',145,25,7,true),text(pin,145,32,19,true),
 box(4,60,161,42),box(169,60,BOX_W-173,42),text('RECIPIENT NAME',9,63,7,true),text('MOBILE NUMBER',174,63,7,true)];
 const nameFont=13,nameLines=wrapMeasured(name,nameFont,150);
 if(nameLines.length>2)throw Error('Recipient name is too long for the large-text parcel label. Choose Full A5; the name will not be truncated.');
 nameLines.forEach((line,i)=>ops.push(text(line,9,71+i*14,nameFont,true)));
 const mobileFont=12;
 if(widthEm(mobile)*mobileFont>BOX_W-184)throw Error('Recipient mobile number is too long for this parcel label. Choose Full A5.');
 ops.push(text(mobile,174,74,mobileFont,true),box(4,106,BOX_W-8,107),text('DELIVERY ADDRESS',9,109,8,true));
 const font=12,lines=[address,[locality,city,state].filter(Boolean).join(', ')].flatMap(value=>wrapMeasured(value,font,BOX_W-20));
 if(lines.length>6)throw Error('Recipient address is too long for this large-text 100 × 140 mm parcel label. Choose Full A5; no delivery details have been removed.');
 let y=120;for(const line of lines){ops.push(text(line,9,y,font));y+=14;}
 const codText=isCod?payment.replace(/^COD - /,''):'N/A',payFont=Math.min(11,Math.floor(128/(codText.length*.7)));
 if(payFont<9)throw Error('Payment amount is too long for the compact parcel label. Choose Full A5.');
 ops.push(box(4,217,132,26),box(140,217,BOX_W-144,26),text('PAYMENT TYPE',9,220,7,true),text(isCod?'COD':'PREPAID',9,229,11,true),text('COD AMOUNT',145,220,7,true),text(codText,145,229,payFont,true));
 const invoiceLines=wrap(invoice,Math.floor((BOX_W-20)/9));
 if(invoiceLines.length>1)throw Error('Invoice number is too long for this compact layout. Choose Full A5.');
 ops.push(box(4,247,BOX_W-8,22),text('INVOICE NUMBER',9,250,7,true),text(invoiceLines[0],9,257,9,true));
 ops.push(box(4,273,BOX_W-8,62),text('FROM / SENDER',9,275,7,true),text('WELLWITH / '+INDIA_POST_LABEL_CONFIG.sender,9,284,9,true));
 INDIA_POST_LABEL_CONFIG.address.forEach((line,i)=>ops.push(text(line,9,294+i*9.5,7.5)));
 ops.push(text('Mobile: '+INDIA_POST_LABEL_CONFIG.mobile,9,325,7),text('GSTIN: 29ABAFD3264A1ZV',132,325,7,true));
 ops.push(box(4,339,BOX_W-8,BOX_H-343),text('CONSIGNMENT: '+article,9,342,10,true));
 const bits=code128Modules(article),unit=Math.min(.96,(BOX_W-30)/bits.length),left=(BOX_W-bits.length*unit)/2;
 const barHeight=Math.max(36,Math.ceil((bits.length-20)*unit*.15));
 bits.forEach((bar,i)=>{if(bar)ops.push(box(left+i*unit,355,unit,barHeight,true));});
 if(355+barHeight>BOX_H-4)throw Error('Barcode exceeds the compact parcel panel.');
 return ops.map(op=>({...op,x:op.x+(W-BOX_W)/2,y:op.y+(H-BOX_H)/2}));
}
export function createLabelModel(draft,sale,placement='a5',layout='full'){
 const article=normalizeArticle(draft.trackingNumber);if(!article.value)throw Error(article.error);
 const name=clean(draft.recipientName),mobile=clean(draft.recipientMobile),address=clean(draft.addressLine),city=clean(draft.city),state=clean(draft.state),pin=clean(draft.pincode),locality=clean(draft.postOffice),invoice=clean(sale.invoiceNo);
 if(!name||!mobile||!address||!city||!state||!invoice||!/^\d{6}$/.test(pin))throw Error('Complete the recipient and 6-digit PIN before generating the label.');
 const mode=String(sale.paymentMode??'').toLowerCase();const isCod=mode.includes('cod')||mode.includes('cash on delivery');
 const cod=Number(draft.codAmount||sale.total);if(isCod&&(!Number.isFinite(cod)||cod<=0))throw Error('Confirm COD amount before generating the label.');
 const payment=isCod?'COD - Rs. '+cod.toFixed(2):'PREPAID';
 if(!['a5','left','right'].includes(placement))throw Error('Choose A4 Left, A4 Right or A5.');
 if(!['full','boxed'].includes(layout))throw Error('Choose Full A5 or Compact parcel box.');
 if(layout==='boxed'){
  const ops=boxedLabelOps({name,mobile,address,city,state,pin,locality,invoice,payment,article:article.value,isCod});
  if(placement==='a5')return {width:W,height:H,article:article.value,ops,placement};
  const pageWidth=841.89,half=pageWidth/2,offset=(placement==='right'?half:0)+(half-W)/2;
  return {width:pageWidth,height:H,article:article.value,ops:ops.map(op=>({...op,x:op.x+offset})),placement};
 }
 // Conservative 1em width wrapping; never truncate text. Shrink only as far as readable 9pt.
 let font=12,lines=[];
 for(;font>=9;font--){lines=wrapFields([name,'Mobile: '+mobile,address,[locality,city,state].filter(Boolean).join(', ')],font);if(lines.length*(font+3)<=194)break;}
 if(font<9)throw Error('Recipient address is too long for one readable A5 label. Shorten repeated locality text without removing delivery details.');
 const ops=[box(25,25,W-50,58),text('INDIA POST CUSTOMER ID',36,33,9,true),text(INDIA_POST_LABEL_CONFIG.customerId,36,48,18,true),text('ORDER PAYMENT',226,33,8,true),text(payment,226,45,isCod?12:21,true),text('INDIA POST - SPEED POST',34,93,15,true),text('TO / RECIPIENT',34,119,11,true)];
 let y=139;for(let i=0;i<lines.length;i++){ops.push(text(lines[i],34,y,font,i===0));y+=font+3;}
 ops.push(text('PIN: '+pin,34,y+5,22,true));y+=35;
 // Sender is always beneath recipient. Reserve fixed bottom area for invoice and barcode.
 if(y>366)throw Error('Recipient address exceeds the readable A5 area.');
 const senderY=Math.max(350,y+5);
 ops.push(box(25,senderY-4,W-50,88),text('FROM / SENDER',34,senderY+4,10,true),text(INDIA_POST_LABEL_CONFIG.sender,34,senderY+19,12,true));
 INDIA_POST_LABEL_CONFIG.address.forEach((line,i)=>ops.push(text(line,34,senderY+35+i*11,9)));
 ops.push(text('Mobile: '+INDIA_POST_LABEL_CONFIG.mobile,34,senderY+68,9));
 const footerY=senderY+91;
 ops.push(text('INVOICE: '+invoice,34,footerY,9,true),text('CONSIGNMENT: '+article.value,34,footerY+15,13,true));
 const bits=code128Modules(article.value),unit=Math.min(1.65,344/bits.length),left=(W-bits.length*unit)/2,barHeight=Math.max(36,Math.ceil((bits.length-20)*unit*.15));
 bits.forEach((bar,i)=>{if(bar)ops.push(box(left+i*unit,footerY+34,unit,barHeight,true));});
 if(footerY+34+barHeight>H-24)throw Error('Address exceeds one A5 label.');
 if(placement==='a5')return {width:W,height:H,article:article.value,ops,placement};
 const pageWidth=841.89,half=pageWidth/2,offset=(placement==='right'?half:0)+(half-W)/2;
 return {width:pageWidth,height:H,article:article.value,ops:ops.map(op=>({...op,x:op.x+offset})),placement};
}

export function combineA4Labels(left,right){
 if(left?.placement!=='left'||right?.placement!=='right'||left.width!==right.width||left.height!==right.height||left.article===right.article)throw Error('Choose two distinct confirmed dispatch records.');
 return {width:left.width,height:left.height,article:left.article+'-'+right.article,ops:[...left.ops,...right.ops],placement:'two'};
}
// WinAnsi encoding supports Latin-1 and common punctuation. Never silently discard unsupported characters.
const winansi={'€':128,'‚':130,'ƒ':131,'„':132,'…':133,'†':134,'‡':135,'ˆ':136,'‰':137,'Š':138,'‹':139,'Œ':140,'Ž':142,'‘':145,'’':146,'“':147,'”':148,'•':149,'–':150,'—':151,'˜':152,'™':153,'š':154,'›':155,'œ':156,'ž':158,'Ÿ':159};
function hexPdf(value){return Array.from(value,c=>{const n=c.charCodeAt(0);const cp=winansi[c]??(n>=32&&n<=126||n>=160&&n<=255?n:undefined);if(cp===undefined||c.length!==1)throw Error('Unicode print rendering required.');return cp.toString(16).padStart(2,'0');}).join('');}
const enc=new TextEncoder();
function assemblePdf(objects){let pdf='%PDF-1.4\n',offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(enc.encode(pdf).length);pdf+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n';}const xref=enc.encode(pdf).length;pdf+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF';return enc.encode(pdf);}
export function buildBulkLabelModels(orders,oddSide='left',layout='full'){
 if(!Array.isArray(orders)||orders.length<1||orders.length>50||!['left','right'].includes(oddSide))throw Error('Select 1–50 confirmed orders and choose the final sticker side.');
 const articles=new Set(),invoices=new Set(),saleIds=new Set(),models=[];
 for(const row of orders){
  const {saved,sale,confirmed}=row,article=normalizeArticle(saved?.trackingNumber).value;
  if(!saved||!sale||saved.saleId!==sale.id||saved.invoiceNo!==sale.invoiceNo||sale.channel!=='online'||sale.status!=='completed'||!labelReady(saved,saved,confirmed)||!article||articles.has(article)||invoices.has(sale.invoiceNo)||saleIds.has(sale.id))throw Error('Each selected order must have a distinct invoice and confirmed saved article number.');
  articles.add(article);invoices.add(sale.invoiceNo);saleIds.add(sale.id);
 }
 for(let i=0;i<orders.length;i+=2){
  const a=orders[i],b=orders[i+1];
  if(!b)models.push(createLabelModel(a.saved,a.sale,oddSide,layout));
  else models.push(combineA4Labels(createLabelModel(a.saved,a.sale,'left',layout),createLabelModel(b.saved,b.sale,'right',layout)));
 }
 return models;
}
function pdfStream(model){
 return ['0 g 0 G 0.7 w',...model.ops.map(op=>op.kind==='text'?'BT /'+(op.bold?'F2':'F1')+' '+op.size+' Tf 1 0 0 1 '+num(op.x)+' '+num(model.height-op.y-op.size)+' Tm <'+hexPdf(op.value)+'> Tj ET':[num(op.x),num(model.height-op.y-op.h),num(op.w),num(op.h),'re',op.fill?'f':'S'].join(' '))].join('\n');

}
export function buildLabelPdf(model){return buildBulkLabelPdf([model]);}
export function buildBulkLabelPdf(models){
 if(!Array.isArray(models)||!models.length||models.length>25)throw Error('Select 1–50 labels.');
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids ['+models.map((_,i)=>(5+i*2)+' 0 R').join(' ')+'] /Count '+models.length+' >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
 for(const model of models){
  const stream=pdfStream(model),contentId=objects.length+2;
  objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+model.width+' '+model.height+'] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+contentId+' 0 R >>','<< /Length '+enc.encode(stream).length+' >>\nstream\n'+stream+'\nendstream');
 }
 return assemblePdf(objects);
}
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function labelSvg(model){
 return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+model.width+' '+model.height+'" role="img" aria-label="India Post label"><rect width="'+model.width+'" height="'+model.height+'" fill="white"/>'+model.ops.map(op=>op.kind==='text'?'<text x="'+op.x+'" y="'+(op.y+op.size)+'" font-size="'+op.size+'" font-weight="'+(op.bold?'700':'400')+'" fill="#000">'+esc(op.value)+'</text>':'<rect x="'+op.x+'" y="'+op.y+'" width="'+op.w+'" height="'+op.h+'" fill="'+(op.fill?'black':'none')+'" stroke="'+(op.fill?'none':'black')+'" stroke-width=".7"/>').join('')+'</svg>';
}
export function labelPrintDocument(model){return bulkLabelPrintDocument([model]);}
export function bulkLabelPrintDocument(models){
 const model=models[0];
 const isA4=model.placement==='left'||model.placement==='right'||model.placement==='two';const paper=isA4?'A4':'A5',width=isA4?'297mm':'148mm',height='210mm',orientation=isA4?'landscape':'portrait';
 return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>India Post '+paper+' label '+esc(model.article)+'</title><style>@page{size:'+paper+' '+orientation+';margin:0}html,body{margin:0;background:white;color:black;font-family:Arial,"Noto Sans Kannada",sans-serif}main{width:'+width+';height:'+height+';margin:0 auto;break-after:page;page-break-after:always}main:last-child{break-after:auto;page-break-after:auto}svg{width:100%;height:100%;display:block}@media print{button{display:none}}</style></head><body><button onclick="window.print()">Print / Save '+paper+' PDF</button>'+models.map(page=>'<main>'+labelSvg(page)+'</main>').join('')+'</body></html>';
}
