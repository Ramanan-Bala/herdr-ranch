// Ctrl/Cmd-click on a file path in a terminal (Herdr 0.1.17+ link handlers):
// which clicks Ranch's file viewer takes, and the file it opens.
// Pure module (no imports) so it can be copied into every mod and tested in Node.

/** Settings values for `links.open`. */
export const LINK_MODES = ["off", "remote", "all"];

// Files the read-only text viewer can't show: these go to the system opener.
const BINARY_EXT = new Set(
  ("png jpg jpeg gif webp ico bmp avif tif tiff heic psd svgz pdf zip gz tgz bz2 xz 7z rar tar jar war " +
    "dmg iso exe dll so dylib a o class wasm bin dat db sqlite mp3 mp4 m4a mov avi mkv webm wav flac ogg " +
    "ttf otf woff woff2 eot pyc").split(" "),
);

/** True when the path's extension names a binary format. */
export function isBinaryPath(path) {
  const name = String(path ?? "").split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 && BINARY_EXT.has(name.slice(dot + 1).toLowerCase());
}

/**
 * The path in a link's raw text: a file: URI's decoded path, or a plain path
 * with its `:line[:col]`, `:5-12`, `#L5` or `#L5-L12` suffix removed.
 * @param {string} raw
 * @returns {string|null}
 */
export function pathFromRaw(raw) {
  let s = String(raw ?? "").trim();
  if (!s) return null;
  if (/^file:/i.test(s)) {
    try {
      const u = new URL(s);
      return decodeURIComponent(u.pathname) || null;
    } catch {
      return null;
    }
  }
  s = s.replace(/#L\d+(?:-L?\d+)?$/, "");
  s = s.replace(/:\d+(?:-\d+)?(?::\d+)?$/, "");
  return s || null;
}

/** Joins a POSIX `cwd` and a relative `path`, resolving `.` and `..`. */
export function joinPosix(cwd, path) {
  const out = [];
  for (const part of `${cwd}/${path}`.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return `/${out.join("/")}`;
}

/**
 * What a terminal link click opens in the Ranch viewer, or null to let the
 * next handler (or Herdr's own opener) have it.
 *  - mode "off": nothing; "remote": only clicks in terminals on another
 *    machine (Herdr has no opener for those); "all": every text file.
 *  - Herdr resolves local paths (`link.path`); a remote path comes back null,
 *    so it is read from `link.raw` and joined to the terminal's cwd.
 *  - Folders (a trailing slash), `~` paths, Windows paths and binary files pass.
 * @param {{link?: any, source?: any}} click  herdr LinkClick
 * @param {string} mode  one of LINK_MODES
 * @returns {{abs: string, on: string|null, line: number|null}|null}
 */
export function linkTarget(click, mode) {
  const link = click?.link, source = click?.source ?? {};
  if (!link || link.kind !== "file") return null;
  const on = source.machine ?? null;
  if (mode === "off" || !LINK_MODES.includes(mode)) return null;
  if (mode === "remote" && on === null) return null;
  let abs = typeof link.path === "string" && link.path ? link.path : null;
  if (!abs) {
    const p = pathFromRaw(link.raw);
    if (!p || p.startsWith("~") || p.includes("\\") || /^[A-Za-z]:/.test(p)) return null;
    if (p.startsWith("/")) abs = joinPosix("/", p);
    else if (typeof source.cwd === "string" && source.cwd.startsWith("/")) abs = joinPosix(source.cwd, p);
    else return null;
  }
  if (/[\\/]$/.test(abs) || /[\\/]$/.test(String(link.raw ?? "")) || isBinaryPath(abs)) return null;
  return { abs, on, line: Number.isInteger(link.line) && link.line > 0 ? link.line : null };
}
