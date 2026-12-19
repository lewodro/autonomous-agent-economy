/**
 * Which hotbar item the first-person view model may hold.
 *
 * The hotbar assignment is independent of the equipped loadout: unequipping a
 * weapon at the bazaar leaves the slot assigned. A weapon is therefore held
 * only while it is actually equipped, armor is never held, and consumables or
 * produce follow the selection.
 */
export interface HeldAccount {
  hotbar?: Array<string | null>;
  equipment?: { equipped?: Record<string, string | null> };
}
export interface HeldCatalogItem { id: string; slot?: string }

export function heldItemFor(account: HeldAccount | null | undefined, catalog: HeldCatalogItem[], selection: number): string | null {
  const index = Math.max(0, Math.min(2, Number.isInteger(selection) ? selection : 0));
  const id = account?.hotbar?.[index] ?? null;
  if (!id) return null;
  const item = catalog.find(value => value.id === id);
  if (item?.slot === 'weapon') return account?.equipment?.equipped?.weapon === id ? id : null;
  if (item?.slot === 'armor') return null;
  return id;
}
