import { execCmd } from "./exec.ts";
import { DeskError } from "./output.ts";
import { currentPlatform, resolveBridgeInvocation } from "./platform.ts";

export function isNativeBuilt(): boolean {
  return resolveBridgeInvocation().ready;
}

export async function callNative<T = Record<string, unknown>>(
  args: string[],
  opts: { stdin?: string; timeoutMs?: number } = {},
): Promise<T> {
  const platform = currentPlatform();
  const inv = resolveBridgeInvocation(platform);
  if (!inv.ready) {
    throw new DeskError(
      "NATIVE_BRIDGE_MISSING",
      `Platform bridge not ready at ${inv.bridgePath}. ${inv.buildHint ?? ""}`.trim(),
    );
  }
  const res = await execCmd(inv.command, [...inv.prefixArgs, ...args], {
    stdin: opts.stdin,
    timeoutMs: opts.timeoutMs ?? 30_000,
  });

  const raw = res.stdout.trim();
  if (!raw) {
    throw new DeskError("NATIVE_ERROR", res.stderr.trim() || `Platform bridge (${platform}) exited with code ${res.code}`);
  }
  let parsed: { ok: boolean; data?: T; error?: { code?: string; message?: string; details?: unknown } };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new DeskError("NATIVE_PARSE_ERROR", `Invalid JSON from ${platform} bridge: ${raw.slice(0, 200)}`, {
      stderr: res.stderr.trim(),
    });
  }
  if (!parsed.ok) {
    throw new DeskError(
      parsed.error?.code ?? "NATIVE_ERROR",
      parsed.error?.message ?? "Platform bridge returned an error",
      parsed.error?.details,
    );
  }
  return parsed.data as T;
}
