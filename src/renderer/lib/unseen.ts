/**
 * How many entries of `list` came after the last one the reader had. The list drops its oldest entries
 * at a limit, so its length says nothing; when the last known entry is gone too, everything is new.
 */
export function addedAfter<T extends { id: string }>(list: readonly T[], lastId: string | null): number {
  if (lastId === null) return list.length;
  const index = list.findLastIndex((entry) => entry.id === lastId);
  return index < 0 ? list.length : list.length - 1 - index;
}
