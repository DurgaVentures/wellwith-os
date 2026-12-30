/** Interactive WhatsApp draft format; no provider, runtime, or customer reads.
 * Old schemaVersion:1 config remains readable byte-for-byte. Rich config is
 * an additive exact union member requiring separately reviewed release. */
export type Reply={id:string;title:string};
export type Row=Reply&{description:string};
export type Section={id:string;title:string;rows:Row[]};
export type Header={kind:'none'|'text'|'image'|'video'|'document';text:string;mediaId:string};
export type InteractiveConfig={format:'buttons'|'list';body:string;footer:string;productId:string;header:Header;buttons:Reply[];listButton:string;sections:Section[]};
export const dynamicVariables=[
 ['customer.name','Customer name','Sample Customer'],['customer.mobile','Mobile number','+91 90000 00000'],['customer.lastPurchasedProduct','Last purchased product','Sample product'],['customer.lastPurchaseDate','Last purchase date','01 Dec 2026'],['order.number','Order number','SAMPLE-001'],['order.totalPaise','Order amount (formatted)','₹749 (sample)'],['invoice.number','Invoice number','SAMPLE-INV'],['shipment.trackingNumber','Tracking number','SAMPLE-TRACK'],['staff.name','Assigned staff name','Sample staff'],['time.now','Current date and time','31 Dec 2026, 10:00'],['previous.output','Previous node output · planned','Sample output'],['product.name','Product name','Sample product'],['product.mrp','MRP (verified product)','₹849 (sample)'],['product.reviewedPrepaidPrice','Reviewed prepaid offer','₹749 (sample)'],['exhibition.name','Exhibition name','Sample exhibition'],['customer.city','Customer city','Sample city']
] as const;
const plain=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const exact=(v:unknown,k:string[]):v is Record<string,any>=>plain(v)&&Object.keys(v).length===k.length&&k.every(a=>Object.hasOwn(v,a));
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max&&!/[\x00-\x08\x0b-\x1f\x7f]/.test(v);
const single=(v:unknown,max:number):v is string=>text(v,max)&&!/[\r\n\t]/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const unique=(a:{id:string}[])=>new Set(a.map(x=>x.id)).size===a.length;
const button=(b:unknown)=>exact(b,['id','title'])&&id(b.id)&&single(b.title,20);
export const emptyInteractive=():InteractiveConfig=>({format:'buttons',body:'',footer:'',productId:'',header:{kind:'none',text:'',mediaId:''},buttons:[{id:'button1',title:''}],listButton:'',sections:[]});
export function isLegacyInteractive(c:unknown){return exact(c,['body','productId','header','buttons'])&&text(c.body,1024)&&text(c.productId,150)&&exact(c.header,['kind','mediaId'])&&['none','video','image'].includes(c.header.kind)&&text(c.header.mediaId,150)&&Array.isArray(c.buttons)&&c.buttons.length>=1&&c.buttons.length<=3&&c.buttons.every(button)&&unique(c.buttons);}
export function isRichInteractive(c:unknown):c is InteractiveConfig{
 if(!exact(c,['format','body','footer','productId','header','buttons','listButton','sections'])||!['buttons','list'].includes(c.format)||!text(c.body,1024)||!single(c.footer,60)||!text(c.productId,150)||!exact(c.header,['kind','text','mediaId'])||!['none','text','image','video','document'].includes(c.header.kind)||!single(c.header.text,60)||!text(c.header.mediaId,150)||!Array.isArray(c.buttons)||!Array.isArray(c.sections)||!single(c.listButton,20))return false;
 const h=c.header;if(h.kind==='none'&&(h.text!==''||h.mediaId!=='')||h.kind==='text'&&h.mediaId!==''||['image','video','document'].includes(h.kind)&&h.text!=='')return false;
 if(c.format==='buttons')return c.sections.length===0&&c.listButton===''&&c.buttons.length>=1&&c.buttons.length<=3&&c.buttons.every(button)&&unique(c.buttons);
 if(c.buttons.length||!['none','text'].includes(h.kind)||c.sections.length<1||c.sections.length>10||!c.sections.every((s:unknown)=>exact(s,['id','title','rows'])&&id(s.id)&&single(s.title,24)&&Array.isArray(s.rows)&&s.rows.length>0&&s.rows.length<=10&&s.rows.every((r:unknown)=>exact(r,['id','title','description'])&&id(r.id)&&single(r.title,24)&&single(r.description,72))))return false;
 const rows=c.sections.flatMap((s:Section)=>s.rows);return rows.length<=10&&unique(c.sections)&&unique(rows)&&new Set([...c.sections,...rows].map(x=>x.id)).size===c.sections.length+rows.length;
}
export const interactiveConfigOk=(c:unknown)=>!!isLegacyInteractive(c)||isRichInteractive(c);
export function toRichInteractive(c:unknown):InteractiveConfig{
 if(isRichInteractive(c))return JSON.parse(JSON.stringify(c));
 if(isLegacyInteractive(c)){const old=c as any;return {...emptyInteractive(),body:old.body,productId:old.productId,header:{kind:old.header.kind,text:'',mediaId:old.header.kind==='none'?'':old.header.mediaId},buttons:JSON.parse(JSON.stringify(old.buttons))};}
 return emptyInteractive();
}
export function interactivePorts(c:unknown){if(!interactiveConfigOk(c))return [] as {id:string;label:string}[];const d=toRichInteractive(c);return d.format==='buttons'?d.buttons.map(b=>({id:'button:'+b.id,label:b.title||'Unnamed button'})):d.sections.flatMap(s=>s.rows.map(r=>({id:'row:'+r.id,label:r.title||'Unnamed option'})));}
export function previewDynamic(value:string){return value.replace(/\{\{([\w.]+)\}\}/g,(token,key)=>dynamicVariables.find(x=>x[0]===key)?.[2]??token);}
function unknownTokens(value:string){const remaining=value.replace(/\{\{([\w.]+)\}\}/g,(token,key)=>dynamicVariables.some(x=>x[0]===key)?'':token);return remaining.includes('{{')||remaining.includes('}}');}
export function interactiveIssues(input:unknown){if(!interactiveConfigOk(input))return ['Interactive message format is invalid.'];const c=toRichInteractive(input),issues:string[]=[];if(!c.body.trim())issues.push('Add message body.');if(c.header.kind==='text'&&!c.header.text.trim())issues.push('Enter header text.');if(['image','video','document'].includes(c.header.kind)&&!c.header.mediaId.trim())issues.push('Select a saved media reference.');
 const maxPairs:Array<[string,number]>=[[c.body,1024],[c.footer,60],[c.header.text,60]];
 if(c.format==='buttons'){if(c.buttons.some(b=>!b.title.trim()))issues.push('Name every button.');if(new Set(c.buttons.map(b=>b.title.trim().toLowerCase())).size!==c.buttons.length)issues.push('Use unique button titles.');maxPairs.push(...c.buttons.map(b=>[b.title,20] as [string,number]));}
 else{if(!c.listButton.trim())issues.push('Name the list button.');if(c.sections.length>1&&c.sections.some(s=>!s.title.trim()))issues.push('Name each list section.');if(c.sections.some(s=>s.rows.some(r=>!r.title.trim())))issues.push('Name every list option.');maxPairs.push([c.listButton,20],...c.sections.flatMap(s=>[[s.title,24] as [string,number],...s.rows.flatMap(r=>[[r.title,24],[r.description,72]] as Array<[string,number]>)]));}
 if(maxPairs.some(([v])=>unknownTokens(v)))issues.push('Use only supported dynamic variables.');if(maxPairs.some(([v,m])=>previewDynamic(v).length>m))issues.push('Sample variable expansion exceeds a message limit.');return issues;
}
