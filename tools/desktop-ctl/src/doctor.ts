import { type ParsedCliArgs } from "../../../shared/lib/args.ts";
import { callNative } from "../../../shared/lib/native.ts";
import { currentPlatform, resolveBridgeInvocation, resolveChromeBinary } from "../../../shared/lib/platform.ts";

export async function handleDoctorCommand(args: ParsedCliArgs): Promise<unknown> {
  const platform = currentPlatform();
  const bridge = resolveBridgeInvocation(platform);
  const prompt = args.bool("prompt");

  let permissions: Record<string, unknown> = { accessibility: false, screenRecording: false };
  let displays: unknown[] = [];

  if (bridge.ready) {
    try {
      permissions = await callNative(["permissions", ...(prompt ? ["--prompt"] : [])]);
    } catch (err) {
      permissions = { error: err instanceof Error ? err.message : String(err) };
    }
    try {
      const disp = await callNative<{ displays: unknown[] }>(["displays"]);
      displays = disp.displays;
    } catch {
      displays = [];
    }
  }

  const hints: string[] = [];
  if (!bridge.ready && bridge.buildHint) {
    hints.push(bridge.buildHint);
  }
  if (platform === "darwin") {
    if (permissions.accessibility === false) {
      hints.push("Grant Accessibility permission in System Settings -> Privacy & Security -> Accessibility.");
    }
    if (permissions.screenRecording === false) {
      hints.push("Grant Screen Recording permission in System Settings -> Privacy & Security -> Screen Recording.");
    }
  } else if (platform === "linux" && Array.isArray(permissions.missingTools)) {
    for (const tool of permissions.missingTools) {
      hints.push(`Missing optional Linux desktop helper: ${String(tool)}`);
    }
  }

  const chromeBin = resolveChromeBinary(platform);

  return {
    nodeVersion: process.versions.node,
    platform,
    arch: process.arch,
    nativeBridge: {
      ready: bridge.ready,
      command: bridge.command,
      path: bridge.bridgePath,
    },
    chrome: {
      installed: Boolean(chromeBin),
      binary: chromeBin,
    },
    permissions,
    displays,
    hints,
  };
}
