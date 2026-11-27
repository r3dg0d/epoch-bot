/** Role hierarchy ordering shared by the planner and the executor. Pure functions. */
/** Live hierarchy order: highest first; Discord breaks position ties by ID (older roles rank higher). */
export function liveRoleOrder<R extends { id: string; position: number }>(roles: R[]): R[] {
  return [...roles].sort(
    (a, b) =>
      b.position - a.position || (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0),
  );
}

/**
 * The complete, unique-position ordering of every role below EPOCH, with EPOCH's own roles rearranged
 * into the slots they already occupy and every other role (other bots' integration roles, roles staff
 * made by hand) left exactly where it is. Discord renumbers positions when it applies a partial or tied
 * list, so sending absolute positions for a subset is not reliable — it is what produced the earlier
 * "Missing Permissions" (50013) refusals. Returns null when nothing needs to move.
 */
export function rolePositionPlan(
  roles: Array<{ id: string; position: number }>,
  everyoneId: string,
  botHighest: number,
  desiredOrder: string[],
): Array<{ id: string; position: number }> | null {
  const below = liveRoleOrder(roles.filter((r) => r.id !== everyoneId && r.position < botHighest));
  const movable = new Set(below.map((r) => r.id));
  const want = desiredOrder.filter((id, i) => movable.has(id) && desiredOrder.indexOf(id) === i);
  if (!want.length) return null;
  const wanted = new Set(want);
  const queue = [...want];
  const next = below.map((r) => (wanted.has(r.id) ? queue.shift()! : r.id));
  const unique = new Set(below.map((r) => r.position)).size === below.length;
  if (unique && next.every((id, i) => id === below[i]!.id)) return null;
  let pos = below.length;
  return next.map((id) => ({ id, position: pos-- }));
}
