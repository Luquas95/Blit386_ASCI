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

// Run the scripts against stub commands (pkg, pactl, proot-distro, ...) in a throwaway HOME and PREFIX.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

function sandbox(stubs) {
  const dir = mkdtempSync(join(tmpdir(), 'blit-termux-'));
  const bin = join(dir, 'bin');
  const home = join(dir, 'home');
  const prefix = join(dir, 'prefix');
  for (const d of [bin, home, join(prefix, 'bin'), join(prefix, 'tmp')]) mkdirSync(d, { recursive: true });
  const calls = join(dir, 'calls.log');
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${calls}"\n${body}\n`, { mode: 0o755 });
  }
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, PREFIX: prefix, TMPDIR: join(prefix, 'tmp') };
  const run = (script, args = [], cwd = home, extraEnv = {}) =>
    Bun.spawnSync(['bash', join(root, script), ...args], { env: { ...env, ...extraEnv }, cwd, stdin: 'ignore' });
  const log = () => (existsSync(calls) ? readFileSync(calls, 'utf8') : '');
  return { dir, home, prefix, run, log };
}

describe('blit-play', () => {
  test('starts the game with a warning when PulseAudio is not available', () => {
    const sb = sandbox({ pactl: 'exit 1', pulseaudio: 'exit 1', 'proot-distro': 'exit 0' });
    const game = join(sb.home, 'games', 'my game');
    mkdirSync(game, { recursive: true });
    writeFileSync(join(game, 'package.json'), '{}');
    const r = sb.run('termux/blit-play', [game]);
    expect(r.stderr.toString()).toContain('the game will be silent');
    expect(sb.log()).toContain('proot-distro login');
    expect(r.exitCode).toBe(0);
  });

  test('says so when it closes an open sound port', () => {
    const pactl = `if [ "$1 $2 $3" = "list short modules" ]; then printf '17\\tmodule-native-protocol-tcp\\tauth-ip-acl=127.0.0.1 auth-anonymous=1\\n'; fi; exit 0`;
    const sb = sandbox({ pactl, pulseaudio: 'exit 0', 'proot-distro': 'exit 0' });
    const game = join(sb.home, 'g');
    mkdirSync(game);
    writeFileSync(join(game, 'package.json'), '{}');
    const r = sb.run('termux/blit-play', [game]);
    expect(sb.log()).toContain('pactl unload-module 17');
    expect(r.stderr.toString()).toContain('closed');
  });

  test('recognises every spelling of an open TCP port', () => {
    const rows = [
      '21\tmodule-native-protocol-tcp\tauth-anonymous=TRUE',
      '22\tmodule-native-protocol-tcp\tauth-ip-acl=127.0.0.1',
      '23\tmodule-native-protocol-tcp\tauth-cookie=/x',
    ];
    const pactl = `if [ "$1 $2 $3" = "list short modules" ]; then printf '${rows.join('\\n')}\\n'; fi; exit 0`;
    const sb = sandbox({ pactl, pulseaudio: 'exit 0', 'proot-distro': 'exit 0' });
    const game = join(sb.home, 'g');
    mkdirSync(game);
    writeFileSync(join(game, 'package.json'), '{}');
    sb.run('termux/blit-play', [game]);
    expect(sb.log()).toContain('pactl unload-module 21');
    expect(sb.log()).toContain('pactl unload-module 22');
    expect(sb.log()).not.toContain('pactl unload-module 23');
  });

  test('--help-term works outside a game folder', () => {
    const sb = sandbox({ pactl: 'exit 0', pulseaudio: 'exit 0', 'proot-distro': 'exit 0' });
    const r = sb.run('termux/blit-play', ['--help-term']);
    expect(r.exitCode).toBe(0);
    expect(sb.log()).toMatch(/proot-distro login .*blit-term --help/s);
  });

  test('--update installs the latest blit-term in the container', () => {
    const sb = sandbox({ pactl: 'exit 0', pulseaudio: 'exit 0', 'proot-distro': 'exit 0' });
    const r = sb.run('termux/blit-play', ['--update']);
    expect(r.exitCode).toBe(0);
    expect(sb.log()).toContain('bun add -g --backend=copyfile "github:$1"');
    expect(sb.log()).toMatch(/blit-play Luquas95\/Blit386_ASCI$/m);
  });

  test('games on shared storage get their own explanation', () => {
    const src = readFileSync(join(root, 'termux/blit-play'), 'utf8');
    expect(src).toMatch(/\/storage\/\* \| \/sdcard\/\*\)/);
    expect(src).toContain('shared storage');
  });

  test('a half-finished install is installed again', () => {
    const src = readFileSync(join(root, 'termux/blit-play'), 'utf8');
    expect(src).toContain('[ ! -e node_modules/.bin/blit-term ]');
  });
});

describe('install.sh', () => {
  const stubs = {
    pkg: 'exit 0',
    'proot-distro': 'exit 0',
    curl: 'while [ $# -gt 0 ]; do if [ "$1" = -o ]; then : > "$2"; fi; shift; done',
    'termux-reload-settings': 'exit 0',
    'termux-fix-shebang': 'exit 0',
  };

  test('runs from a function, so a cut-off download or a command reading stdin cannot run half a script', () => {
    const lines = readFileSync(join(root, 'termux/install.sh'), 'utf8').trimEnd().split('\n');
    expect(lines.at(-1)).toBe('main "$@"');
  });

  test('keeps the last setting intact when the file has no final newline', () => {
    const sb = sandbox(stubs);
    mkdirSync(join(sb.home, '.termux'));
    writeFileSync(join(sb.home, '.termux/termux.properties'), 'bell-character=ignore');
    const r = sb.run('termux/install.sh');
    expect(r.exitCode).toBe(0);
    const props = readFileSync(join(sb.home, '.termux/termux.properties'), 'utf8').split('\n');
    expect(props).toContain('bell-character=ignore');
    expect(props).toContain('volume-keys=volume');
  });

  test('edits the settings file Termux already uses', () => {
    const sb = sandbox(stubs);
    mkdirSync(join(sb.home, '.config/termux'), { recursive: true });
    writeFileSync(join(sb.home, '.config/termux/termux.properties'), 'bell-character=ignore\n');
    const r = sb.run('termux/install.sh');
    expect(r.exitCode).toBe(0);
    expect(existsSync(join(sb.home, '.termux/termux.properties'))).toBe(false);
    expect(readFileSync(join(sb.home, '.config/termux/termux.properties'), 'utf8')).toContain('volume-keys=volume');
  });

  test('the branch name reaches the container as an argument, never as script text', () => {
    const pd = `if [ "$1" = login ] && [ "$3" = "--" ]; then printf '%s\\n' "$@" > "$HOME/pd-args"; fi; exit 0`;
    const sb = sandbox({ ...stubs, 'proot-distro': pd });
    sb.run('termux/install.sh', [], sb.home, { BLIT_TERM_REF: 'x$(touch /tmp/pwned)' });
    const args = readFileSync(join(sb.home, 'pd-args'), 'utf8').split('\n');
    const script = args[args.indexOf('-c') + 1] ?? '';
    expect(script).not.toContain('pwned');
    expect(args).toContain('Luquas95/Blit386_ASCI#x$(touch /tmp/pwned)');
  });

  test('the container setup keeps what is already there', () => {
    const src = readFileSync(join(root, 'termux/install.sh'), 'utf8');
    expect(src).toContain('[ -x /opt/bun/bin/blit-term ]');
    expect(src).toContain('grep -q blit-play /etc/asound.conf');
  });

  test('running it twice adds every setting once', () => {
    const sb = sandbox(stubs);
    sb.run('termux/install.sh');
    sb.run('termux/install.sh');
    const props = readFileSync(join(sb.home, '.termux/termux.properties'), 'utf8');
    expect(props.match(/^volume-keys/gm)).toHaveLength(1);
    expect(props.match(/^extra-keys/gm)).toHaveLength(1);
  });
});
