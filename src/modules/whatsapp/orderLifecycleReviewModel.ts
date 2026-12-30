export type LifecycleReviewRow={stage:'confirmation'|'packing'|'packed'|'dispatched'|'delivered';label:string;name:string;state:'matched'|'not_found'|'review_required'|'catalogue_incomplete';templateId?:string;language?:'en';componentDigest?:string};
export const lifecycleStages=[{stage:'confirmation',label:'Payment received'},{stage:'packing',label:'Ready to pack'},{stage:'packed',label:'Packed'},{stage:'dispatched',label:'Dispatched'},{stage:'delivered',label:'Delivered'}] as const;
export function reviewedLifecycleRows(value:unknown):LifecycleReviewRow[]{
 if(!Array.isArray(value)||value.length!==5)return [];
 const rows=value as LifecycleReviewRow[];
 if(!lifecycleStages.every(s=>rows.filter(r=>r?.stage===s.stage).length===1))return [];
 for(const r of rows)if(!['matched','not_found','review_required','catalogue_incomplete'].includes(r.state)||typeof r.name!=='string'||! /^[a-z0-9_]{1,128}$/.test(r.name)||r.state==='matched'&&(!r.templateId||! /^[1-9]\d{4,31}$/.test(r.templateId)||r.language!=='en'||!r.componentDigest||! /^[a-f0-9]{64}$/.test(r.componentDigest)))return [];
 return rows;
}
