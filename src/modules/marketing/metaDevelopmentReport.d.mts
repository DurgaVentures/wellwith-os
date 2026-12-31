export type ReportLevel='account'|'campaign'|'adset'|'ad';
export type ReportInput={start:string;end:string;level:string;accountRaw:string;detailRaw:string;complete:boolean};
export type DisplayMetrics={spend:string;impressions:string;clicks:string;ctr:string;cpc:string;cpm:string};
export type HierarchyRow=DisplayMetrics&{id:string;key:string;kind:'campaign'|'adset'|'ad';label:string;sort:{spend:string;impressions:string;clicks:string};children:HierarchyRow[]};
export type ReportResult={start:string;end:string;level:string;totals:DisplayMetrics;days:({date:string}&DisplayMetrics)[];groups:({label:string}&DisplayMetrics)[];hierarchy:HierarchyRow[];actions:{type:string;value:string}[]};
export function exactINR(n:string|bigint):string;
export function reconcilePreview(input:ReportInput,today?:string):ReportResult;
export function syntheticReport(level?:string):ReportInput;

export function visibleHierarchy(nodes:HierarchyRow[],query?:string,sort?:'name'|'spend'|'impressions'|'clicks'):HierarchyRow[];
