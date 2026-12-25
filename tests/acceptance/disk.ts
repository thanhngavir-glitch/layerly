import type { Person } from './app.js';
import { sha256 } from './psd.js';

/** How programs save a file. */
export type SaveWay = 'exchange' | 'in place' | 'delete first';

/**
 * A disk for one person. Browsers do not let tests press the buttons of their file dialogs, so the
 * dialogs answer with files of the private file system of the browser. The app gets handles of
 * the same kind as for any other file and cannot tell the difference.
 */
export class Disk {
  private constructor(private readonly person: Person) {}

  static async of(person: Person): Promise<Disk> {
    await person.page.addInitScript(() => {
      const enter = async (path: string) => {
        const names = path.split('/');
        const last = names.pop()!;
        let folder = await navigator.storage.getDirectory();
        for (const name of names) folder = await folder.getDirectoryHandle(name, { create: true });
        return { folder, last };
      };
      const picked = () => (sessionStorage.getItem('picked') ?? '').split('|');
      Object.assign(window, {
        enter,
        showOpenFilePicker: async () =>
          Promise.all(
            picked().map(async (path) => {
              const { folder, last } = await enter(path);
              return folder.getFileHandle(last);
            }),
          ),
        showDirectoryPicker: async () => {
          const { folder, last } = await enter(picked()[0]!);
          return folder.getDirectoryHandle(last, { create: true });
        },
      });
    });
    await person.page.reload();
    return new Disk(person);
  }

  /** What the next file dialog answers. */
  async pick(...paths: string[]): Promise<void> {
    await this.person.page.evaluate(
      (list) => sessionStorage.setItem('picked', list.join('|')),
      paths,
    );
  }

  async save(path: string, bytes: Buffer, way: SaveWay = 'exchange'): Promise<void> {
    await this.person.page.evaluate(
      async ([place, content, how]) => {
        const { enter } = window as any;
        const { folder, last } = await enter(place);
        const data = Uint8Array.from(atob(content), (letter) => letter.charCodeAt(0));
        const pause = () => new Promise((resolve) => setTimeout(resolve, 200));
        const write = async (name: string, part: Uint8Array) => {
          const file = await folder.getFileHandle(name, { create: true });
          const target = await file.createWritable();
          await target.write(part);
          await target.close();
          return file;
        };
        if (how === 'in place') {
          for (const share of [0.2, 0.7, 1]) {
            await write(last, data.slice(0, Math.floor(data.length * share)));
            await pause();
          }
          return;
        }
        const draft = await write(`~${last}.tmp`, data);
        if (how === 'delete first') {
          await folder.removeEntry(last);
          await pause();
        }
        await draft.move(last);
      },
      [path, bytes.toString('base64'), way] as const,
    );
  }

  async read(path: string): Promise<Buffer> {
    const content = await this.person.page.evaluate(async (place) => {
      const { folder, last } = await (window as any).enter(place);
      const bytes = new Uint8Array(
        await (await (await folder.getFileHandle(last)).getFile()).arrayBuffer(),
      );
      let text = '';
      for (const byte of bytes) text += String.fromCharCode(byte);
      return btoa(text);
    }, path);
    return Buffer.from(content, 'base64');
  }

  /** The SHA-256 of a file, or nothing when it cannot be read at the moment. */
  hash = async (path: string) => this.read(path).then(sha256, () => undefined);
}
