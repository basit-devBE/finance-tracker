/**
 * The letter shown in an account's tile: the first character of its name, upper-cased.
 * Array.from splits by code point, so a name starting with an emoji isn't cut in half.
 */
export function initialOf(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '?';
}
