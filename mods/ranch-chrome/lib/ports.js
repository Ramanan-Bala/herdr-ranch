// Port preview: open a port a terminal listens on in the browser, through an
// SSH tunnel when it is on another machine. Pure module, tested in Node.

/** The command that opens a URL with the system's opener. */
export function openerCommand(platform, url) {
  if (platform === "windows") return ["cmd", ["/c", "start", "", url]];
  if (platform === "linux") return ["xdg-open", [url]];
  return ["open", [url]];
}

/** The preview URL for a local port. */
export function previewUrl(port) {
  return `http://localhost:${Number(port)}`;
}

/** A usable TCP port number from text, or null. */
export function portNumber(text) {
  const n = Number(String(text ?? "").trim().replace(/^:/, ""));
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : null;
}

/** `ss -Hltnp` output -> [{pid, command, port}], one per distinct port. */
export function parseSsListen(text) {
  const out = [];
  const seen = new Set();
  for (const line of String(text ?? "").split("\n")) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 4) continue;
    const local = cols[3];
    const port = Number(local.slice(local.lastIndexOf(":") + 1));
    if (!Number.isInteger(port) || port <= 0 || seen.has(port)) continue;
    seen.add(port);
    const m = /users:\(\("([^"]+)",pid=(\d+)/.exec(line);
    out.push({ pid: m ? Number(m[2]) : null, command: m ? m[1] : "", port });
  }
  return out;
}

/** Distinct ports, lowest first, one entry each (the first command seen). */
export function distinctPorts(list) {
  const by = new Map();
  for (const p of list ?? []) if (p && Number.isInteger(p.port) && !by.has(p.port)) by.set(p.port, p);
  return [...by.values()].sort((a, b) => a.port - b.port);
}

/**
 * `hc run` arguments for an SSH tunnel from this computer's `localPort` to
 * `port` on `machine` (a Herdr machine is an ssh host). It runs in a
 * background terminal with no parent, named so a second preview reuses it.
 */
export function tunnelArgs(machine, port, localPort = port) {
  const host = String(machine);
  if (!/^[A-Za-z0-9._@-]+$/.test(host)) return null;
  const name = `tunnel-${host.replace(/[^a-z0-9_-]+/gi, "-").toLowerCase()}-${port}`.slice(0, 32).replace(/-+$/, "");
  return [
    "run", "--bg", "--no-parent", "--name", name, "--label", "ranch.tunnel=1", "--",
    "ssh", "-N", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=30",
    "-L", `${localPort}:localhost:${port}`, host,
  ];
}
