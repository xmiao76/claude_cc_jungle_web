#!/usr/bin/env node
// Run the Jungle Arena admission checklist against any entrant file.
//
//   node tools/admission.mjs release/claude-opus-5-5-claudecode-4.0.0.wasm
//   npm run admission -- path/to/other-entrant.wasm
//
// Prints each of the seven checks the Arena's Upload page applies, in order,
// stopping at the first failure as the Arena does, then the component's WIT
// world and its info(). Exit status 0 only if every check passes.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { referenceContracts } from './lib/contracts.mjs';
import { nodeToolkit } from './lib/node-toolkit.mjs';
import { admit } from '../public/conformance/lib/admission.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2];
if (!file) {
  console.error('usage: node tools/admission.mjs <entrant.wasm>');
  process.exit(2);
}

const toolkit = await nodeToolkit();
const references = await referenceContracts(toolkit, ROOT);
const report = await admit(readFileSync(file), toolkit, { references, log: (l) => console.log(l) });

if (report.wit) console.log(`\nWIT world (${report.contract ?? 'no matching'} contract):\n${report.wit}`);
if (report.metadata) {
  console.log('\ninfo():');
  for (const [k, v] of Object.entries(report.metadata)) console.log(`  ${k.padEnd(14)} ${v || '(empty)'}`);
}
if (report.ok) {
  console.log(`\nADMITTED  sha256 ${report.sha256}`);
} else {
  console.log(`\nREJECTED at #${report.failed.n} ${report.failed.name}: ${report.failed.reason}`);
  process.exit(1);
}
