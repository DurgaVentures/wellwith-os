import PDFDocument from 'pdfkit';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import type {invoicePrintModel} from './invoicePrintModel.js';
type Model=ReturnType<typeof invoicePrintModel>;
type FontInfo={hasGlyphForCodePoint:(n:number)=>boolean};
const req=createRequire(resolve(typeof __dirname==='string'?join(__dirname,'../../package.json'):join(process.cwd(),'package.json')));
const fontkit=req('fontkit') as {openSync:(path:string)=>FontInfo};
const segmenter=new Intl.Segmenter('en',{granularity:'grapheme'});
const money=(v:number)=>'₹'+new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2}).format(v);
const ink='#1b2e22',muted='#52665a',line='#dce5dd',green='#315c3b';
const PAGE_H=841.89,LEFT=36,RIGHT=559.28,W=RIGHT-LEFT,BOTTOM=794;
const sizes={latin:'@fontsource/noto-sans/files/noto-sans-latin',extended:'@fontsource/noto-sans/files/noto-sans-latin-ext',kannada:'@fontsource/noto-sans-kannada/files/noto-sans-kannada-kannada'};

export async function renderInvoicePdf(model:Model):Promise<Buffer>{
 if(!model||!Array.isArray(model.rows)||!model.rows.length||model.rows.length>300)throw Error('Unsupported invoice size for PDF.');
 const date=new Date(model.invoiceDate+'T00:00:00Z');
 if(!Number.isFinite(date.getTime()))throw Error('Invalid invoice date.');
 const doc=new PDFDocument({size:'A4',margin:0,autoFirstPage:false,bufferPages:true,compress:true,info:{Title:'Tax Invoice',CreationDate:date,ModDate:date}});
 const fonts:Record<string,FontInfo>={};
 for(const [family,base] of Object.entries(sizes))for(const weight of [400,700]){
  const key=family+weight,path=req.resolve(base+'-'+weight+'-normal.woff');
  doc.registerFont(key,path);fonts[key]=fontkit.openSync(path);
 }
 const chunks:Buffer[]=[];let rejectPdf:(e:unknown)=>void=()=>{};
 const promise=new Promise<Buffer>((resolvePdf,reject)=>{rejectPdf=reject;doc.on('data',d=>chunks.push(Buffer.from(d)));doc.on('error',reject);doc.on('end',()=>resolvePdf(Buffer.concat(chunks)))});
 const clusters=(value:string)=>Array.from(segmenter.segment(value),x=>x.segment);
 const keyFor=(cluster:string,bold:boolean)=>{
  const weight=bold?700:400;
  const options=/[\u0c80-\u0cff]/u.test(cluster)?['kannada','latin','extended']:['latin','extended','kannada'];
  for(const family of options){const key=family+weight;if([...cluster].every(c=>fonts[key].hasGlyphForCodePoint(c.codePointAt(0)!)||/[\u200c\u200d]/u.test(c)))return key;}
  throw Error('Invoice contains an unsupported font glyph.');
 };
 function runs(value:string,bold:boolean){const out:{key:string;text:string}[]=[];for(const cluster of clusters(value)){
  const key=keyFor(cluster,bold),last=out.at(-1);if(last?.key===key)last.text+=cluster;else out.push({key,text:cluster});
 }return out;}
 function measure(value:string,size:number,bold=false){return runs(value,bold).reduce((v,r)=>v+doc.font(r.key).fontSize(size).widthOfString(r.text),0);}
 function wrap(value:string,width:number,size:number,bold=false){
  const result:string[]=[];
  for(const paragraph of String(value??'').replace(/\r\n?/g,'\n').replace(/\t/g,' ').split('\n')){
   let current='';
   for(const word of paragraph.split(/\s+/).filter(Boolean)){
    const candidate=current?current+' '+word:word;
    if(measure(candidate,size,bold)<=width){current=candidate;continue;}
    if(current)result.push(current);current='';
    for(const ch of clusters(word)){if(current&&measure(current+ch,size,bold)>width){result.push(current);current='';}current+=ch;}
   }
   result.push(current);
  }
  return result;
 }
 function write(value:string,x:number,y:number,size=10,bold=false,color=ink,align:'left'|'right'='left',width=0){
  let px=align==='right'?x+width-measure(value,size,bold):x;
  for(const r of runs(value,bold)){doc.font(r.key).fontSize(size).fillColor(color);doc.text(r.text,px,y,{lineBreak:false});px+=doc.widthOfString(r.text);}
 }
 function block(value:string,x:number,y:number,width:number,size=10,bold=false,color=ink,lheight=15){
  const lines=wrap(value,width,size,bold);lines.forEach((t,i)=>write(t,x,y+i*lheight,size,bold,color));return lines.length*lheight;
 }
 function rule(x:number,y:number,width:number,color=line){doc.strokeColor(color).lineWidth(.6).moveTo(x,y).lineTo(x+width,y).stroke();}
 function newPage(continued:boolean){
  if(doc.bufferedPageRange().count>=30)throw Error('Invoice exceeds page limit.');
  doc.addPage();doc.rect(LEFT,36,W,4).fill(green);write('WELLWITH',LEFT,49,15,true,green);write(model.title,LEFT,49,15,true,ink,'right',W);
  write(model.invoiceNo,LEFT,71,11,true,green);write(model.invoiceDate,LEFT,71,10,false,muted,'right',W);
  if(continued)write('Continued',LEFT,89,9,false,muted);
  return continued?110:102;
 }
 const widths=[168,47,37,72,33,79,87],cols=widths.map((_,i)=>LEFT+widths.slice(0,i).reduce((a,b)=>a+b,0));
 function tableHead(y:number){doc.rect(LEFT,y,W,25).fill('#e9f1e8');['Item / SKU','HSN','Qty','Unit price','GST','Taxable','Amount'].forEach((s,i)=>write(s,cols[i]+5,y+7,8,true,green,i>=2?'right':'left',widths[i]-10));return y+25;}
 try{
  let y=newPage(false);
  const gap=12,col=(W-gap)/2;doc.rect(LEFT,y,W,1).fill(line);
  const sellerHeight=block(model.seller.legalName,LEFT,y+13,col,11,true,ink,17);
  let sy=y+13+sellerHeight;sy+=block(model.seller.address,LEFT,sy,col,10,false,muted,15);
  sy+=block('GSTIN: '+model.seller.gstin,LEFT,sy,col,10,false,ink,15);
  if(model.seller.phone)sy+=block('Phone: '+model.seller.phone,LEFT,sy,col,9,false,muted,15);
  const bx=LEFT+col+gap;write('BILL TO',bx,y+13,9,true,green);let by=y+27;
  by+=block(model.buyer.name,bx,by,col,11,true,ink,17);by+=block(model.buyer.address,bx,by,col,10,false,muted,15);
  if(model.buyer.mobile)by+=block('Mobile: '+model.buyer.mobile,bx,by,col,9,false,muted,15);
  if(model.buyer.gstin)by+=block('GSTIN: '+model.buyer.gstin,bx,by,col,9,false,muted,15);
  by+=block('Place of supply: '+model.buyer.place,bx,by,col,9,false,muted,15);
  y=Math.max(sy,by)+10;
  if(y>BOTTOM-100)throw Error('Invoice address is too long for header.');
  write('Channel: '+model.channel+'   Payment: '+model.paymentMode,LEFT,y,10,false,muted);y+=19;
  if(model.actualSaleDate){write('Sale date: '+model.actualSaleDate,LEFT,y,9,false,muted);y+=15;}
  y=tableHead(y);
  for(const row of model.rows){
   const label=String(row.number)+'. '+row.productName;
   const labels=wrap(label,widths[0]-10,10,true);
   const skus=row.sku?wrap(row.sku,widths[0]-10,8):[];
   const values=[row.hsn,String(row.quantity)+(row.unit?' '+row.unit:''),money(row.unitPrice),String(row.rate)+'%',money(row.taxable),money(row.gross)];
   const wrapped=values.map((v,i)=>wrap(v,widths[i+1]-10,9));
   const h=Math.max(labels.length*15+skus.length*12,...wrapped.map(x=>x.length*15),20)+10;
   if(h>150)throw Error('Invoice row too long for safe PDF.');
   if(y+h>BOTTOM){y=tableHead(newPage(true));}
   labels.forEach((t,i)=>write(t,cols[0]+5,y+5+15*i,10,true));
   skus.forEach((t,i)=>write(t,cols[0]+5,y+5+15*labels.length+12*i,8,false,muted));
   wrapped.forEach((lines,i)=>lines.forEach((t,j)=>write(t,cols[i+1]+5,y+5+15*j,9,false,ink,i>=1?'right':'left',widths[i+1]-10)));
   y+=h;rule(LEFT,y,W);
  }
  const footerLines=wrap(model.footer,W-16,9).length,disclaimerLines=wrap(model.disclaimer,W-16,8).length;
  const closing=24+(model.taxes.length+1)*18+32+footerLines*13+disclaimerLines*12+36;
  if(closing>BOTTOM-110)throw Error('Invoice footer too long.');
  if(y+closing>BOTTOM)y=newPage(true);
  y+=14;
  const tx=LEFT+W-220;
  write('Taxable total',tx,y,10);write(money(model.taxableTotal),tx,y,10,true,ink,'right',220);y+=18;
  for(const tax of model.taxes){write(tax.label,tx,y,10);write(money(tax.amount),tx,y,10,false,ink,'right',220);y+=18;}
  doc.rect(tx-7,y-5,227,28).fill('#e9f1e8');write('Grand total',tx,y,12,true,green);write(money(model.grandTotal),tx,y,12,true,green,'right',220);y+=40;
  write(model.signature,tx,y,9,true,muted,'right',220);y+=20;
  y+=block(model.footer,LEFT,y,W-16,9,false,muted,13);block(model.disclaimer,LEFT,y+5,W-16,8,false,muted,12);
  const count=doc.bufferedPageRange().count;
  for(let i=0;i<count;i++){doc.switchToPage(i);rule(LEFT,808,W);write('WELLWITH OS · Invoice',LEFT,814,8,false,muted);write((i+1)+' / '+count,LEFT,814,8,false,muted,'right',W);}
  doc.end();
 }catch(e){doc.destroy();rejectPdf(e);}
 const output=await promise;
 if(output.length<100||output.length>10*1024*1024||output.subarray(0,5).toString()!=='%PDF-')throw Error('Invoice PDF output failed validation.');
 return output;
}
