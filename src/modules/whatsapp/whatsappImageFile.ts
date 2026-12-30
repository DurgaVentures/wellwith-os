/** Inspect actual JPEG/PNG bytes, not the browser's sometimes-empty MIME.
 * No conversion, network, arbitrary URL, or external transfer. */
export async function inspectWhatsAppImage(file:File){
 if(file.size<5||file.size>5*1024*1024)return null;
 const bytes=new Uint8Array(await file.arrayBuffer());
 const png=bytes.length>8&&[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n);
 const jpeg=bytes.length>4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217;
 const mimeType=png?'image/png':jpeg?'image/jpeg':null;if(!mimeType)return null;
 const stem=file.name.replace(/\.[^.]*$/,'').replace(/[^a-zA-Z0-9._ -]/g,'_').replace(/\.{2,}/g,'.').replace(/^\.+|\.+$/g,'').trim().slice(0,170)||'whatsapp-image';
 const name=stem+(mimeType==='image/jpeg'?'.jpg':'.png');
 let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return {name,mimeType,size:bytes.length,base64:btoa(binary)};
}
