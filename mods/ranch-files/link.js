// Ctrl/Cmd-click on a file path in a terminal (Herdr 0.1.17+ link handlers,
// named in layouts/ranch.json "link_handlers"). Opens the file in Ranch's
// viewer tab by setting VIEWER_KEY, the same request the Files and Changes
// panels make; the top bar opens or selects the tab. Which clicks it takes is
// Ranch settings › Terminal links (lib/links.js); everything else passes to
// Herdr's own opener.
import { shared, setShared } from "herdr";
import { SETTINGS_KEY, resolveSettings } from "./lib/settings.js";
import { VIEWER_KEY, viewerRequest } from "./lib/file-viewer.js";
import { linkTarget } from "./lib/links.js";

export function handleLink(click) {
  const target = linkTarget(click, resolveSettings(shared(SETTINGS_KEY)).links.open);
  if (!target) return "pass";
  setShared(VIEWER_KEY, viewerRequest(target.abs, target.on));
  return "handled";
}
