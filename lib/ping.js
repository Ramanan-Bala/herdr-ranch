// Phone ping when away (opt-in, Ranch settings › Phone): when an agent has
// needed you for a while and the Herdr window isn't on screen, post one
// message per blocked spell to your own ntfy topic. Pure module, tested in Node.

/** Ntfy server and topic as settings hold them -> the POST URL, or null when unusable. */
export function pingUrl(server, topic) {
  const t = String(topic ?? "").trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(t)) return null;
  let base = String(server ?? "").trim().replace(/\/+$/, "");
  if (!base) base = "https://ntfy.sh";
  if (!/^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(base)) return null;
  return `${base}/${t}`;
}

/**
 * Agents to ping now: blocked for at least `delayMs`, while the window has
 * been hidden for at least `delayMs`, and not pinged yet for this blocked
 * spell (`sent`: address -> the `since` already pinged).
 * @param {Record<string, any>} digest  ranch.digest
 * @param {{hiddenSince: number|null, sent: Record<string, number|null>, now: number, delayMs: number}} o
 * @returns {any[]} digest entries
 */
export function pingDue(digest, { hiddenSince, sent, now, delayMs }) {
  if (hiddenSince == null || now - hiddenSince < delayMs) return [];
  return Object.values(digest ?? {}).filter((d) => d && d.status === "blocked"
    && d.since != null && now - d.since >= delayMs
    && !(d.address in (sent ?? {}) && sent[d.address] === d.since));
}

/** `sent` without agents that are no longer blocked (the next spell pings again). */
export function pruneSent(sent, digest) {
  const out = {};
  for (const [k, v] of Object.entries(sent ?? {})) if (digest?.[k]?.status === "blocked") out[k] = v;
  return out;
}

/**
 * The message: generic unless `details` is on (then the program, space and
 * session title go to the ntfy server too).
 */
export function pingMessage(entries, details) {
  const n = entries.length;
  if (!details) {
    return { title: n === 1 ? "An agent needs you" : `${n} agents need you`, body: "Open Herdr to answer." };
  }
  const line = (d) => [d.program ?? "Agent", d.spaceName ? `in ${d.spaceName}` : null, d.title ? `: ${d.title}` : null]
    .filter(Boolean).join(" ").replace(" :", ":");
  return { title: n === 1 ? `${entries[0].program ?? "An agent"} needs you` : `${n} agents need you`, body: entries.slice(0, 4).map(line).join("\n") };
}

/** Header-safe text (ntfy reads the title from a header): ASCII, one line, capped. */
export function headerText(s, max = 120) {
  return String(s ?? "").replace(/[^\x20-\x7e]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
