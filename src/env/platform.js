// Where blit-term runs, and the defaults that suit it. Explicit options always win over these.
//
// Termux (Android): blit-term runs inside a proot Linux there, which does not pass Termux's own variables through,
// so the launcher (termux/blit-play) sets BLIT_TERM_TERMUX=1. There is no Vulkan inside proot, so trying WebGPU only
// wastes time and logs a warning; and on a touch keyboard a key cannot be held, so a single press holds it shorter.

/** @param {Record<string, string | undefined>} [env] */
export function isTermux(env = process.env) {
  return env.BLIT_TERM_TERMUX === '1' || !!env.TERMUX_VERSION;
}

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {{ backend: 'auto' | 'software', repeatDelayMs: number }}
 */
export function defaultsFor(env = process.env) {
  return isTermux(env) ? { backend: 'software', repeatDelayMs: 250 } : { backend: 'auto', repeatDelayMs: 500 };
}
