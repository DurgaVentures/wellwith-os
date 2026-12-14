import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const directory = '.github/workflows';
const files = readdirSync(directory)
  .filter(name => name.endsWith('.yml') || name.endsWith('.yaml'))
  .sort();

for (const file of files) {
  parse(readFileSync(join(directory, file), 'utf8'), { uniqueKeys: true });
  console.log(`Valid YAML: ${join(directory, file)}`);
}

console.log(`Validated ${files.length} GitHub Actions workflow files.`);
