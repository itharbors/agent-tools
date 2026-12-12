import { runToolCli } from "../../../shared/lib/cli-runner.ts";
import { handleChromeCommand } from "./index.ts";

export async function main(argv: string[]): Promise<void> {
  await runToolCli(argv, handleChromeCommand);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(process.argv.slice(2));
}
