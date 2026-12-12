import { type ParsedCliArgs } from "../../../shared/lib/args.ts";
import { callNative } from "../../../shared/lib/native.ts";
import { DeskError } from "../../../shared/lib/output.ts";

function extractXY(args: ParsedCliArgs, startPos = 1): { x?: number; y?: number } {
  const x = args.num("x") ?? (args.positionals[startPos] !== undefined ? Number(args.positionals[startPos]) : undefined);
  const y = args.num("y") ?? (args.positionals[startPos + 1] !== undefined ? Number(args.positionals[startPos + 1]) : undefined);
  return {
    x: x !== undefined && Number.isFinite(x) ? x : undefined,
    y: y !== undefined && Number.isFinite(y) ? y : undefined,
  };
}

export async function handleMouseCommand(args: ParsedCliArgs): Promise<unknown> {
  const sub = args.positionals[0];
  if (!sub) {
    throw new DeskError("INVALID_ARGS", "mouse requires: pos | move | click | double-click | right-click | down | up | drag | scroll");
  }

  switch (sub) {
    case "pos":
    case "position":
      return await callNative(["mouse", "pos"]);

    case "move": {
      const { x, y } = extractXY(args);
      if (x === undefined || y === undefined) throw new DeskError("INVALID_ARGS", "mouse move requires --x and --y (or positional x y)");
      const nativeArgs = ["mouse", "move", "--x", String(x), "--y", String(y)];
      if (args.int("steps") !== undefined) nativeArgs.push("--steps", String(args.int("steps")));
      if (args.int("duration-ms") !== undefined) nativeArgs.push("--duration-ms", String(args.int("duration-ms")));
      return await callNative(nativeArgs);
    }

    case "click":
    case "double-click":
    case "right-click": {
      const { x, y } = extractXY(args);
      const button = sub === "right-click" ? "right" : (args.str("button") ?? "left");
      const count = sub === "double-click" ? 2 : (args.int("count") ?? 1);
      const nativeArgs = ["mouse", "click", "--button", button, "--count", String(count)];
      if (x !== undefined) nativeArgs.push("--x", String(x));
      if (y !== undefined) nativeArgs.push("--y", String(y));
      if (args.str("modifiers")) nativeArgs.push("--modifiers", args.str("modifiers")!);
      return await callNative(nativeArgs);
    }

    case "down":
    case "up": {
      const { x, y } = extractXY(args);
      const nativeArgs = ["mouse", sub, "--button", args.str("button") ?? "left"];
      if (x !== undefined) nativeArgs.push("--x", String(x));
      if (y !== undefined) nativeArgs.push("--y", String(y));
      return await callNative(nativeArgs);
    }

    case "drag": {
      const fx = args.num("from-x") ?? (args.positionals[1] !== undefined ? Number(args.positionals[1]) : undefined);
      const fy = args.num("from-y") ?? (args.positionals[2] !== undefined ? Number(args.positionals[2]) : undefined);
      const tx = args.num("to-x") ?? (args.positionals[3] !== undefined ? Number(args.positionals[3]) : undefined);
      const ty = args.num("to-y") ?? (args.positionals[4] !== undefined ? Number(args.positionals[4]) : undefined);
      if ([fx, fy, tx, ty].some((n) => n === undefined || !Number.isFinite(n))) {
        throw new DeskError("INVALID_ARGS", "mouse drag requires --from-x --from-y --to-x --to-y (or 4 positional coords)");
      }
      const nativeArgs = [
        "mouse",
        "drag",
        "--from-x",
        String(fx),
        "--from-y",
        String(fy),
        "--to-x",
        String(tx),
        "--to-y",
        String(ty),
        "--button",
        args.str("button") ?? "left",
      ];
      if (args.int("steps") !== undefined) nativeArgs.push("--steps", String(args.int("steps")));
      if (args.int("duration-ms") !== undefined) nativeArgs.push("--duration-ms", String(args.int("duration-ms")));
      return await callNative(nativeArgs);
    }

    case "scroll": {
      const dy = args.int("dy") ?? (args.positionals[1] !== undefined ? Number.parseInt(args.positionals[1], 10) : -300);
      const dx = args.int("dx") ?? 0;
      const nativeArgs = ["mouse", "scroll", "--dx", String(dx), "--dy", String(dy)];
      if (args.num("x") !== undefined && args.num("y") !== undefined) {
        nativeArgs.push("--x", String(args.num("x")), "--y", String(args.num("y")));
      }
      return await callNative(nativeArgs);
    }

    default:
      throw new DeskError("INVALID_ARGS", `Unknown mouse subcommand: ${sub}`);
  }
}
