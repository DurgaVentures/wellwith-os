import assert from 'node:assert/strict';
import {writeFileSync,mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {normalizeArticle,code128Modules,createLabelModel,combineA4Labels,buildLabelPdf,buildBulkLabelModels,buildBulkLabelPdf,bulkLabelPrintDocument,labelReady,findDuplicateArticle,labelPrintDocument} from '../src/modules/fulfilment/indiaPostLabel.mjs';
import {requestLabelTarget,takeLabelTarget} from '../src/modules/fulfilment/dispatchLabelNavigation.mjs';
import {Code128Reader,BitArray} from '@zxing/library';
const draft={id:"synthetic",saleId:"synthetic",recipientName:"Synthetic O’Neil (Customer)",recipientMobile:"9000000000",addressLine:"Unit 12 / Block (B) – Test Road; A&B, Backslash \\ Test. Long-address line with multiple words, repeated for verification.",city:"Mangaluru",state:"Karnataka",pincode:"575002",postOffice:"Kadri",trackingNumber:"EA123456785IN",courier:"India Post",status:"pending",codAmount:0};
const sale={invoiceNo:"ONL-2026-27/TEST1",paymentMode:"UPI",total:100};
assert.equal(normalizeArticle(" ea123456785in ").value,"EA123456785IN");assert.equal(normalizeArticle("EA123456785IN").warning,"");
assert.ok(normalizeArticle("EA123456789IN").warning);assert.equal(normalizeArticle("1234567890123").value,"1234567890123");
for(const bad of ["https://example", "1234", "EA12345 6785IN", "<script>12345", "EA123456785IN\u0001"])assert.equal(normalizeArticle(bad).value,"");
assert.ok(labelReady(draft,draft,draft.trackingNumber));
assert.ok(!labelReady({...draft,addressLine:"unsaved"},draft,draft.trackingNumber));
assert.ok(!labelReady(draft,draft,""));
assert.ok(!labelReady({...draft,status:"dispatched"},draft,draft.trackingNumber));
assert.ok(!labelReady({...draft,status:"cancelled"},{...draft,status:"cancelled"},draft.trackingNumber));
assert.ok(findDuplicateArticle({other:{id:"other",saleId:"other",trackingNumber:draft.trackingNumber}},draft.saleId,draft.trackingNumber));
assert.ok(!findDuplicateArticle({same:draft},draft.saleId,draft.trackingNumber));
requestLabelTarget("uid-a","sale-1");assert.equal(takeLabelTarget("uid-b"),null);assert.equal(takeLabelTarget("uid-a"),null);requestLabelTarget("uid-a","sale-1");assert.equal(takeLabelTarget("uid-a"),"sale-1");assert.equal(takeLabelTarget("uid-a"),null);
const model=createLabelModel(draft,sale);
assert.equal(model.width,419.53);assert.equal(model.height,595.28);
assert.ok(model.ops.some(o=>o.value==="1309075351"));assert.ok(model.ops.some(o=>o.value==="PREPAID"));
assert.ok(model.ops.findIndex(o=>o.value==="TO / RECIPIENT")<model.ops.findIndex(o=>o.value==="FROM / SENDER"));
const bits=code128Modules(draft.trackingNumber);assert.ok(bits.slice(0,10).every(x=>!x)&&bits.slice(-10).every(x=>!x));
const row=new BitArray(bits.length*3);bits.forEach((b,i)=>{if(b)for(let j=0;j<3;j++)row.set(i*3+j);});
assert.equal(new Code128Reader().decodeRow(0,row).getText(),draft.trackingNumber);
const unicode=createLabelModel({...draft,addressLine:"ಕನ್ನಡ ಪರೀಕ್ಷೆ"},sale);assert.throws(()=>buildLabelPdf(unicode),/Unicode print rendering required/);assert.ok(labelPrintDocument(unicode).includes("ಕನ್ನಡ"));
const left=createLabelModel(draft,sale,'left'),right=createLabelModel({...draft,trackingNumber:'1234567890123',recipientName:'Synthetic Right'}, {...sale,invoiceNo:'ONL-TEST2'},'right');
assert.equal(left.width,841.89);assert.equal(left.height,595.28);
assert.ok(left.ops.every(o=>o.x>=24&&o.x+(o.w??0)<420.945-24));assert.ok(right.ops.every(o=>o.x>=420.945+24&&o.x+(o.w??0)<841.89-24));
const both=combineA4Labels(left,right);assert.equal(both.placement,'two');assert.throws(()=>combineA4Labels(left,createLabelModel(draft,sale,'right')));
assert.match(labelPrintDocument(both),/A4 landscape/);
const filled=model.ops.filter(o=>o.kind==='box'&&o.fill);assert.ok(filled.length>0);assert.ok(filled.every(o=>o.h>=36&&o.w<=2));assert.ok(filled[0].h>=.15*(filled.at(-1).x+filled.at(-1).w-filled[0].x));
const temp=mkdtempSync(join(tmpdir(),"india-post-label-"));try{
 const pdf=join(temp,"synthetic.pdf");writeFileSync(pdf,buildLabelPdf(model));const info=execFileSync("pdfinfo",[pdf],{encoding:"utf8"});assert.match(info,/Pages:\s+1/);assert.match(info,/419\.53 x 595\.28 pts/);
 // Decode the rendered PDF pixels, not merely the original module sequence.
 execFileSync("pdftoppm",["-r","150","-gray","-singlefile",pdf,join(temp,"barcode")]);
 const raw=readFileSync(join(temp,"barcode.pgm"));const header=raw.subarray(0,128).toString("ascii").match(/^P5\s+(\d+)\s+(\d+)\s+255\s/);assert.ok(header);
 const width=Number(header[1]),height=Number(header[2]),pixels=raw.subarray(header[0].length);assert.equal(pixels.length,width*height);
 const scanY=Math.round((filled[0].y+filled[0].h/2)*150/72);const pixelRow=new BitArray(width);for(let x=0;x<width;x++)if(pixels[scanY*width+x]<128)pixelRow.set(x);assert.equal(new Code128Reader().decodeRow(scanY,pixelRow).getText(),draft.trackingNumber);
 const extracted=execFileSync("pdftotext",["-layout",pdf,"-"],{encoding:"utf8"}).replace(/\s+/g," ");
 for(const value of ["1309075351","PREPAID","Synthetic O’Neil (Customer)","Unit 12 / Block (B) – Test Road; A&B, Backslash \\ Test.","Long-address line with multiple words, repeated for verification.","PIN: 575002","DURGA VENTURES","ONL-2026-27/TEST1","EA123456785IN"])assert.ok(extracted.includes(value),value+" absent: "+extracted);
 const entries=Array.from({length:5},(_,i)=>{const id='bulk-'+i,trackingNumber='123456789012'+i,invoiceNo='ONL-BULK-'+i;return {saved:{...draft,id,saleId:id,invoiceNo,trackingNumber},confirmed:trackingNumber,sale:{...sale,id,invoiceNo,channel:'online',status:'completed'}};});
 const sheets=buildBulkLabelModels(entries,'right');assert.equal(sheets.length,3);assert.equal(sheets[2].placement,'right');assert.equal(buildBulkLabelModels(entries.slice(0,4)).length,2);assert.throws(()=>buildBulkLabelModels([entries[0],entries[0]]));assert.throws(()=>buildBulkLabelModels([{...entries[0],confirmed:''}]));assert.throws(()=>buildBulkLabelModels([{...entries[0],sale:{...entries[0].sale,status:'cancelled'}}]));
 const multi=join(temp,'bulk.pdf');writeFileSync(multi,buildBulkLabelPdf(sheets));assert.match(execFileSync('pdfinfo',[multi],{encoding:'utf8'}),/Pages:\s+3/);const finalPage=execFileSync('pdftotext',['-f','3','-l','3','-layout',multi,'-'],{encoding:'utf8'});assert.ok(finalPage.includes('ONL-BULK-4'));assert.ok(!finalPage.includes('ONL-BULK-3'));assert.equal((bulkLabelPrintDocument(sheets).match(/<main>/g)??[]).length,3);
 // Compact panel uses unchanged A5/A4 paper geometry and only one 100×140 mm physical face.
 const compact=createLabelModel(draft,sale,'a5','boxed'),compactRight=createLabelModel({...draft,trackingNumber:'1234567890123',recipientName:'Synthetic Right',codAmount:750},{...sale,paymentMode:'COD',total:750,invoiceNo:'ONL-TEST2'},'right','boxed');
 assert.equal(compact.width,model.width);assert.equal(compact.height,model.height);
 assert.deepEqual(createLabelModel(draft,sale,'a5','full'),model);
 const bounds={x:(419.53-100*72/25.4)/2,y:(595.28-140*72/25.4)/2,w:100*72/25.4,h:140*72/25.4},eps=.05;
 assert.ok(Math.abs(bounds.w*25.4/72-100)<eps);assert.ok(Math.abs(bounds.h*25.4/72-140)<eps);
 assert.equal(compact.article,draft.trackingNumber);assert.ok(compact.ops.some(o=>o.value?.includes('Synthetic')&&o.size===13));assert.ok(compact.ops.some(o=>o.value==='9000000000'&&o.size===12));assert.ok(compact.ops.some(o=>o.value?.includes('Unit 12')&&o.size===12));assert.equal(compact.ops.filter(o=>o.kind==='box'&&!o.fill).length,11);
 assert.ok(compact.ops.some(o=>o.value==='575002'&&o.size>=19));
 assert.ok(compactRight.ops.some(o=>o.value==='Rs. 750.00'));
 assert.ok(compact.ops.every(o=>o.x>=bounds.x&&o.y>=bounds.y&&o.x+(o.w??0)<=bounds.x+bounds.w+.01&&o.y+(o.h??o.size??0)<=bounds.y+bounds.h+.01));
 assert.throws(()=>createLabelModel({...draft,addressLine:'X '.repeat(400)},sale,'a5','boxed'),/Choose Full A5/);
 assert.throws(()=>createLabelModel(draft,sale,'a5','invalid'),/Choose Full A5/);
 const compactUnicode=createLabelModel({...draft,addressLine:'ಕನ್ನಡ ಪರೀಕ್ಷೆ'},sale,'a5','boxed');
 assert.throws(()=>buildLabelPdf(compactUnicode),/Unicode print rendering required/);assert.ok(labelPrintDocument(compactUnicode).includes('ಕನ್ನಡ'));
 const compactLeft=createLabelModel(draft,sale,'left','boxed'),compactBoth=combineA4Labels(compactLeft,compactRight);
 const cp=join(temp,'compact.pdf');writeFileSync(cp,buildLabelPdf(compactBoth));assert.match(execFileSync('pdfinfo',[cp],{encoding:'utf8'}),/841\.89 x 595\.28 pts/);
 const extractedCompact=execFileSync('pdftotext',['-f','1','-l','1','-raw',cp,'-'],{encoding:'utf8'}).replace(/\s+/g,' ');
 for(const phrase of ['Synthetic O’Neil (Customer)','Unit 12 / Block (B) – Test Road; A&B, Backslash \\ Test.','Long-address line with multiple words, repeated for verification.','DESTINATION PIN 575002','1309075351','Rs. 750.00','EA123456785IN','1234567890123','DURGA VENTURES','GSTIN: 29ABAFD3264A1ZV','ONL-TEST2'])assert.ok(extractedCompact.includes(phrase),phrase+' absent: '+extractedCompact);
 // Verify real PDF glyph bounding boxes land in an independent information rectangle.
 const bbox=execFileSync('pdftotext',['-bbox',cp,'-'],{encoding:'utf8'});
 const rects=compactBoth.ops.filter(o=>o.kind==='box'&&!o.fill);
 const words=[...bbox.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)];
 assert.ok(words.length>50);
 for(const [,xs,ys,xe,ye,word] of words){
  const x=Number(xs),y=Number(ys),right=Number(xe),bottom=Number(ye);
  assert.ok(rects.some(r=>x>=r.x+.2&&y>=r.y+.2&&right<=r.x+r.w-.2&&bottom<=r.y+r.h-.2),'Text outside its box: '+word+' '+[x,y,right,bottom]);
 }
 for(const dpi of [150,300]){
  execFileSync('pdftoppm',['-r',String(dpi),'-gray','-singlefile',cp,join(temp,'compact-pixels')]);
  const packed=readFileSync(join(temp,'compact-pixels.pgm')),header=packed.subarray(0,128).toString('ascii').match(/^P5\s+(\d+)\s+(\d+)\s+255\s/);assert.ok(header);
  const w=Number(header[1]),h=Number(header[2]),pixels=packed.subarray(header[0].length);assert.equal(pixels.length,w*h);
  for(const side of [compactLeft,compactRight]){
   const sideBars=side.ops.filter(o=>o.kind==='box'&&o.fill),scanY=Math.round((sideBars[0].y+sideBars[0].h/2)*dpi/72);
   const start=Math.round((side.placement==='left'?0:side.width/2)*dpi/72),end=Math.min(w,Math.round((side.placement==='left'?side.width/2:side.width)*dpi/72)),pixelRow=new BitArray(end-start);
   for(let x=start;x<end;x++)if(pixels[scanY*w+x]<128)pixelRow.set(x-start);
   assert.equal(new Code128Reader().decodeRow(scanY,pixelRow).getText(),side.article);
  }
 }
 for(const odd of ['left','right']){
  const boxedSheets=buildBulkLabelModels(entries,odd,'boxed');assert.equal(boxedSheets.length,3);assert.equal(boxedSheets[2].placement,odd);assert.ok(boxedSheets[2].ops.every(o=>odd==='left'?o.x<420.945:o.x>420.945));
 }
 console.log('Compact 100 × 140 mm per face: complete long address, A4 slots, 150/300 DPI pixel Code128 both labels, COD, Unicode and too-long fallback passed.');
 const a4=join(temp,"two.pdf");writeFileSync(a4,buildLabelPdf(both));const landscape=execFileSync("pdfinfo",[a4],{encoding:"utf8"});assert.match(landscape,/Pages:\s+1/);assert.match(landscape,/841\.89 x 595\.28 pts/);
 const pair=execFileSync("pdftotext",["-layout",a4,"-"],{encoding:"utf8"});for(const value of ["Synthetic Right","Synthetic O’Neil (Customer)","EA123456785IN","1234567890123","ONL-TEST2","ONL-2026-27/TEST1"])assert.ok(pair.includes(value),value);
 console.log("A4 landscape left/right two-distinct-order extraction and die-cut margins passed.");
 console.log("One-page A5 vector PDF extraction and Code128 roundtrip passed; Unicode print fallback, validation, save-gate, duplicate and navigation checks passed.");
}finally{rmSync(temp,{recursive:true,force:true});}
