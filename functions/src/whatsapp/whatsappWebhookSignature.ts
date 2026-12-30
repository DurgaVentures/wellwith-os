import {createHmac,timingSafeEqual} from 'node:crypto';
/** Shared raw-byte Meta HMAC verifier. No provider or token lookup. */
export function validSignature(rawBody:Buffer,supplied:string,secret:string):boolean{
 if(!/^sha256=[a-f0-9]{64}$/i.test(supplied))return false;
 const expected='sha256='+createHmac('sha256',secret).update(rawBody).digest('hex'),a=Buffer.from(supplied.toLowerCase()),b=Buffer.from(expected);
 return a.length>0&&a.length===b.length&&timingSafeEqual(a,b);
}
