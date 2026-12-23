// Test-only preflight over projected, paginated synthetic data. Never run on
// the checkout hot path. Does not initialize a client or write any documents.
export async function auditSeries(sales, series, sequenceId, channel, lastNumber) {
  const problems = new Set();
  const numbers = new Map();
  let highest = 0;
  function record(number, id) {
    if (!Number.isSafeInteger(number) || number < 1 || number > 999999) {
      problems.add('invalid number');
      return;
    }
    if (numbers.has(number) && numbers.get(number) !== id) problems.add('duplicate number');
    numbers.set(number, id);
    highest = Math.max(highest, number);
  }
  async function* pages(query) {
    let page;
    do {
      page = await query.limit(200).get();
      yield* page.docs;
      if (page.size === 200) query = query.startAfter(page.docs.at(-1));
    } while (page.size === 200);
  }
  for await (const bill of pages(
    sales
      .where('invoiceNo', '>=', series)
      .where('invoiceNo', '<=', series + '\uf8ff')
      .orderBy('invoiceNo')
      .select('invoiceNo'),
  )) {
    const suffix = bill.get('invoiceNo').slice(series.length);
    if (!/^\d{6}$/.test(suffix)) problems.add('invalid format');
    else record(Number(suffix), bill.id);
  }
  for await (const bill of pages(
    sales
      .where('invoiceSequenceId', '==', sequenceId)
      .select('invoiceNo', 'invoiceSequenceNumber', 'channel'),
  )) {
    const label = bill.get('invoiceNo'),
      number = bill.get('invoiceSequenceNumber');
    if (
      bill.get('channel') !== channel ||
      typeof label !== 'string' ||
      !label ||
      (label.startsWith(series) && label !== series + String(number).padStart(6, '0'))
    )
      problems.add('invalid metadata');
    record(number, bill.id);
  }
  if (lastNumber < highest) problems.add('lagging counter');
  return { highest, problems: [...problems] };
}
