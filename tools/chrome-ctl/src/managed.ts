import { homedir } from "node:os";
import { join } from "node:path";
import { cdpCloseBrowser, cdpStatus, launchChromeForCdp } from "./cdp.ts";

export const DEFAULT_MANAGED_PORT = 9223;
export const DEFAULT_MANAGED_PROFILE = join(homedir(), ".agent-tools", "chrome-managed");

export async function ensureManagedChrome(opts: {
  port?: number;
  profileDir?: string;
  headless?: boolean;
  url?: string;
} = {}): Promise<{ port: number; profileDir: string; launched: boolean }> {
  const port = opts.port ?? DEFAULT_MANAGED_PORT;
  const profileDir = opts.profileDir ?? DEFAULT_MANAGED_PROFILE;
  const st = await cdpStatus(port);
  if (st.reachable) {
    return { port, profileDir, launched: false };
  }
  await launchChromeForCdp({
    port,
    userDataDir: profileDir,
    headless: opts.headless,
    url: opts.url,
  });
  return { port, profileDir, launched: true };
}

export async function stopManagedChrome(port = DEFAULT_MANAGED_PORT): Promise<{ stopped: boolean; port: number }> {
  const res = await cdpCloseBrowser(port);
  return { stopped: res.closed, port };
}
