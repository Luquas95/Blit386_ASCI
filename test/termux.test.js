import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// The Termux scripts run on a phone, not here; this only checks that they parse (and pass shellcheck when it is
// installed), so a typo cannot reach users.
const root = join(import.meta.dir, '..');
const scripts = ['termux/install.sh', 'termux/blit-play'];
const hasShellcheck = Bun.spawnSync(['sh', '-c', 'command -v shellcheck']).exitCode === 0;

describe('Termux scripts', () => {
  for (const script of scripts) {
    test(`${script} exists and parses`, () => {
      const file = join(root, script);
      expect(existsSync(file)).toBe(true);
      const r = Bun.spawnSync(['bash', '-n', file]);
      expect(r.stderr.toString()).toBe('');
      expect(r.exitCode).toBe(0);
    });

    test.if(hasShellcheck)(`${script} passes shellcheck`, () => {
      const r = Bun.spawnSync(['shellcheck', '-S', 'error', join(root, script)]);
      expect(r.stdout.toString()).toBe('');
      expect(r.exitCode).toBe(0);
    });
  }
});
