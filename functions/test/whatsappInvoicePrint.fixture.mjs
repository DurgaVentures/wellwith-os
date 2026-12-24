export const company={legalName:'Demo Foods',address:'Synthetic Road',gstin:'DEMO-GST',stateCode:'29',phone:'0000',invoiceFooter:'Sample footer'};
export function fixture(channel){
 const interstate=channel==='b2b'||channel==='online';
 const place=interstate?'27':'29';
 const gst={calculation:'inclusive',placeOfSupplyStateCode:place,taxType:interstate?'igst':'cgst_sgst',
   taxableValue:100.2,cgst:interstate?0:2.51,sgst:interstate?0:2.50,igst:interstate?5.01:0,totalTax:5.01,grossValue:105.21};
 const zero={...gst,taxType:'none',taxableValue:0,cgst:0,sgst:0,igst:0,totalTax:0,grossValue:0};
 return {channel,invoiceNo:channel.toUpperCase()+'/TEST/0007',invoiceIssueDate:'2026-04-02',
  saleDate:channel==='exhibition'?'2026-04-01':'2026-04-02',status:'completed',currency:'INR',
  customerStateCode:place,customerState:interstate?'Maharashtra':'Karnataka',
  customerName:'Sample customer',customerMobile:'9000000000',customerAddress:'Fixture street',
  customerGstin:channel==='b2b'?'DEMO-B2B':'',paymentMode:channel==='store'?'cash':'UPI',
  items:[{productName:'Test food',sku:'ITEM1',hsn:'1234',unit:'pack',quantity:1,unitPrice:105.21,
    gstRate:5,lineTotal:105.21,gstSnapshot:gst,costSnapshot:{unitCost:91}},
    {productName:'Free sample',sku:'ITEM2',unit:'pcs',quantity:1,unitPrice:0,gstRate:0,lineTotal:0,gstSnapshot:zero}],
  gstSnapshot:{...gst,version:1,sellerStateCode:'29'},total:105.21,internalNotes:'PRIVATE'};
}

