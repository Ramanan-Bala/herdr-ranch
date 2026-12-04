// Is a mod's layout block on screen? Herdr keeps every block's view alive, and
// a hidden copy keeps its timers (requirements.md "Performance"), so the
// right-hand panels use this to skip git/gh/process work nobody can see and
// catch up the moment they are shown again.
// Pure module (no herdr/gpui imports) so it can be copied into every mod
// (scripts/sync-lib.mjs) and tested in Node.

/**
 * True when a block showing `mod` (or, for layout nodes without a `content`
 * field, the block with id `id`) is visible: no ancestor is `hidden`, and
 * every stack on the way shows that branch (`active`, else its first child).
 * Several matching blocks: true if any is visible. No layout, or no matching
 * block (a layout Ranch doesn't know): true, so work is never skipped by
 * mistake.
 * @param {any} root  herdr layout() tree
 * @param {{id?: string, mod?: string}} which
 * @returns {boolean}
 */
export function blockShown(root, { id, mod } = {}) {
  if (!root || typeof root !== "object") return true;
  let found = false;
  let shown = false;
  const matches = (node) => {
    if (node?.type !== "block") return false;
    const m = node.content?.mod;
    if (typeof m === "string" && mod) return m === mod;
    return id != null && node.id === id;
  };
  const walk = (node, visible) => {
    if (!node || typeof node !== "object" || shown) return;
    const here = visible && node.hidden !== true;
    if (matches(node)) {
      found = true;
      if (here) shown = true;
      return;
    }
    const kids = Array.isArray(node.children) ? node.children : [];
    const active = node.type === "stack" ? node.active ?? kids[0]?.id : undefined;
    for (const child of kids) {
      walk(child, here && (node.type !== "stack" || child?.id === active));
    }
  };
  walk(root, true);
  return found ? shown : true;
}

/**
 * Is the window on screen? Herdr 0.1.18+ reports `window().visible`: false
 * when the window is minimized, hidden, fully covered, on another macOS Space
 * or on a sleeping display. Mod timers keep running then, so pollers check
 * this and skip work nobody can see. Unknown (no window during
 * `herdr-app check`, or an older Herdr without the field): true, so work is
 * never skipped by mistake.
 * @param {{visible?: boolean}|null|undefined} win  herdr window()
 * @returns {boolean}
 */
export function windowShown(win) {
  return win?.visible !== false;
}

/**
 * The layout option values (Herdr 0.1.19+ `layoutOptions()`), or {} where the
 * running Herdr has no such function or it throws.
 * @param {(() => Record<string, unknown>)|undefined} fn
 * @returns {Record<string, unknown>}
 */
export function readLayoutOptions(fn) {
  if (typeof fn !== "function") return {};
  try {
    const v = fn();
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/**
 * Tracks one panel's visibility across ticks so it can skip work while hidden
 * and catch up once on show.
 *   const vis = new PanelVisibility(() => windowShown(window()) && blockShown(layout(), {...}));
 *   if (!vis.check()) return;     // hidden: skip
 *   if (vis.justShown) refresh(); // first tick after it was hidden
 */
export class PanelVisibility {
  /** @param {() => boolean} probe */
  constructor(probe) {
    this.probe = probe;
    this.shown = true; // unknown at start: act as before until the first check
    this.justShown = false;
    this.missed = false; // work was skipped while hidden
  }

  /** Re-reads visibility. Returns whether the panel is shown now. */
  check() {
    let now = true;
    try {
      now = this.probe() !== false;
    } catch {
      now = true;
    }
    this.justShown = now && !this.shown;
    this.shown = now;
    return now;
  }

  /** Records that hidden-time work was skipped; takeMissed() hands it back once. */
  skip() {
    this.missed = true;
  }

  /** True once after skip(): the caller should catch up now. */
  takeMissed() {
    const m = this.missed;
    this.missed = false;
    return m;
  }
}

/**
 * Has the window got the keyboard? (`window().active`.) Unknown: true.
 * @param {{active?: boolean}|null|undefined} win  herdr window()
 */
export function windowFocused(win) {
  return win?.active !== false;
}

/**
 * Paces a panel's automatic git scans the way Herdr 0.1.18's own Files and
 * Changes do: after a slow scan (0.5 s or more) the next folder-change scan
 * waits 5× as long as it took (at most 60 s), and the safety-net poll at
 * least that, and never sooner than every 10 s. A folder change that arrives
 * while waiting is kept and run by the next poll tick once the wait is over.
 * Scans the person asks for (stage, commit, switching context) don't go
 * through this.
 *   pacer.started(); ...git...; pacer.finished();
 *   watch: if (pacer.watchReady()) refresh();
 *   timer: if (pacer.takeDue() || pacer.pollReady()) refresh();
 */
export class ScanPacer {
  constructor({ minPollMs = 10000, maxDelayMs = 60000, slowMs = 500, factor = 5 } = {}) {
    this.minPollMs = minPollMs;
    this.maxDelayMs = maxDelayMs;
    this.slowMs = slowMs;
    this.factor = factor;
    this.watchAt = 0;
    this.pollAt = 0;
    this.pending = false;
    this.startedAt = null;
    this.lastDuration = 0;
  }

  started(now = Date.now()) {
    this.startedAt = now;
  }

  finished(now = Date.now()) {
    if (this.startedAt == null) return;
    const took = Math.max(0, now - this.startedAt);
    this.startedAt = null;
    this.lastDuration = took;
    const delay = took < this.slowMs ? 0 : Math.min(this.maxDelayMs, this.factor * took);
    this.watchAt = now + delay;
    this.pollAt = now + Math.max(this.minPollMs, delay);
  }

  /** A folder change: scan now, or remember it for takeDue(). */
  watchReady(now = Date.now()) {
    if (now >= this.watchAt) {
      this.pending = false;
      return true;
    }
    this.pending = true;
    return false;
  }

  /** A folder change was held back and its wait is over (once). */
  takeDue(now = Date.now()) {
    if (!this.pending || now < this.watchAt) return false;
    this.pending = false;
    return true;
  }

  /** The safety-net poll may scan. */
  pollReady(now = Date.now()) {
    return now >= this.pollAt;
  }
}
