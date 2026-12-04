/**
 * Up to two initials for an avatar: first letter of the first and last words
 * (code-point safe, so accents and emoji are not split). An e-mail uses its
 * local part. Empty input gives "?".
 */
export function initials(name: string | null | undefined): string {
  const source = (name ?? '').split('@')[0].trim();
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = Array.from(words[0])[0] ?? '';
  const last =
    words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? '') : '';
  return (first + last).toLocaleUpperCase();
}
