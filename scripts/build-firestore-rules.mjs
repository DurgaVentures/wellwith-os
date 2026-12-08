import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// firestore.rules.src is the readable source of truth.
// firestore.rules is the compact artifact consumed by Firebase and the Emulator.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = resolve(root, 'firestore.rules.src');
const outputPath = resolve(root, 'firestore.rules');
const source = readFileSync(sourcePath, 'utf8');

function minifyRules(input) {
  let output = '';
  let index = 0;
  let previousType = '';

  const emit = (token, type) => {
    // Preserve a separator only where adjacent word tokens would merge.
    if (previousType === 'word' && type === 'word') output += ' ';
    output += token;
    previousType = type;
  };

  while (index < input.length) {
    const current = input[index];
    const next = input[index + 1];

    if (/\\s/.test(current)) {
      index += 1;
      continue;
    }

    // Strip line comments, but never inspect comment markers inside strings.
    if (current === '/' && next === '/') {
      index += 2;
      while (index < input.length && input[index] !== '\\n') index += 1;
      continue;
    }

    if (current === '/' && next === '*') {
      index += 2;
      while (index < input.length && !(input[index] === '*' && input[index + 1] === '/')) {
        index += 1;
      }
      index += 2;
      continue;
    }

    // Keep quoted values byte-for-byte, including regexes and escaped quotes.
    if (current === "'" || current === '"') {
      const quote = current;
      const start = index;
      index += 1;
      let escaped = false;
      while (index < input.length) {
        const char = input[index];
        index += 1;
        if (escaped) {
          escaped = false;
          continue;
        }
        if (char === '\\\\') {
          escaped = true;
          continue;
        }
        if (char === quote) break;
      }
      emit(input.slice(start, index), 'word');
      continue;
    }

    if (/[A-Za-z0-9_]/.test(current)) {
      const start = index;
      index += 1;
      while (index < input.length && /[A-Za-z0-9_]/.test(input[index])) index += 1;
      emit(input.slice(start, index), 'word');
      continue;
    }

    const operator = ['&&', '||', '==', '!=', '<=', '>='].find(value => input.startsWith(value, index));
    if (operator) {
      emit(operator, 'punctuation');
      index += operator.length;
      continue;
    }

    emit(current, 'punctuation');
    index += 1;
  }

  return output + '\\n';
}

const generated = minifyRules(source);
if (process.argv.includes('--check')) {
  const current = readFileSync(outputPath, 'utf8');
  if (current !== generated) {
    console.error('firestore.rules is stale. Run npm run rules:build and commit the generated artifact.');
    process.exit(1);
  }
  console.log('Firestore rules artifact matches firestore.rules.src.');
} else {
  writeFileSync(outputPath, generated);
  console.log('Generated firestore.rules from firestore.rules.src.');
}
