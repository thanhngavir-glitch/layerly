import type { PersonRef } from '../app/comments-api.js';

const MAX_SUGGESTIONS = 6;
const LONGEST_QUERY = 40;

/** People often type names without the marks: "nguyen" finds "Nguyễn". */
function simplify(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
}

/** The name that is being typed after an @ in front of the caret, and where it starts. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | undefined {
  const start = text.lastIndexOf('@', caret - 1);
  if (start < 0 || caret - start > LONGEST_QUERY) return undefined;
  const query = text.slice(start + 1, caret);
  const isWordStart = start === 0 || /[\s(]/.test(text[start - 1]!);
  return isWordStart && !/\n|^\s/.test(query) ? { start, query } : undefined;
}

export function suggestPeople(people: readonly PersonRef[], query: string): PersonRef[] {
  const wanted = simplify(query);
  return people
    .filter(({ name }) => simplify(` ${name}`).includes(` ${wanted}`))
    .slice(0, MAX_SUGGESTIONS);
}

type Part = { text: string; person?: PersonRef };

/** Cuts a comment into plain text and the names in it. */
export function splitMentions(body: string, people: readonly PersonRef[]): Part[] {
  // The longest name first, so "@Ann Lee" is not read as "@Ann".
  const names = [...people].sort((a, b) => b.name.length - a.name.length);
  const parts: Part[] = [];
  let start = 0;
  for (let index = body.indexOf('@'); index >= 0; index = body.indexOf('@', index + 1)) {
    const person = names.find(({ name }) => body.startsWith(name, index + 1));
    if (!person) continue;
    if (index > start) parts.push({ text: body.slice(start, index) });
    start = index + 1 + person.name.length;
    parts.push({ text: body.slice(index, start), person });
    index = start - 1;
  }
  if (start < body.length) parts.push({ text: body.slice(start) });
  return parts;
}

export function mentionedIn(body: string, people: readonly PersonRef[]): string[] {
  const ids = splitMentions(body, people).flatMap(({ person }) => (person ? [person.id] : []));
  return [...new Set(ids)];
}
