// The Ranch toast (mods/ranch-toast): what a notification is about. Herdr's
// own agent notifications carry a command that goes to the agent; Ranch reads
// the terminal from it to show the agent's task and a Reply button.
// Pure module (no imports): copied into the mods that use it, tested in Node.

/** The terminal a notification's action points at, or null. */
export function toastTerminal(action) {
  const args = action?.args;
  if (!args || typeof args !== "object") return null;
  const t = args.terminal ?? args.agent ?? null;
  return typeof t === "string" && t ? t : null;
}

/** How long the toast stays: its own timeout, else longer for what needs you. */
export function toastTimeout({ timeout, level }, blocked = false) {
  if (typeof timeout === "number" && Number.isFinite(timeout) && timeout > 0) return Math.min(timeout, 120000);
  if (blocked) return 12000;
  return level === "error" || level === "warning" ? 9000 : 6000;
}

/**
 * The line under the title: the agent's current task or progress, then how
 * many other agents are waiting (a burst reads as one toast plus a count).
 * @param {any|null} d  the agent's digest entry (lib/inbox.js)
 * @param {Record<string, any>} digest
 */
export function toastContext(d, digest) {
  const parts = [];
  if (d?.current) parts.push(d.current);
  else if (d?.total) parts.push(`${d.done}/${d.total} tasks`);
  const others = Object.values(digest ?? {}).filter((x) => x && x.status === "blocked" && x.address !== d?.address).length;
  if (others) parts.push(`${others} other${others === 1 ? "" : "s"} waiting`);
  return parts.join(" · ");
}
