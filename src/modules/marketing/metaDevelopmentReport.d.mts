export type ReportLevel='account'|'campaign'|'adset'|'ad';
export type ReportInput={start:string;end:string;level:string;accountRaw:string;detailRaw:string;complete:boolean};
export type DisplayMetrics={spend:string;impressions:string;clicks:string;ctr:string;cpc:string};
export type ReportResult={start:string;end:string;level:string;totals:DisplayMetrics;days:({date:string}&DisplayMetrics)[];groups:({label:string}&DisplayMetrics)[];actions:{type:string;value:string}[]};
export function exactINR(n:string|bigint):string;
export function reconcilePreview(input:ReportInput,today?:string):ReportResult;
export function syntheticReport(level?:string):ReportInput;
