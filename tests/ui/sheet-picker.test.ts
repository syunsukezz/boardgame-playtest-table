// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkEntry, createSheetPicker } from '../../src/ui/sheet-picker';
import { defaultLayout } from '../../src/assets/sheet';

/** 画像の大きさをファイル名から決める偽の Image（jsdom は画像を読み込まない）。 */
class FakeImage {
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(url: string) {
    const name = urlToName.get(url) ?? '';
    const done = (): void => {
      if (name.startsWith('bad')) return this.onerror?.();
      this.naturalWidth = 400;
      this.naturalHeight = 300;
      this.onload?.();
    };
    // slow で始まる名前は、テストが好きなときに読み込みを終わらせる
    if (name.startsWith('slow')) slowLoads.push(done);
    else queueMicrotask(done);
  }
}
const urlToName = new Map<string, string>();
const slowLoads: (() => void)[] = [];

beforeEach(() => {
  let n = 0;
  // jsdom には canvas がない。サムネイルの描画（次のフレームで走る）はこのテストの対象外
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('Image', FakeImage);
  vi.stubGlobal('URL', {
    createObjectURL: (f: File) => {
      const u = `blob:${n++}`;
      urlToName.set(u, f.name);
      return u;
    },
    revokeObjectURL: vi.fn(),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  urlToName.clear();
  slowLoads.length = 0;
});

async function tick(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function pick(names: string[]) {
  const onChange = vi.fn();
  const p = createSheetPicker(onChange);
  const input = p.root.querySelector('input[type=file]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: names.map((n) => new File(['x'], n)), configurable: true });
  input.dispatchEvent(new Event('change'));
  return { p, onChange };
}

function field(p: { root: HTMLElement }, label: string): HTMLInputElement {
  const l = [...p.root.querySelectorAll('label')].find((x) => x.textContent?.trim().startsWith(label))!;
  return l.querySelector('input')!;
}

describe('シート選択', () => {
  it('ファイル名の順（数字は数として）に並ぶ', async () => {
    const { p } = pick(['card10.png', 'card2.png', 'card1.png']);
    await tick();
    expect(p.entries().map((e) => e.file.name)).toEqual(['card1.png', 'card2.png', 'card10.png']);
    expect(p.problem()).toBeNull();
  });

  it('画像が読み込めないシートがあると、その名前つきで取り込めない', async () => {
    const { p } = pick(['a.png', 'bad.png']);
    await tick();
    expect(p.problem()).toBe('bad.png: 画像を読み込めません');
  });

  it('行を0にすると取り込めず、直すと取り込める', async () => {
    const { p } = pick(['a.png']);
    await tick();
    const rows = field(p, '行');
    rows.value = '0';
    rows.dispatchEvent(new Event('input', { bubbles: true }));
    expect(p.problem()).toContain('1以上');
    rows.value = '2';
    rows.dispatchEvent(new Event('input', { bubbles: true }));
    expect(p.problem()).toBeNull();
  });

  it('余白が大きすぎると、取り込めない理由が出る', async () => {
    const { p } = pick(['a.png']);
    await tick();
    const left = field(p, '左');
    left.value = '500';
    left.dispatchEvent(new Event('input', { bubbles: true }));
    expect(p.problem()).toContain('収まりません');
    expect(p.root.textContent).toContain('⚠');
  });

  it('「全シートに適用」で、選んでいるシートの設定が全部に入る', async () => {
    const { p } = pick(['a.png', 'b.png']);
    await tick();
    const cols = field(p, '列');
    cols.value = '5';
    cols.dispatchEvent(new Event('input', { bubbles: true }));
    expect(p.entries().map((e) => e.layout.cols)).toEqual([5, 3]);
    const apply = [...p.root.querySelectorAll('button')].find((b) => b.textContent?.includes('全シートに適用'))!;
    apply.click();
    expect(p.entries().map((e) => e.layout.cols)).toEqual([5, 5]);
  });

  it('全シートの合計が上限を超えると取り込めない', async () => {
    const names = Array.from({ length: 4 }, (_, i) => `s${i}.png`);
    const { p } = pick(names);
    await tick();
    // 20×20=400枚 × 4シート = 1600枚 > 1000
    for (const label of ['行', '列']) {
      const f = field(p, label);
      f.value = '20';
      f.dispatchEvent(new Event('input', { bubbles: true }));
    }
    [...p.root.querySelectorAll('button')].find((b) => b.textContent?.includes('全シートに適用'))!.click();
    expect(p.problem()).toContain('多すぎます');
  });

  it('合計が上限を超えたことを、画面に理由として出す', async () => {
    const { p } = pick(Array.from({ length: 4 }, (_, i) => `s${i}.png`));
    await tick();
    for (const label of ['行', '列']) {
      const f = field(p, label);
      f.value = '20';
      f.dispatchEvent(new Event('input', { bubbles: true }));
    }
    [...p.root.querySelectorAll('button')].find((b) => b.textContent?.includes('全シートに適用'))!.click();
    expect(p.root.querySelector('.warn')!.textContent).toContain('カードが多すぎます');
  });

  it('選んでいないシートが読み込めないときも、一覧に ⚠ と理由が出る', async () => {
    const { p } = pick(['a.png', 'bad.png']);
    await tick();
    const names = [...p.root.querySelectorAll('.sheet-list button')].map((b) => b.textContent);
    expect(names).toEqual(['a.png（9枚）', '⚠ bad.png']);
    expect(p.root.querySelector('.warn')!.textContent).toBe('⚠ bad.png: 画像を読み込めません');
  });

  it('行・列が上限を超えるときは、切り出し枠を描かず理由を出す', async () => {
    const { p } = pick(['a.png']);
    await tick();
    expect(p.root.querySelectorAll('.sheet-cells rect')).toHaveLength(9);
    for (const label of ['行', '列']) {
      const f = field(p, label);
      f.value = '1000';
      f.dispatchEvent(new Event('input', { bubbles: true }));
    }
    expect(p.root.querySelectorAll('.sheet-cells rect')).toHaveLength(0);
    // 選んでいるシートの問題は status に1回だけ出る（warn と重ならない）
    expect(p.root.querySelector('.muted[aria-live]')!.textContent).toContain('20以下');
    expect(p.root.querySelector('.warn')!.textContent).toBe('');
  });

  it('選んでいるシートの理由と、別のシートの理由が両方見える', async () => {
    const { p } = pick(['bad.png', 'c.png']);
    await tick();
    // 並びは bad.png, c.png。c.png を選んで行を0にする
    [...p.root.querySelectorAll<HTMLButtonElement>('.sheet-list button')].find((b) => b.textContent?.includes('c.png'))!.click();
    const rows = field(p, '行');
    rows.value = '0';
    rows.dispatchEvent(new Event('input', { bubbles: true }));
    expect(p.root.querySelector('.muted[aria-live]')!.textContent).toBe('⚠ 行と列は1以上にしてください');
    expect(p.root.querySelector('.warn')!.textContent).toBe('⚠ bad.png: 画像を読み込めません');
  });

  it('別のシートの読み込みが終わっても、入力途中の値を上書きしない', async () => {
    const { p } = pick(['a.png', 'slow.png']);
    await tick();
    const rows = field(p, '行');
    rows.value = '12'; // 入力途中（まだ input イベントは来ていない）
    slowLoads.shift()!();
    expect(rows.value).toBe('12');
    expect(p.root.querySelector('.sheet-list')!.textContent).toContain('slow.png（9枚）');
  });

  it('dispose で読み込み用の URL を解放する', async () => {
    const { p } = pick(['a.png', 'b.png']);
    await tick();
    p.dispose();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(p.entries()).toEqual([]);
  });
});

describe('checkEntry', () => {
  const base = { width: 400, height: 300, loadError: false, layout: defaultLayout(2, 2) };
  it('切れる枚数を返す', () => expect(checkEntry(base)).toEqual({ problem: null, count: 4 }));
  it('行・列が上限の20を超えるとだめ', () => {
    expect(checkEntry({ ...base, layout: defaultLayout(21, 2) }).problem).toContain('20以下');
  });
  it('読み込み前は取り込めない', () => expect(checkEntry({ ...base, width: 0 }).problem).toBe('読み込み中です'));
});
