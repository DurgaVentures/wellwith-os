export const INDIA_POST_LABEL_CONFIG:Readonly<{customerId:string;sender:string;address:readonly string[];mobile:string}>;
export function normalizeArticle(value:unknown):{value:string;error:string;warning:string};
export function isIndiaPostCourier(value:unknown):boolean;
export function findDuplicateArticle(records:Record<string,{id:string;saleId:string;trackingNumber:string}>,saleId:string,value:unknown):boolean;
export function labelReady(draft:unknown,saved:unknown,confirmed:string):boolean;
export function code128Modules(value:unknown):boolean[];
type LabelModel={width:number;height:number;article:string;ops:Array<unknown>;placement:string};
export function createLabelModel(draft:{recipientName:string;recipientMobile:string;addressLine:string;city:string;state:string;pincode:string;postOffice:string;trackingNumber:string;codAmount:number},sale:{invoiceNo:string;paymentMode:string;total:number},placement?:'left'|'right'|'a5',layout?:'full'|'boxed'):LabelModel;
export function combineA4Labels(left:LabelModel,right:LabelModel):LabelModel;
export function buildLabelPdf(model:LabelModel):Uint8Array;
export function labelSvg(model:LabelModel):string;
export function labelPrintDocument(model:LabelModel):string;

export function buildBulkLabelModels(orders:Array<{saved:Parameters<typeof createLabelModel>[0]&{saleId:string;invoiceNo:string};sale:Parameters<typeof createLabelModel>[1]&{id:string;channel:string;status:string};confirmed:string}>,oddSide?:'left'|'right',layout?:'full'|'boxed'):LabelModel[];
export function buildBulkLabelPdf(models:LabelModel[]):Uint8Array;
export function bulkLabelPrintDocument(models:LabelModel[]):string;
