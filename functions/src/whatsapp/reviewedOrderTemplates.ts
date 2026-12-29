/** Reviewed order-update text templates. Sample values are synthetic, never customer data. */
export const REVIEWED_ORDER_TEMPLATES = [
  {name:'wellwith_order_received_v1',label:'Payment received',body:'Thank you for your WELLWITH order {{1}}. We have received your payment of ₹{{2}} for {{3}}. We are checking stock and will notify you when it is ready to pack.',examples:['WW-SAMPLE-001','750.00','Sea Buckthorn Pulp 300 ml × 1']},
  {name:'wellwith_order_ready_to_pack_v1',label:'Ready to pack',body:'Your WELLWITH order {{1}} is ready for packing.',examples:['WW-SAMPLE-001']},
  {name:'wellwith_order_packed_v1',label:'Packed',body:'Your WELLWITH order {{1}} has been packed and is awaiting dispatch.',examples:['WW-SAMPLE-001']},
  {name:'wellwith_order_dispatched_v1',label:'Dispatched',body:'Your WELLWITH order {{1}} has been dispatched. Courier: {{2}}. Tracking number: {{3}}.',examples:['WW-SAMPLE-001','India Post','AB123456789IN']},
  {name:'wellwith_order_delivered_v1',label:'Delivered',body:'Your WELLWITH order {{1}} has been marked delivered. Thank you for ordering with WELLWITH.',examples:['WW-SAMPLE-001']},
] as const;
export type ReviewedOrderTemplate = typeof REVIEWED_ORDER_TEMPLATES[number];
export function getReviewedOrderTemplate(name: string): ReviewedOrderTemplate | undefined {
  return REVIEWED_ORDER_TEMPLATES.find(spec => spec.name === name);
}
/** For the five reserved names only: exact wording, category and explicit review; no arbitrary samples or media. */
export function buildTemplatePayload(input: {name:string;category:string;language:string;body:string;reviewedOrderTemplate?:unknown}) {
  const spec = getReviewedOrderTemplate(input.name);
  const base = {name: input.name,category:input.category,language:input.language};
  if (!spec) {
    if (input.reviewedOrderTemplate === true) throw new Error('Choose one of the five reviewed order templates.');
    return { ...base,components:[{type:'BODY',text:input.body}] };
  }
  if (input.reviewedOrderTemplate !== true || input.category !== 'UTILITY' || input.language !== 'en' || input.body !== spec.body) {
    throw new Error('Select and review the exact order template preset before submitting.');
  }
  return {...base,parameter_format:'POSITIONAL',components:[{type:'BODY',text: spec.body,example:{body_text:[[...spec.examples]]}}]};
}
/** A duplicate or incomplete check prevents POST, including pending/rejected templates. */
export function assertReviewedTemplateNameAvailable(result:unknown,name:string) {
  const data = result as {data?: unknown; paging?: {next?: unknown}};
  if (!Array.isArray(data?.data) || data?.paging?.next) throw new Error('Could not fully verify the template name. Refresh before retrying.');
  if (data.data.some(row => typeof row !== 'object' || row === null || !('name' in row) || typeof row.name !== 'string')) {
    throw new Error('Could not fully verify the template name. Refresh before retrying.');
  }
  if (data.data.some(row => row.name === name)) throw new Error('This template name already exists in Meta. Refresh the template list before doing anything else.');
}
