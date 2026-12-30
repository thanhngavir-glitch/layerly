/** Text to compare: without accents and capitals, so that typing them is not needed. */
export function plainText(text: string): string {
  const plain = text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
  // At the end of a word the Greek sigma has another form, which depends on what follows.
  return plain.replace(/ς/g, 'σ');
}

export function searchKey(text: string): string {
  return plainText(text).trim();
}

/**
 * Where `key`, which is plain text, first stands in a text as it was written. One letter can be
 * several characters there, or the other way round, so places in plain text are other places.
 */
export function findPlain(text: string, key: string): { start: number; end: number } | undefined {
  const found = key ? plainText(text).indexOf(key) : -1;
  if (found < 0) return undefined;
  /** For each character of the plain text: where the letter that it comes from begins. */
  const origins: number[] = [];
  let at = 0;
  for (const letter of text) {
    for (let count = plainText(letter).length; count > 0; count -= 1) origins.push(at);
    at += letter.length;
  }
  let next = found + key.length;
  // A letter belongs to the hit as a whole, with the marks that are written after it.
  while (next < origins.length && origins[next] === origins[next - 1]) next += 1;
  return { start: origins[found]!, end: origins[next] ?? text.length };
}
