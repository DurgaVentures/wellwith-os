import {BarcodeFormat,EncodeHintType,QRCodeWriter} from '@zxing/library';

/** ZIP-free local raster QR rendering using the already installed ZXing writer.
 * White quiet zone remains intact; no logos/overlays or remote QR provider. */
export function qrPng(text:string,size=1024):string{
 if(typeof text!=='string'||!text||text.length>2048||!Number.isInteger(size)||size<256||size>2048)throw Error('QR content cannot be rendered.');
 const hints=new Map<EncodeHintType,unknown>([[EncodeHintType.MARGIN,4]]);
 const bits=new QRCodeWriter().encode(text,BarcodeFormat.QR_CODE,size,size,hints);
 const canvas=document.createElement('canvas');canvas.width=bits.getWidth();canvas.height=bits.getHeight();
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('QR image rendering is unavailable.');
 const data=ctx.createImageData(canvas.width,canvas.height);data.data.fill(255);
 for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++)if(bits.get(x,y)){const i=(y*canvas.width+x)*4;data.data[i]=0;data.data[i+1]=0;data.data[i+2]=0;}
 ctx.putImageData(data,0,0);return canvas.toDataURL('image/png');
}
export function qrDownload(png:string,name:string){const a=document.createElement('a');a.href=png;a.download=(name.toLowerCase().replace(/[^a-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60)||'wellwith')+'-qr.png';a.click();}
export function qrPrint(png:string,name:string,link:string){
 const w=window.open('','_blank');if(!w)throw Error('Print window was blocked. Download the PNG to print instead.');
 // Build an isolated print sheet using text nodes, not HTML interpolation.
 w.opener=null;const d=w.document;d.title='WELLWITH QR';
 const root=d.createElement('main');root.style.cssText='font-family:system-ui,sans-serif;text-align:center;margin:20mm auto;max-width:160mm;color:#000';
 const heading=d.createElement('h1');heading.textContent=name;heading.style.fontSize='22pt';
 const image=d.createElement('img');image.alt='Scannable QR code';image.style.cssText='display:block;width:90mm;max-width:95%;height:auto;margin:8mm auto;image-rendering:pixelated';
 const note=d.createElement('p');note.textContent='Scan with your phone camera';const url=d.createElement('p');url.textContent=link;url.style.cssText='font-size:10pt;overflow-wrap:anywhere';
 root.append(heading,image,note,url);d.body.append(root);image.onload=()=>{w.focus();w.print();};image.src=png;
}
