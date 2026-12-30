import { readdir, readFile } from 'node:fs/promises';
import { resolve, relative, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Deliberately a lexical candidate inventory, not proof of semantic reachability
// or production cutover. It never logs source lines, values or credentials.
const sourceExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.svelte', '.mjs']);
const directPattern = /\b(?:addDoc|setDoc|updateDoc|deleteDoc|runTransaction|writeBatch)\s*\(/g;
const txnPattern = /\b(?:batch|tx|transaction)\s*\.\s*(?:set|update|delete|create)\s*\(/g;
// Exact collection names only; shared stock/finance collections still need manual caller review.
const watchedCollections = [
  "marketingCampaigns",
  "expenseCategories",
  "attendanceSettings",
  "suppliers",
  "supplierPayments",
  "customerReceipts",
  "purchaseInvoices",
  "purchaseOrders",
  "purchaseOrderReceipts",
  "purchaseOrderDeliveryProgress",
  "customerCreditNotes",
  "salesReturnProgress",
  "salesReturns",
  "rtoStockReceipts",
  "rtoStockReceiptProgress",
  "inventoryBatches",
  "posStockBatches",
  "inventoryMovements",
  "sales",
  "users",
  "auditLogs"
];
function linesOfMatches(source, pattern) {
  return [...source.matchAll(new RegExp(pattern.source, pattern.flags))].map((m) => ({
    line: source.slice(0, m.index).split('\n').length,
    kind: m[0].replace(/\s+/g, '').replace(/\($/, ''),
  }));
}
export function scanClientSource(source) {
  const matches = [...linesOfMatches(source, directPattern), ...linesOfMatches(source, txnPattern)]
    .sort((a,b) => a.line-b.line || a.kind.localeCompare(b.kind));
  const collections = {};
  for (const name of watchedCollections) {
    const pattern = new RegExp('\\b'+name+'\\b', 'g');
    collections[name] = [...new Set(linesOfMatches(source, pattern).map(v=>v.line))];
  }
  return { matches, collections };
}
async function listSourceFiles(root) {
  const paths = [];
  for (const entry of await readdir(root, {withFileTypes:true})) {
    const path = join(root, entry.name);
    if (entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name==='node_modules') continue;
    if (entry.isDirectory()) paths.push(...await listSourceFiles(path));
    else if (entry.isFile() && sourceExtensions.has(extname(entry.name))) paths.push(path);
  }
  return paths.sort();
}
export async function auditClientTree(root) {
  const paths = await listSourceFiles(root);
  const candidates=[], collections=Object.fromEntries(watchedCollections.map(n=>[n,[]]));
  for (const path of paths) {
    const file='src/'+relative(root,path).replaceAll('\\','/');
    const result=scanClientSource(await readFile(path,'utf8'));
    if(result.matches.length)candidates.push({file, count:result.matches.length, locations:result.matches});
    for(const name of watchedCollections) if(result.collections[name].length)collections[name].push({file,lines:result.collections[name]});
  }
  return {sourceFiles:paths.length,candidateFiles:candidates.length,candidates,collectionReferences:collections};
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const result=await auditClientTree(resolve('src'));
  console.log('Firestore client mutation candidate inventory (lexical; review required)');
  console.log('Sources scanned:',result.sourceFiles,'Files with candidate calls:',result.candidateFiles);
  for(const entry of result.candidates)console.log(entry.file, entry.count, entry.locations.map(v=>v.line+':'+v.kind).join(', '));
  for(const [name,entries] of Object.entries(result.collectionReferences)){
    console.log('Collection reference:',name);
    for(const e of entries)console.log(e.file, e.lines.join(', '));
  }
  console.log('No source text was logged. Aliases, dynamic references, comments and non-Firestore lookalikes need manual review.');
}
