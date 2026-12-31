import {
  makeApng,
  makeGif,
  makePng,
  makeSpine,
  makeWebp,
  type MadeSpine,
} from '@design-studio/effects/samples';
import { packEffects, PLACEMENT_FILE, type Effect } from '@design-studio/effects';
import { describe, expect, it } from 'vitest';
import { checkDraft, planDrop, type DroppedFile, type EffectDraft } from './plan-drop.js';

const frame = { width: 6, height: 4, color: [9, 9, 9, 255] as const };
const moving = { width: 6, height: 4, frames: [frame, frame] };
const png = makePng(6, 4, () => frame.color);
const drop = (name: string, content: Uint8Array | string, folder = ''): DroppedFile => ({
  file: new File([content as Uint8Array<ArrayBuffer>], name),
  folder,
});
const spine = (folder = '', rename = (name: string) => name, made?: MadeSpine) => {
  const { skeleton, atlas, pages } = makeSpine(made);
  return [skeleton, atlas, ...pages].map(({ name, content }) =>
    drop(rename(name), content, folder),
  );
};
const say = ({ kind, name, files, problem }: EffectDraft) =>
  [`${kind} ${name}: ${files.map((file) => file.name).join(' ')}`, problem].filter(Boolean);

describe('what is dropped', () => {
  it('is recognised by its content', async () => {
    const drafts = await planDrop([
      drop('glow.webp', makeWebp(moving)),
      drop('spark.gif', makeGif(moving)),
      drop('fire.png', makeApng(moving)),
    ]);
    expect(drafts.map(say)).toEqual([
      ['picture glow: glow.webp'],
      ['picture spark: spark.gif'],
      ['picture fire: fire.png'],
    ]);
    expect(drafts[0]!.facts).toMatchObject({ frames: 2, box: { width: 6 } });
  });

  it('becomes sequences in the order of the numbers', async () => {
    const names = ['b_10.png', 'b_9.png', 'a (2).png', 'b_8.png', 'a (1).png'];
    const drafts = await planDrop(names.map((name) => drop(name, png)));
    expect(drafts.map(say)).toEqual([
      ['sequence b: b_8.png b_9.png b_10.png'],
      ['sequence a: a (1).png a (2).png'],
    ]);
    const inFolder = ['2.png', '1.png'].map((name) => drop(name, png, '/art/smoke'));
    expect((await planDrop(inFolder)).map(say)).toEqual([['sequence smoke: 1.png 2.png']]);
  });

  it('becomes a skeleton with its atlas and pictures', async () => {
    const files = spine('', (name) => name, { pages: 2 });
    expect((await planDrop(files)).map(say)).toEqual([
      ['spine sample: sample.json sample.atlas sample.png sample2.png'],
    ]);
    const forUnity = spine('', (name) => name.replace('.atlas', '.atlas.txt'));
    const withMeta = [...forUnity, drop('sample.png.meta', 'guid: 1')];
    expect((await planDrop(withMeta)).map(say)).toEqual([
      ['spine sample: sample.json sample.atlas.txt sample.png'],
    ]);
  });

  it('keeps skeletons in different folders apart', async () => {
    const drafts = await planDrop([...spine('/a'), ...spine('/b')]);
    expect(drafts.map(({ problem, files }) => [problem, files.length])).toEqual([
      [undefined, 3],
      [undefined, 3],
    ]);
    expect(drafts[0]!.files[2]!.file).not.toBe(drafts[1]!.files[2]!.file);
  });

  it('says what is missing', async () => {
    const [skeleton, atlas, page] = spine();
    const problems = async (...files: DroppedFile[]) =>
      (await planDrop(files)).map(({ problem }) => problem);
    expect(await problems(skeleton!, atlas!)).toEqual([
      expect.stringContaining('needs the picture sample.png'),
    ]);
    expect(await problems(atlas!, page!)).toEqual([expect.stringContaining('skeleton is missing')]);
    expect(await problems(...spine('', (name) => name, { version: '4.1.2' }))).toEqual([
      expect.stringContaining('exported from Spine 4.1.2'),
    ]);
    expect(await problems(drop('one.png', png))).toEqual([
      expect.stringContaining('“one.png” is not animated'),
    ]);
  });

  it('takes an exported archive back as it was', async () => {
    const forUnity = (name: string) =>
      name.replace('.skel', '.skel.bytes').replace('.atlas', '.atlas.txt');
    const added = [
      ...(await planDrop(spine('/a', forUnity, { isBinary: true, pages: 2 }))),
      ...(await planDrop(spine('/b', (name) => name))),
      ...(await planDrop([drop('glow.webp', makeWebp(moving))])),
    ];
    const exported = (drafts: EffectDraft[]) => {
      const contents = drafts.flatMap(({ files }) => files.map(({ file }) => file));
      const effects = drafts.map(({ kind, name, files, facts }, index) => ({
        ...{ id: String(index), kind, name, facts, look: { scale: 1, anchor: null } },
        files: files.map(({ role, name: title }) => ({ role, name: title })),
      }));
      const document = { name: 'a.psd', width: 1, height: 1 };
      const { files } = packEffects(document, effects as unknown as Effect[]);
      const unpacked = files.map(({ path }, index) => {
        const [folder, name] = path.split('/');
        return { file: new File([contents[index]!], name!), folder: `/a effects/${folder}` };
      });
      return [...unpacked, drop(PLACEMENT_FILE, 'Where the effects belong', '/a effects')];
    };
    expect((await planDrop(exported(added))).map(say)).toEqual([
      ['spine sample: sample.skel sample.atlas sample.png sample2.png'],
      ['spine sample: sample.json sample.atlas sample.png'],
      ['picture glow: glow.webp'],
    ]);
    // The text is not taken for a file that the only picture shows.
    expect((await planDrop(exported(added.slice(2)))).map(say)).toEqual([
      ['picture glow: glow.webp'],
    ]);
  });

  it('keeps any other file with an animated picture that shows it', async () => {
    const file = drop('fire.unitypackage', 'anything');
    const [alone] = await planDrop([file]);
    expect(alone).toMatchObject({ kind: 'file', problem: expect.stringContaining('cannot') });
    const picture = {
      role: 'picture',
      name: 'b.webp',
      file: drop('b.webp', makeWebp(moving)).file,
    };
    const shown = await checkDraft({ ...alone!, files: [...alone!.files, picture as never] });
    expect(shown.problem).toBeUndefined();
    const both = await planDrop([file, drop('shown.webp', makeWebp(moving))]);
    expect(both.map(say)).toEqual([['file fire: fire.unitypackage shown.webp']]);
  });
});
