import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { Input } from '../src/term/input.js';

class FakeStdin extends EventEmitter {
  isTTY = false;
  setEncoding() {}
  resume() {}
  pause() {}
}

function setup(opts = {}) {
  const stdin = new FakeStdin();
  const written = [];
  const stdout = { write: (s) => written.push(s) };
  const canvas = new EventTarget();
  const log = [];
  for (const type of ['keydown', 'keyup', 'pointerdown', 'pointermove', 'pointerup', 'wheel', 'blur']) {
    canvas.addEventListener(type, (e) =>
      log.push({ type, code: e.code, repeat: e.repeat, x: e.clientX, y: e.clientY, buttons: e.buttons }),
    );
  }
  const screen = { cellToCanvas: (col, row) => ({ x: col * 2, y: row * 4, isInside: true }) };
  let quits = 0;
  const input = new Input({
    stdin,
    stdout,
    screen,
    targets: [canvas],
    canvas,
    onQuit: () => quits++,
    repeatDelayMs: 40,
    repeatWindowMs: 20,
    ...opts,
  });
  input.start();
  return { stdin, written, log, input, quits: () => quits };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('legacy key hold emulation', () => {
  test('a single press is released after the repeat delay', async () => {
    const { stdin, log, input } = setup();
    stdin.emit('data', 'a');
    expect(log).toEqual([expect.objectContaining({ type: 'keydown', code: 'KeyA', repeat: false })]);
    await wait(60);
    expect(log.at(-1)).toMatchObject({ type: 'keyup', code: 'KeyA' });
    input.stop();
  });

  test('autorepeat keeps the key down, release follows the last repeat', async () => {
    const { stdin, log, input } = setup();
    stdin.emit('data', '\x1b[D');
    for (let i = 0; i < 4; i++) {
      await wait(10);
      stdin.emit('data', '\x1b[D');
    }
    expect(log.filter((e) => e.type === 'keyup')).toHaveLength(0);
    expect(log.filter((e) => e.type === 'keydown' && e.repeat)).toHaveLength(4);
    await wait(40);
    expect(log.at(-1)).toMatchObject({ type: 'keyup', code: 'ArrowLeft' });
    input.stop();
  });

  test('shift on a legacy key also holds ShiftLeft', async () => {
    const { stdin, log, input } = setup();
    stdin.emit('data', 'A');
    expect(log.map((e) => `${e.type}:${e.code}`)).toEqual(['keydown:ShiftLeft', 'keydown:KeyA']);
    await wait(70);
    expect(log.map((e) => `${e.type}:${e.code}`)).toContain('keyup:ShiftLeft');
    input.stop();
  });
});

describe('kitty protocol', () => {
  test('pushes flags when the terminal answers the query', () => {
    const { stdin, written, input } = setup();
    stdin.emit('data', '\x1b[?0u');
    expect(written.at(-1)).toBe('\x1b[>15u');
    input.stop();
    expect(written.at(-1)).toContain('\x1b[<u');
  });

  test('after the first real release, keys stay down until released', async () => {
    const { stdin, log, input } = setup();
    stdin.emit('data', '\x1b[97u\x1b[97;1:3u');
    stdin.emit('data', '\x1b[98u');
    await wait(80);
    expect(log.map((e) => `${e.type}:${e.code}`)).toEqual(['keydown:KeyA', 'keyup:KeyA', 'keydown:KeyB']);
    stdin.emit('data', '\x1b[98;1:3u');
    expect(log.at(-1)).toMatchObject({ type: 'keyup', code: 'KeyB' });
    input.stop();
  });
});

describe('quit, focus and mouse', () => {
  test('Ctrl+C quits in both protocols', () => {
    const { stdin, quits, input } = setup();
    stdin.emit('data', '\x03');
    stdin.emit('data', '\x1b[99;5u');
    expect(quits()).toBe(2);
    input.stop();
  });

  test('losing focus releases held keys', () => {
    const { stdin, log, input } = setup();
    stdin.emit('data', 'w');
    stdin.emit('data', '\x1b[O');
    expect(log.map((e) => `${e.type}:${e.code ?? ''}`)).toEqual(['keydown:KeyW', 'keyup:KeyW', 'blur:']);
    input.stop();
  });

  test('mouse becomes pointer events in canvas pixels', () => {
    const { stdin, log, input } = setup();
    stdin.emit('data', '\x1b[<0;10;5M\x1b[<32;11;5M\x1b[<0;11;5m\x1b[<65;1;1M');
    // The first press moves the pointer there first; the quick release goes out before the wheel.
    expect(log.map((e) => e.type)).toEqual(['pointermove', 'pointerdown', 'pointermove', 'pointerup', 'wheel']);
    expect(log[0]).toMatchObject({ x: 20, y: 20, buttons: 0 });
    expect(log[1]).toMatchObject({ x: 20, y: 20, buttons: 1 });
    expect(log[2]).toMatchObject({ x: 22, buttons: 1 });
    expect(log[3]).toMatchObject({ buttons: 0 });
    input.stop();
  });
});

// Termux and some other terminals send a tap as press and release at the same instant, with no motion before it.
// The engine samples buttons once per frame, so such a click would be lost; it must reach the game as a real click.
describe('taps', () => {
  const tap = (col, row) => `\x1b[<0;${col};${row}M\x1b[<0;${col};${row}m`;
  const types = (log) => log.map((e) => e.type);

  test('a tap arrives as move, down, and a delayed up', async () => {
    const { stdin, log, input } = setup({ minClickMs: 20 });
    stdin.emit('data', tap(10, 5));
    expect(types(log)).toEqual(['pointermove', 'pointerdown']);
    expect(log[1]).toMatchObject({ x: 20, y: 20, buttons: 1 });
    await wait(30);
    expect(types(log)).toEqual(['pointermove', 'pointerdown', 'pointerup']);
    expect(log[2]).toMatchObject({ x: 20, y: 20, buttons: 0 });
    input.stop();
  });

  test('no synthetic move when the pointer is already there', async () => {
    const { stdin, log, input } = setup({ minClickMs: 20 });
    stdin.emit('data', '\x1b[<35;10;5M');
    stdin.emit('data', tap(10, 5));
    expect(types(log)).toEqual(['pointermove', 'pointerdown']);
    await wait(30);
    input.stop();
  });

  test('a second tap flushes the pending release first', async () => {
    const { stdin, log, input } = setup({ minClickMs: 20 });
    stdin.emit('data', tap(10, 5) + tap(20, 5));
    expect(types(log)).toEqual(['pointermove', 'pointerdown', 'pointerup', 'pointermove', 'pointerdown']);
    expect(log[2]).toMatchObject({ x: 20, buttons: 0 });
    expect(log[4]).toMatchObject({ x: 40, buttons: 1 });
    await wait(30);
    expect(types(log).at(-1)).toBe('pointerup');
    expect(types(log).filter((t) => t === 'pointerup')).toHaveLength(2);
    input.stop();
  });

  test('a slow click is not delayed', async () => {
    const { stdin, log, input } = setup({ minClickMs: 20 });
    stdin.emit('data', '\x1b[<0;10;5M');
    await wait(30);
    stdin.emit('data', '\x1b[<0;10;5m');
    expect(types(log).at(-1)).toBe('pointerup');
    input.stop();
  });

  test('motion right after a tap waits behind its release', async () => {
    const { stdin, log, input } = setup({ minClickMs: 20 });
    stdin.emit('data', `${tap(10, 5)}\x1b[<35;12;5M`);
    expect(types(log)).toEqual(['pointermove', 'pointerdown']);
    await wait(30);
    expect(types(log)).toEqual(['pointermove', 'pointerdown', 'pointerup', 'pointermove']);
    expect(log[3]).toMatchObject({ x: 24 });
    input.stop();
  });

  test('release without a press goes out at once', () => {
    const { stdin, log, input } = setup({ minClickMs: 20 });
    stdin.emit('data', '\x1b[<3;10;5m');
    expect(types(log)).toContain('pointerup');
    input.stop();
  });

  test('losing focus delivers a pending release before the blur', () => {
    const { stdin, log, input } = setup({ minClickMs: 20 });
    stdin.emit('data', `${tap(10, 5)}\x1b[O`);
    expect(types(log)).toEqual(['pointermove', 'pointerdown', 'pointerup', 'blur']);
    input.stop();
  });

  test('stop cancels a pending release', async () => {
    const { stdin, log, input } = setup({ minClickMs: 20 });
    stdin.emit('data', tap(10, 5));
    input.stop();
    await wait(30);
    expect(types(log)).not.toContain('pointerup');
  });
});
