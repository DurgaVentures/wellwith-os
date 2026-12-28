// Shared pure destination validation. No DNS lookup, external fetch, or
// analytics: arbitrary public-looking DNS may resolve privately. Only verified
// direct public hosts auto-open; all other accepted hosts require a visible
// browser confirmation. Never show query or fragment data in the interstitial.
export const QR_STORE_ORIGIN='https://store.wellwithkarnataka.in';
export const QR_INSTALL_LINK=QR_STORE_ORIGIN+'/?install=1';
export const QR_MAP_LINK='https://www.google.com/maps/search/?api=1&query=Wellwith+Seabuckthorn+Natural+Wellness+Store+Mangalore&query_place_id=ChIJjaOykjxbozsRdy5d2o5HYIY';
export const QR_ID=/^[a-f0-9]{36}$/;
export const dynamicQrLink=(id:string)=>QR_STORE_ORIGIN+'/?qr='+id;
const forbiddenSuffix=new Set(['localhost','local','localdomain','internal','intranet','lan','home','corp','test','example','invalid','onion','arpa']);
const wildcardDns=['nip.io','sslip.io','xip.io','lvh.me','localtest.me','vcap.me','localhost.direct','127.0.0.1.nip.io'];
const secretKeys=/^(?:.*(?:access|refresh|id)[_-]?token|token|auth(?:orization)?|api[_-]?key|key|password|passcode|secret|signature|sig|session(?:id)?|otp|pin|credential[s]?|code_verifier)$/i;
const blockedCompanyHost=(h:string)=>h.endsWith('.wellwithkarnataka.in')&&!['store.wellwithkarnataka.in','www.wellwithkarnataka.in'].includes(h);
export type QrDestination={url:string;hostname:string;direct:boolean};
export function validateQrDestination(raw:unknown):QrDestination|null{
 if(typeof raw!=='string'||raw.length<9||raw.length>2048||raw.trim()!==raw||/[\s\\\u0000-\u001f\u007f-\u009f]/u.test(raw)||/%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i.test(raw)||!/^https:\/\//i.test(raw))return null;
 try{
  const u=new URL(raw),h=u.hostname.toLowerCase();
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>2048||!h||h.endsWith('.')||!h.includes('.')||h.length>253)return null;
  // URL canonicalizes nontraditional numeric IP addresses (hex, octal, etc.).
  // The following FQDN checks reject IPv4, IPv6, numeric suffixes and local names.
  const labels=h.split('.'),tld=labels.at(-1)!;
  if(!labels.every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))||!(/^[a-z]{2,63}$/.test(tld)||/^xn--[a-z0-9-]{2,59}$/.test(tld))||labels.some(x=>forbiddenSuffix.has(x))||wildcardDns.some(x=>h===x||h.endsWith('.'+x))||blockedCompanyHost(h)||h==='durgaventures.github.io')return null;
  // Destination URLs are public. Never accept obvious authentication secrets.
  if([...u.searchParams.keys()].some(k=>secretKeys.test(k)||k.toLowerCase()==='qr')||/[=?&]/.test(u.hash))return null;
  const directStore=h==='store.wellwithkarnataka.in';
  const redirectParam=[...u.searchParams.keys()].some(k=>/^(?:url|redirect(?:_uri|_url)?|next|return(?:_to|_url)?)$/i.test(k));
  const directMaps=!redirectParam&&((['www.google.com','maps.google.com'].includes(h)&&(/^\/maps\/?$/.test(u.pathname)||/^\/maps\/(?:search|place|dir|@)(?:\/|$|[0-9-])/.test(u.pathname)))||(h==='maps.app.goo.gl'&&/^\/[A-Za-z0-9_-]{1,100}\/?$/.test(u.pathname)));
  return {url:u.href,hostname:h,direct:directStore||directMaps};
 }catch{return null;}
}
