import { afterEach, describe, expect, it, vi } from 'vitest';
import { canDragOut, setDownload } from './drag-out.js';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const WEBKIT = 'AppleWebKit/537.36 (KHTML, like Gecko)';

describe('dragging pictures out of the window', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is offered by browsers that can do it only', () => {
    expect(canDragOut(`${MAC} ${WEBKIT} Chrome/143.0.0.0 Safari/537.36`)).toBe(true);
    expect(canDragOut(`${MAC} ${WEBKIT} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`)).toBe(true);
    expect(
      canDragOut(`${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15`),
    ).toBe(false);
    expect(
      canDragOut(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0',
      ),
    ).toBe(false);
    expect(
      canDragOut(
        `Mozilla/5.0 (Linux; Android 10; K) ${WEBKIT} Chrome/143.0.0.0 Mobile Safari/537.36`,
      ),
    ).toBe(false);
  });

  it('names the file and gives its full address', () => {
    vi.stubGlobal('window', { location: { origin: 'https://studio.example:4322' } });
    const setData = vi.fn();
    setDownload({ setData } as unknown as DataTransfer, {
      name: 'Nút Đóng',
      url: '/api/psds/1/nodes/7?v=abc',
    });
    expect(setData).toHaveBeenCalledExactlyOnceWith(
      'DownloadURL',
      'image/png:Nút Đóng.png:https://studio.example:4322/api/psds/1/nodes/7?v=abc',
    );
  });
});
