/**
 * Shared cave interaction priority. Desktop `E` and the compact mobile action
 * button both use this order, so one key can open a chest, take a passage,
 * gather a node, collect a relic or strike the nearest monster without the
 * client inventing a second ruleset. The priority itself lives in the shared
 * gameplay contract.
 */
import { caveActionPriority, type CaveAction, type CaveActionContext } from './gameplay-contracts.js';

export type { CaveAction, CaveActionContext };

export function caveActionFor(context: CaveActionContext): CaveAction {
  return caveActionPriority(context);
}
