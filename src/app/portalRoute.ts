export type PortalView='staff'|'store'|'policy'|'install'|'qr';
export type PolicyName='privacy'|'shipping'|'returns'|'terms';
export type PortalRoute={view:PortalView;policy:PolicyName;qrId:string;title:string;description:string};

// Preserve the established public-route precedence across dedicated hosting and
// legacy GitHub Pages links. Resolve once before mounting either portal.
export function resolvePortalRoute(pathname:string,search:string,storeBuild:boolean):PortalRoute{
 const path=pathname.replace(/\/$/,'');
 const params=new URLSearchParams(search);
 const requestedPolicy=params.get('policy')??'';
 const directPrivacy=path==='/privacy-policy'||path==='/privacy-policy.html';
 const policy=directPrivacy||['privacy','shipping','returns','terms'].includes(requestedPolicy);
 const install=path==='/install'||params.get('install')==='1';
 const store=storeBuild||params.get('store')==='1';
 const qr=params.has('qr');
 const view:PortalView=policy?'policy':install&&store?'install':store&&qr?'qr':store?'store':'staff';
 return {
  view,policy:(directPrivacy?'privacy':requestedPolicy||'privacy') as PolicyName,qrId:params.get('qr')??'',
  title:policy?'WELLWITH · Policies':install?'WELLWITH · Install':store?'WELLWITH · Customer Store':'WELLWITH OS · New Build',
  description:policy?'WELLWITH customer policies and terms':install?'Install the WELLWITH customer app':store?'WELLWITH customer reorder store':'WELLWITH OS business workspace'
 };
}
