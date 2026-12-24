// Convert one saved sale and its frozen seller snapshot. Do not accept pre-rendered HTML.
import {readFileSync} from 'node:fs';
import {invoicePrintModel} from '../../functions/lib/whatsapp/invoicePrintModel.js';

const {sale, seller} = JSON.parse(readFileSync(0,'utf8'));
const model = invoicePrintModel(sale,seller);
const currency = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:2});
const money = value => currency.format(value);
const columns = ['#','Product / Description','HSN','Qty','Rate','GST','Taxable value','Total'];
const cells = model.rows.map(row=>[
  String(row.number), row.productName, row.hsn, (row.quantity+' '+row.unit).trim(),
  money(row.unitPrice), row.rate+'%', money(row.taxable), money(row.gross)
]);
const totals = [['Taxable value',money(model.taxableTotal)],
  ...model.taxes.map(t=>[t.label,money(t.amount)]),['Invoice total',money(model.grandTotal)]];
process.stdout.write(JSON.stringify({model,columns,cells,totals}));
