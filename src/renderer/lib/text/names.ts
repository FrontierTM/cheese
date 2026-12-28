/** Suggest `base`, `base 2`, `base 3`, … avoiding existing names case-insensitively. */
export function suggestNumberedName(base: string, existingNames: readonly string[]): string {
  const taken = new Set(existingNames.map((name) => name.toLowerCase()));
  for (let index = 1; index <= 999; index += 1) {
    const candidate = index === 1 ? base : `${base} ${index}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return base;
}
