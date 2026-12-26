// Receipt uses the completed invoice's already-calculated rows and totals.
// A normal browser print dialog selects the paired 58 mm printer/paper; CSS cannot select a device.
/** @typedef {{index:number,name:string,sku:string,hsn:string,qty:number,unit:string,rate:number,gst:number,taxable:number,cgst:number,sgst:number,igst:number,gross:number}} ReceiptRow */
/** @typedef {{title:string,invoiceNo:string,date:string,actualSaleDate?:string,channel:string,legalName:string,address:string,gstin:string,phone?:string,customerName:string,customerAddress:string,mobile:string,customerGstin?:string,placeOfSupply:string,paymentMode:string,footer:string,rows:ReceiptRow[],taxableTotal:number,cgstTotal:number,sgstTotal:number,igstTotal:number,total:number,sameState:boolean}} ReceiptData */
/** @typedef {{rule:true}|{rule?:false,text:string,size:number,bold:boolean,center:boolean}} ImageLine */
/** @type {Record<string,string>} */
const htmlEscapes={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
/** @param {unknown} value */
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>htmlEscapes[c]??c);
/** @param {number} value */
const fmt=value=>'Rs. '+new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(value));
/** @param {unknown} label @param {unknown} value */
const line=(label,value,cls='')=>'<div class="line '+cls+'"><span>'+escape(label)+'</span><strong>'+escape(value)+'</strong></div>';
/** @param {ReceiptData} invoice */
export function thermalReceiptHtml({title,invoiceNo,date,actualSaleDate,channel,legalName,address,gstin,phone,customerName,customerAddress,mobile,customerGstin,placeOfSupply,paymentMode,footer,rows,taxableTotal,cgstTotal,sgstTotal,igstTotal,total,sameState}){
 return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>58 mm receipt - ${escape(invoiceNo)}</title>
 <style>*{box-sizing:border-box}html,body{margin:0;background:#fff;color:#000;font:11px/1.35 Arial,sans-serif}.toolbar{padding:10px;text-align:center;font-size:12px}.toolbar button{font:inherit;font-weight:bold;padding:10px;border:1px solid #222;background:#fff;color:#000;border-radius:5px}.receipt{width:48mm;max-width:100%;margin:auto;padding:0 0 2mm;overflow-wrap:anywhere}.receipt p{margin:2px 0}.head{text-align:center;border-bottom:1px dashed #000;padding-bottom:4px}.head h1{font-size:15px;line-height:1.15;margin:0 0 3px}.title{font-size:12px;margin:6px 0 3px;text-align:center}.meta{padding:4px 0;border-bottom:1px dashed #000}.item{padding:5px 0;border-bottom:1px dotted #000;break-inside:avoid}.item-name{font-weight:700}.line{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:4px;align-items:start}.line strong{text-align:right;overflow-wrap:anywhere}.small{font-size:10px}.totals{padding:4px 0}.grand{border-top:1px solid #000;padding-top:4px;font-size:13px}.foot{border-top:1px dashed #000;padding-top:4px}.sign{text-align:center;margin-top:8px}.toolbar p{max-width:320px;margin:5px auto}.toolbar button:focus-visible{outline:2px solid #000}
 @media print{@page{size:auto;margin:0}html,body{background:#fff;color:#000}.toolbar{display:none}.receipt{width:48mm;max-width:100%;margin:0 auto}.item,.totals{break-inside:avoid}}
 </style></head><body><div class="toolbar"><button id="thermal-print" type="button">Print 58 mm</button> <button id="thermal-download" type="button" disabled>Download receipt image</button> <button id="thermal-share" type="button" hidden disabled>Share receipt image</button><p id="thermal-status" role="status"></p><p>Select your paired thermal printer, 58 mm paper, actual size (100%), and turn off browser headers and footers.</p></div>
 <main class="receipt"><header class="head"><h1>${escape(legalName)}</h1><p>${escape(address)}</p><p>GSTIN: ${escape(gstin)}${phone?' · Phone: '+escape(phone):''}</p></header><h2 class="title">${escape(title)}</h2>
 <section class="meta"><p><strong>Invoice: ${escape(invoiceNo)}</strong></p><p>Invoice date: ${escape(date)} · ${escape(channel)}</p>${actualSaleDate?'<p>Actual sale date: '+escape(actualSaleDate)+'</p>':''}<p>Bill to: ${escape(customerName)}</p>${customerAddress?'<p>'+escape(customerAddress)+'</p>':''}<p>Mobile: ${escape(mobile)}</p>${customerGstin?'<p>GSTIN: '+escape(customerGstin)+'</p>':''}<p>Place of supply: ${escape(placeOfSupply)}</p></section>
 <section aria-label="Invoice items">${rows.map(r=>'<article class="item"><div class="item-name">'+escape(r.index)+'. '+escape(r.name)+'</div><div class="small">'+(r.sku?'SKU: '+escape(r.sku)+' · ':'')+'HSN: '+escape(r.hsn||'—')+' · GST '+escape(r.gst)+'%</div>'+line(String(r.qty)+' '+r.unit+' × '+fmt(r.rate),fmt(r.gross))+line('Taxable',fmt(r.taxable),'small')+(r.cgst?line('CGST',fmt(r.cgst),'small'):'')+(r.sgst?line('SGST',fmt(r.sgst),'small'):'')+(r.igst?line('IGST',fmt(r.igst),'small'):'')+'</article>').join('')}</section>
 <section class="totals">${line('Taxable value',fmt(taxableTotal))}${sameState||cgstTotal||sgstTotal?line('CGST',fmt(cgstTotal))+line('SGST',fmt(sgstTotal)):''}${!sameState||igstTotal?line('IGST',fmt(igstTotal)):''}${line('Invoice total',fmt(total),'grand')}</section>
 <footer class="foot"><p>Payment mode: ${escape(paymentMode)}</p><p>${escape(footer)}</p><p class="sign">For ${escape(legalName)}<br>Authorised Signatory</p></footer></main></body></html>`;
}

// Full-width 384-dot image for 203 dpi / 48 mm effective print area.
// Never truncate: reject an oversized receipt and retain the HTML print option.
/** @param {ReceiptData} data @param {(text:string,size:number,bold:boolean)=>number} measure */
export function thermalReceiptImageLines(data,measure,maxWidth=360){
 /** @type {ImageLine[]} */
 const lines=[];
 /** @param {unknown} text */
 const wrap=(text,size=22,bold=false,center=false)=>{
  const input=String(text??'');
  if(typeof Intl.Segmenter!=='function'&&/[^\x00-\x7f]/.test(input))throw Error('This browser cannot reliably wrap this receipt language. Use Print 58 mm instead.');
  const segments=typeof Intl.Segmenter==='function'?Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(input),x=>x.segment):Array.from(input);
  let current='';
  const emit=()=>{lines.push({text:current,size,bold,center});current='';};
  for(const segment of segments){
   if(segment==='\n'||segment==='\r\n'){emit();continue;}
   if(segment==='\r')continue;
   if(current&&measure(current+segment,size,bold)>maxWidth)emit();
   if(measure(segment,size,bold)>maxWidth)throw Error('A receipt character cannot fit at the selected width.');
   current+=segment;
  }
  emit();
 };
 const rule=()=>lines.push({rule:true});
 /** @param {unknown} label @param {unknown} value */
 const item=(label,value,size=22,bold=false)=>wrap(label+': '+String(value??''),size,bold);
 wrap(data.legalName,28,true,true);
 wrap(data.address,21,false,true);item('GSTIN',data.gstin,21);if(data.phone)item('Phone',data.phone,21);
 rule();wrap(data.title,24,true,true);item('Invoice',data.invoiceNo,23,true);item('Invoice date',data.date);if(data.actualSaleDate)item('Actual sale date',data.actualSaleDate);item('Channel',data.channel);
 item('Bill to',data.customerName);if(data.customerAddress)wrap(data.customerAddress);item('Mobile',data.mobile);if(data.customerGstin)item('Customer GSTIN',data.customerGstin);
 item('Place of supply',data.placeOfSupply);rule();
 for(const r of data.rows){
  wrap(r.index+'. '+r.name,24,true);
  if(r.sku)item('SKU',r.sku,20);item('HSN',r.hsn||'—',20);item('GST',r.gst+'%',20);
  wrap(String(r.qty)+' '+r.unit+' × '+fmt(r.rate),22);
  item('Taxable',fmt(r.taxable),21);if(r.cgst)item('CGST',fmt(r.cgst),20);if(r.sgst)item('SGST',fmt(r.sgst),20);if(r.igst)item('IGST',fmt(r.igst),20);
  item('Line total',fmt(r.gross),23,true);rule();
 }
 item('Taxable value',fmt(data.taxableTotal),22,true);
 if(data.sameState||data.cgstTotal||data.sgstTotal){item('CGST',fmt(data.cgstTotal));item('SGST',fmt(data.sgstTotal));}
 if(!data.sameState||data.igstTotal)item('IGST',fmt(data.igstTotal));
 rule();item('Invoice total',fmt(data.total),27,true);rule();item('Payment mode',data.paymentMode);wrap(data.footer,21);wrap('For '+data.legalName,21,true,true);wrap('Authorised Signatory',21,false,true);
 return lines;
}
/** @param {ReceiptData} data @param {Document} doc @returns {Promise<Blob>} */
export async function createThermalReceiptPng(data,doc){
 const canvas=doc.createElement('canvas');canvas.width=384;
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('Receipt image is unavailable on this browser.');
 /** @param {number} size @param {boolean} bold */
 const setFont=(size,bold)=>{ctx.font=(bold?'700 ':'400 ')+size+'px Arial, sans-serif';};
 const lines=thermalReceiptImageLines(data,(text,size,bold)=>{setFont(size,bold);return ctx.measureText(text).width;});
 /** @param {ImageLine} l */
 const lineHeight=l=>l.rule?12:Math.ceil(l.size*1.35);
 const height=24+lines.reduce((n,l)=>n+lineHeight(l),0);
 if(height>4096)throw Error('This receipt is too long for a reliable phone image. Use Print 58 mm instead; no items were removed.');
 canvas.height=height;ctx.fillStyle='#fff';ctx.fillRect(0,0,384,height);ctx.fillStyle='#000';ctx.textBaseline='top';
 let y=12;for(const l of lines){
  if(l.rule){ctx.fillRect(12,y+5,360,1);}
  else{setFont(l.size,l.bold);ctx.textAlign=l.center?'center':'left';ctx.fillText(l.text,l.center?192:12,y);}
  y+=lineHeight(l);
 }
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Unable to prepare receipt image. Use Print 58 mm instead.')),'image/png'));
}
