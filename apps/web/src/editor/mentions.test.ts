import { describe, expect, it } from 'vitest';
import { mentionAt, mentionedIn, splitMentions, suggestPeople } from './mentions.js';

const ann = { id: 'a', name: 'Ann' };
const annLee = { id: 'b', name: 'Ann Lee' };
const nguyen = { id: 'c', name: 'Nguyễn Đức' };
const people = [ann, annLee, nguyen];

describe('naming people in comments', () => {
  it('finds the name that is being typed', () => {
    expect(mentionAt('Hi @', 4)).toEqual({ start: 3, query: '' });
    expect(mentionAt('Hi @Ann L and', 9)).toEqual({ start: 3, query: 'Ann L' });
    expect(mentionAt('me@example', 10)).toBeUndefined();
    expect(mentionAt('Hi @ there', 10)).toBeUndefined();
    expect(mentionAt('@Ann\nnext', 9)).toBeUndefined();
    expect(mentionAt('No name', 7)).toBeUndefined();
  });

  it('suggests people by any part of the name, also without marks', () => {
    expect(suggestPeople(people, '')).toEqual(people);
    expect(suggestPeople(people, 'an')).toEqual([ann, annLee]);
    expect(suggestPeople(people, 'lee')).toEqual([annLee]);
    expect(suggestPeople(people, 'duc')).toEqual([nguyen]);
    expect(suggestPeople(people, 'nguyen d')).toEqual([nguyen]);
    expect(suggestPeople(people, 'uyen')).toEqual([]);
  });

  it('cuts a comment into text and names, and prefers the longest name', () => {
    expect(splitMentions('@Ann Lee and @Nguyễn Đức, <b>', people)).toEqual([
      { text: '@Ann Lee', person: annLee },
      { text: ' and ' },
      { text: '@Nguyễn Đức', person: nguyen },
      { text: ', <b>' },
    ]);
    expect(splitMentions('a@b @Bob', people)).toEqual([{ text: 'a@b @Bob' }]);
    expect(mentionedIn('@Ann @Ann @Ann Lee', people)).toEqual(['a', 'b']);
  });
});
