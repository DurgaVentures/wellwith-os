// Deliberately not exported from the Functions entry point. Does not call Meta,
// accept recipients or media IDs, or create an executable send payload.
type ReviewedTemplate = {
  accountId:string; templateId:string; name:string; language:string; body:string;
};
type Component = {type:string;format?:string;text?:string};
type CatalogEntry = {
  id:string; name:string; language:string; status:string; category:string;
  components:Component[]; parameter_format?:string;
};

export function simulateInvoiceTemplate(
  reviewed:ReviewedTemplate,
  catalog:{accountId:string;complete:boolean;templates:CatalogEntry[]},
  pdf:Uint8Array
) {
  const hold = (reason:string) => ({simulation:true,sendEnabled:false,eligible:false,reason} as const);
  // Local policy: a reviewed utility template with just the invoice number as {{1}}.
  if (!reviewed || !/^\d+$/.test(reviewed.accountId) || !/^\d+$/.test(reviewed.templateId) ||
      typeof reviewed.name!=='string' || !/^[a-z0-9_]{1,512}$/.test(reviewed.name) ||
      typeof reviewed.language!=='string' || !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(reviewed.language) ||
      typeof reviewed.body!=='string' || !/^[^{}]+\{\{1\}\}[^{}]+$/.test(reviewed.body))
    return hold('review-required');
  if (catalog?.accountId!==reviewed.accountId || catalog.complete!==true || !Array.isArray(catalog.templates))
    return hold('catalog-mismatch');
  const matches=catalog.templates.filter(t=>t?.name===reviewed.name && t.language===reviewed.language);
  const entry=matches[0];
  if (matches.length!==1 || entry.id!==reviewed.templateId || entry.status!=='APPROVED' ||
      entry.category!=='UTILITY' || (entry.parameter_format!==undefined && entry.parameter_format!=='POSITIONAL'))
    return hold('approval-mismatch');
  const parts=entry.components;
  if (!Array.isArray(parts) || parts.length!==2 ||
      !parts.some(p=>p?.type==='HEADER' && p.format==='DOCUMENT' && !p.text) ||
      !parts.some(p=>p?.type==='BODY' && p.text===reviewed.body))
    return hold('component-mismatch');
  // Envelope check only. A future sender must verify renderer provenance and document integrity.
  if (!(pdf instanceof Uint8Array) || pdf.byteLength<16 || pdf.byteLength>10*1024*1024 ||
      Buffer.from(pdf.subarray(0,5)).toString()!=='%PDF-' ||
      !Buffer.from(pdf.subarray(-16)).toString().trimEnd().endsWith('%%EOF'))
    return hold('pdf-required');
  return {simulation:true,sendEnabled:false,eligible:true,
    plan:{header:'DOCUMENT',mime:'application/pdf',bodySlot1:'saved invoiceNo',language:entry.language}} as const;
}
