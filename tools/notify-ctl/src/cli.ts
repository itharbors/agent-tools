import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { readStdin } from "../../../shared/lib/args.ts";
import { runToolCli } from "../../../shared/lib/cli-runner.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import { dispatchNotification, type NotifyChannel, type NotifyLevel } from "./providers.ts";

const PROFILES_PATH = join(homedir(), ".agent-tools", "notify-profiles.json");

interface SavedProfile {
  channel: NotifyChannel;
  url?: string;
  secret?: string;
  botToken?: string;
  chatId?: string;
}

interface ProfilesStore {
  defaultProfile?: string;
  profiles: Record<string, SavedProfile>;
}

function loadStore(): ProfilesStore {
  if (!existsSync(PROFILES_PATH)) return { profiles: {} };
  try {
    return JSON.parse(readFileSync(PROFILES_PATH, "utf8")) as ProfilesStore;
  } catch {
    return { profiles: {} };
  }
}

function saveStore(store: ProfilesStore): void {
  mkdirSync(dirname(PROFILES_PATH), { recursive: true });
  writeFileSync(PROFILES_PATH, JSON.stringify(store, null, 2), { mode: 0o600 });
}

const HELP = {
  name: "notify-ctl",
  description: "Human-in-the-loop notifications for AI agents across OS desktop, Feishu/Lark, DingTalk, WeCom, Slack, Discord, Telegram, and generic webhooks",
  usage: "notify-ctl <send|profile> [options] [--compact]",
  commands: [
    "send (<message> | --stdin) [--title T] [--level info|success|warn|error] [--channel ...] [--profile name]",
    "profile set <name> --channel <feishu|dingtalk|wecom|slack|discord|telegram|webhook|desktop> [--url ...] [--secret ...]",
    "profile list | default <name> | remove <name>",
  ],
};

export async function main(argv: string[]): Promise<void> {
  await runToolCli(argv, async (args) => {
    const sub = args.positionals[0];
    if (!sub || sub === "help" || (args.bool("help") && args.positionals.length === 0)) {
      return HELP;
    }

    if (sub === "profile") {
      const action = args.positionals[1] ?? "list";
      const store = loadStore();

      if (action === "list") {
        const redacted = Object.fromEntries(
          Object.entries(store.profiles).map(([k, v]) => [
            k,
            {
              channel: v.channel,
              hasUrl: Boolean(v.url),
              hasSecret: Boolean(v.secret),
              chatId: v.chatId,
            },
          ]),
        );
        return { defaultProfile: store.defaultProfile ?? null, profiles: redacted };
      }

      if (action === "set") {
        const name = args.str("name") ?? args.positionals[2];
        const channel = (args.str("channel") ?? "").toLowerCase() as NotifyChannel;
        if (!name || !channel) throw new DeskError("INVALID_ARGS", "profile set requires <name> and --channel");
        store.profiles[name] = {
          channel,
          url: args.str("url"),
          secret: args.str("secret"),
          botToken: args.str("bot-token"),
          chatId: args.str("chat-id"),
        };
        if (!store.defaultProfile || args.bool("default")) {
          store.defaultProfile = name;
        }
        saveStore(store);
        return { saved: name, channel, isDefault: store.defaultProfile === name };
      }

      if (action === "default") {
        const name = args.str("name") ?? args.positionals[2];
        if (!name || !store.profiles[name]) throw new DeskError("NOT_FOUND", `Profile "${name}" not found`);
        store.defaultProfile = name;
        saveStore(store);
        return { defaultProfile: name };
      }

      if (action === "remove") {
        const name = args.str("name") ?? args.positionals[2];
        if (!name || !store.profiles[name]) throw new DeskError("NOT_FOUND", `Profile "${name}" not found`);
        delete store.profiles[name];
        if (store.defaultProfile === name) {
          store.defaultProfile = Object.keys(store.profiles)[0];
        }
        saveStore(store);
        return { removed: name, defaultProfile: store.defaultProfile ?? null };
      }

      throw new DeskError("INVALID_ARGS", "profile supports: list | set | default | remove");
    }

    if (sub === "send") {
      const message = args.bool("stdin") ? await readStdin() : (args.str("message") ?? args.positionals.slice(1).join(" "));
      if (!message.trim()) throw new DeskError("INVALID_ARGS", "notify-ctl send requires a message or --stdin");

      const store = loadStore();
      const profName = args.str("profile") ?? store.defaultProfile;
      const prof = profName ? store.profiles[profName] : undefined;

      const channel = ((args.str("channel") ?? prof?.channel ?? (args.str("url") ? "webhook" : "desktop")).toLowerCase()) as NotifyChannel;
      const title = args.str("title") ?? "Agent Notification";
      const level = ((args.str("level") ?? "info").toLowerCase()) as NotifyLevel;

      return await dispatchNotification({
        channel,
        title,
        message: message.trim(),
        level,
        url:
          args.str("url") ??
          prof?.url ??
          process.env.FEISHU_WEBHOOK_URL ??
          process.env.DINGTALK_WEBHOOK_URL ??
          process.env.WECOM_WEBHOOK_URL ??
          process.env.SLACK_WEBHOOK_URL ??
          process.env.DISCORD_WEBHOOK_URL,
        secret: args.str("secret") ?? prof?.secret ?? process.env.FEISHU_WEBHOOK_SECRET ?? process.env.DINGTALK_WEBHOOK_SECRET,
        botToken: args.str("bot-token") ?? prof?.botToken ?? process.env.TELEGRAM_BOT_TOKEN,
        chatId: args.str("chat-id") ?? prof?.chatId ?? process.env.TELEGRAM_CHAT_ID,
        imagePath: args.str("image"),
      });
    }

    throw new DeskError("INVALID_ARGS", `Unknown notify-ctl subcommand: ${sub}. Run \`notify-ctl help\`.`);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main(process.argv.slice(2));
}
