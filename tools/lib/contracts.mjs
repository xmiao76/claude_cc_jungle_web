// The contracts admission check #4 accepts, built from the WIT files in this
// repository: the current `wit/jungle.wit` and the 9-field metadata record the
// Arena still admits (`wit/legacy/jungle-9-field.wit`).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  CONTRACT_CURRENT, CONTRACT_LEGACY, referenceContract,
} from '../../public/conformance/lib/admission.mjs';

export const CURRENT_WIT = join('wit', 'jungle.wit');
export const LEGACY_WIT = join('wit', 'legacy', 'jungle-9-field.wit');

export async function referenceContracts(toolkit, root) {
  return [
    await referenceContract(toolkit, readFileSync(join(root, CURRENT_WIT), 'utf8'), CONTRACT_CURRENT),
    await referenceContract(toolkit, readFileSync(join(root, LEGACY_WIT), 'utf8'), CONTRACT_LEGACY),
  ];
}
