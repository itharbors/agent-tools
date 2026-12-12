import { parseCliArgs, type ParsedCliArgs } from "./args.ts";
import { printError, printOk } from "./output.ts";

export async function runToolCli(
  argv: string[],
  handler: (args: ParsedCliArgs) => Promise<unknown>,
): Promise<void> {
  const args = parseCliArgs(argv);
  const compact = args.bool("compact");
  try {
    const result = await handler(args);
    if (result !== undefined) {
      printOk(result, compact);
    }
  } catch (err) {
    printError(err, compact);
    process.exitCode = 1;
  }
}
