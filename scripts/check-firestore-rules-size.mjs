import { readFileSync } from 'node:fs';

// These are source/artifact maintenance budgets, not Firebase's compiled
// executable-size limit. The production release remains the definitive
// compiled-size gate and must succeed before GitHub Pages is deployed.
const budgets = {
  source: 190_000,
  artifact: 138_000,
};

const files = {
  source: 'firestore.rules.src',
  artifact: 'firestore.rules',
};

const sizes = Object.fromEntries(
  Object.entries(files).map(([kind, path]) => [
    kind,
    readFileSync(path).byteLength,
  ]),
);

console.log(
  `Firestore rules size budget — source: ${sizes.source.toLocaleString()} / ${budgets.source.toLocaleString()} bytes; artifact: ${sizes.artifact.toLocaleString()} / ${budgets.artifact.toLocaleString()} bytes.`,
);

const exceeded = Object.entries(budgets).filter(
  ([kind, limit]) => sizes[kind] > limit,
);

if (exceeded.length > 0) {
  for (const [kind, limit] of exceeded) {
    console.error(
      `Firestore rules ${kind} is ${sizes[kind] - limit} bytes over its maintenance budget.`,
    );
  }
  process.exit(1);
}
