/** Shared internal bounded HTTP acceptance transport. The caller must validate
 * its exact reviewed payload with its own allowlist. No retries or logging. */
const unknown=()=>Error('Provider acceptance unverified.');
export async function boundedJson(response:Response){
 if(!response.ok||response.redirected){await response.body?.cancel().catch(()=>undefined);throw unknown();}
 const reader=response.body?.getReader();if(!reader)throw unknown();
 const chunks:Uint8Array[]=[];let bytes=0;
 try{while(true){const x=await reader.read();if(x.done)break;bytes+=x.value.byteLength;if(bytes>65536)throw unknown();chunks.push(x.value);}}
 finally{await reader.cancel().catch(()=>undefined);}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw unknown();}
}

export async function sendBoundedWhatsAppServicePayload(line:string,recipient:string,payload:unknown,access:string,fetcher:typeof fetch=fetch){
 if(!/^[1-9]\d{0,31}$/.test(line)||!/^91[6-9]\d{9}$/.test(recipient)||typeof access!=='string'||!access||!payload||typeof payload!=='object'||(payload as Record<string,unknown>).to!==recipient||(payload as Record<string,unknown>).messaging_product!=='whatsapp')throw unknown();
 const response=await fetcher('https://graph.facebook.com/v27.0/'+encodeURIComponent(line)+'/messages',{method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(7000)});
 const result=await boundedJson(response);
 if(!Array.isArray(result?.contacts)||result.contacts.length!==1||result.contacts[0]?.wa_id!==recipient||!Array.isArray(result?.messages)||result.messages.length!==1||typeof result.messages[0]?.id!=='string'||!/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(result.messages[0].id))throw unknown();
 return result.messages[0].id as string;
}
