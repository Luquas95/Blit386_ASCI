import { describe, expect, test } from 'bun:test';
import { defaultsFor, isTermux } from '../src/env/platform.js';

describe('Termux detection', () => {
  test('the launcher variable or a Termux version means Termux', () => {
    expect(isTermux({ BLIT_TERM_TERMUX: '1' })).toBe(true);
    expect(isTermux({ TERMUX_VERSION: '0.118' })).toBe(true);
  });

  test('empty or missing variables mean another platform', () => {
    expect(isTermux({ TERMUX_VERSION: '' })).toBe(false);
    expect(isTermux({ BLIT_TERM_TERMUX: '0' })).toBe(false);
    expect(isTermux({})).toBe(false);
  });

  test('defaults: software renderer and a shorter hold in Termux', () => {
    expect(defaultsFor({ BLIT_TERM_TERMUX: '1' })).toEqual({ backend: 'software', repeatDelayMs: 250 });
    expect(defaultsFor({})).toEqual({ backend: 'auto', repeatDelayMs: 500 });
  });
});
