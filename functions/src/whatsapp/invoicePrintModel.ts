// Plain text and numbers for an escaped PDF renderer. No lookup, clock, HTML,
// number allocation, pricing, tax recalculation, storage or outbound transport.
type RecordData = Record<string, unknown>;
const invalid = () => new Error('Incomplete or inconsistent invoice snapshot. Hold for review.');
function record(v:unknown): RecordData {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalid();
  return v as RecordData;
}
function text(v:unknown, fallback?:string):string {
  if (fallback !== undefined && (v == null || v === '')) return fallback;
  if (typeof v !== 'string' || !v.trim()) throw invalid();
  return v;
}
function numeric(v:unknown):number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw invalid();
  return v;
}
function paise(value:unknown) {
  const scaled = numeric(value)*100;
  const rounded = Math.round(scaled);
  if (!Number.isSafeInteger(rounded) || Math.abs(scaled-rounded)>0.00001) throw invalid();
  return rounded;
}
function day(value:unknown) {
  const date = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10)!==date) throw invalid();
  return date;
}
const keys = ['taxableValue','cgst','sgst','igst','totalTax','grossValue'] as const;
function amounts(snapshot:RecordData) {
  return {
    taxableValue:paise(snapshot.taxableValue),cgst:paise(snapshot.cgst),
    sgst:paise(snapshot.sgst),igst:paise(snapshot.igst),
    totalTax:paise(snapshot.totalTax),grossValue:paise(snapshot.grossValue)
  };
}

/** The caller must supply the seller snapshot frozen for this issue, never live settings. */
export function invoicePrintModel(input:unknown, issuedSeller:unknown) {
  const sale = record(input), company = record(issuedSeller), summary = record(sale.gstSnapshot);
  const channel = text(sale.channel);
  const state = text(sale.customerStateCode);
  if (!['store','online','b2b','exhibition'].includes(channel) || sale.status!=='completed' ||
      sale.currency!=='INR' || !Array.isArray(sale.items) || !sale.items.length ||
      !/^\d\d$/.test(state) || summary.version!==1 || summary.calculation!=='inclusive' ||
      summary.placeOfSupplyStateCode!==state || summary.sellerStateCode!==text(company.stateCode)) throw invalid();
  const totals=amounts(summary);
  const sums={taxableValue:0,cgst:0,sgst:0,igst:0,totalTax:0,grossValue:0};
  const rows=sale.items.map((value:unknown,index:number)=>{
    const line=record(value), gst=record(line.gstSnapshot), a=amounts(gst);
    const quantity=numeric(line.quantity), rate=numeric(line.gstRate);
    if (!quantity || gst.calculation!=='inclusive' || gst.placeOfSupplyStateCode!==state ||
        gst.taxType!==(rate===0?'none':state===company.stateCode?'cgst_sgst':'igst') ||
        a.taxableValue+a.totalTax!==a.grossValue || a.cgst+a.sgst+a.igst!==a.totalTax ||
        (rate===0 && a.totalTax!==0) || (state===company.stateCode ? a.igst!==0 : a.cgst+a.sgst!==0) ||
        a.grossValue!==paise(line.lineTotal)) throw invalid();
    for (const k of keys) sums[k]+=a[k];
    return {number:index+1,productName:text(line.productName),sku:text(line.sku,''),
      hsn:text(line.hsn,'—'),quantity,unit:text(line.unit,''),unitPrice:numeric(line.unitPrice),
      rate,taxable:a.taxableValue/100,gross:a.grossValue/100,taxType:gst.taxType};
  });
  if (keys.some(k=>sums[k]!==totals[k]) || totals.grossValue!==paise(sale.total) ||
      !totals.grossValue || summary.taxType!==(totals.igst?'igst':totals.totalTax?'cgst_sgst':'none')) throw invalid();
  const invoiceDate=day(sale.invoiceIssueDate || sale.saleDate);
  const saleDate=sale.saleDate ? day(sale.saleDate) : invoiceDate;
  // Mirror the A4 tax labels, even for an all-zero tax invoice.
  const taxes=rows.some(row=>row.taxType==='igst')
    ? [{label:'IGST',amount:totals.igst/100}]
    : [{label:'CGST',amount:totals.cgst/100},{label:'SGST',amount:totals.sgst/100}];
  return {
    title:'TAX INVOICE',invoiceNo:text(sale.invoiceNo),invoiceDate,
    actualSaleDate:saleDate===invoiceDate?'':saleDate,
    seller:{legalName:text(company.legalName),gstin:text(company.gstin),address:text(company.address),phone:text(company.phone,'')},
    buyer:{name:text(sale.customerName,'Walk-in customer'),address:text(sale.customerAddress,'—'),
      mobile:text(sale.customerMobile,''),gstin:text(sale.customerGstin,''),
      place:text(sale.customerState,state==='29'?'Karnataka':'')+' ('+state+')'},
    rows,taxes,taxableTotal:totals.taxableValue/100,grandTotal:totals.grossValue/100,
    paymentMode:text(sale.paymentMode,'—'),channel:channel.toUpperCase(),
    footer:text(company.invoiceFooter,'Thank you for your business!'),
    signature:'Authorised Signatory',
    disclaimer:'System-generated invoice layout. Verify GST classification, HSN, tax rates, place of supply, invoice series and statutory particulars with your tax professional before issuing as a compliant tax invoice.'
  };
}

