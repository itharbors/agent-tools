import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { execCmd, runOsascript } from "../../../shared/lib/exec.ts";
import { DeskError } from "../../../shared/lib/output.ts";
import { currentPlatform } from "../../../shared/lib/platform.ts";

export type NotifyChannel = "desktop" | "feishu" | "lark" | "dingtalk" | "wecom" | "slack" | "discord" | "telegram" | "webhook";
export type NotifyLevel = "info" | "success" | "warn" | "error";

export interface SendNotifyInput {
  channel: NotifyChannel;
  title: string;
  message: string;
  level: NotifyLevel;
  url?: string;
  secret?: string;
  botToken?: string;
  chatId?: string;
  imagePath?: string;
}

export function computeFeishuSign(timestampSec: number, secret: string): string {
  const stringToSign = `${timestampSec}\n${secret}`;
  return createHmac("sha256", stringToSign).update("").digest("base64");
}

export function computeDingTalkSignedUrl(baseUrl: string, timestampMs: number, secret: string): string {
  const stringToSign = `${timestampMs}\n${secret}`;
  const sign = encodeURIComponent(createHmac("sha256", secret).update(stringToSign).digest("base64"));
  const sep = baseUrl.includes("?") ? "&" : "?";
  return `${baseUrl}${sep}timestamp=${timestampMs}&sign=${sign}`;
}

function checkDelivery(channel: NotifyChannel, response: unknown): void {
  const data = (response ?? {}) as Record<string, unknown>;
  let accepted = true;
  switch (channel) {
    case "wecom":
    case "dingtalk":
      accepted = String(data.errcode) === "0";
      break;
    case "feishu":
    case "lark":
      accepted = String(data.code ?? data.StatusCode ?? data.errcode) === "0";
      break;
    case "telegram":
      accepted = data.ok === true;
      break;
    case "slack":
      accepted = response === "ok" || data.ok === true;
      break;
  }
  if (!accepted) {
    throw new DeskError("WEBHOOK_REJECTED", `${channel} did not confirm delivery`, { response });
  }
}

async function postJson(channel: NotifyChannel, url: string, payload: unknown): Promise<{ status: number; response: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {}
    if (!res.ok) {
      throw new DeskError("WEBHOOK_HTTP_ERROR", `Webhook returned HTTP ${res.status}`, { response: parsed });
    }
    checkDelivery(channel, parsed);
    return { status: res.status, response: parsed };
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchNotification(input: SendNotifyInput): Promise<Record<string, unknown>> {
  const { channel, title, message, level } = input;

  if (channel === "desktop") {
    const platform = currentPlatform();
    if (platform === "darwin") {
      await runOsascript(`display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`, "AppleScript");
    } else if (platform === "win32") {
      const ps = `Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; $n = New-Object System.Windows.Forms.NotifyIcon; $n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true; $n.ShowBalloonTip(3000, ${JSON.stringify(title)}, ${JSON.stringify(message)}, [System.Windows.Forms.ToolTipIcon]::Info); Start-Sleep -Milliseconds 500; $n.Dispose()`;
      const res = await execCmd("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps]);
      if (res.code !== 0) throw new DeskError("NOTIFY_ERROR", res.stderr.trim() || "PowerShell notification failed");
    } else {
      const urgency = level === "error" ? "critical" : "normal";
      const res = await execCmd("notify-send", ["-u", urgency, title, message]);
      if (res.code !== 0) throw new DeskError("NOTIFY_ERROR", res.stderr.trim() || "notify-send failed");
    }
    return { sent: true, channel: "desktop", platform };
  }

  if (channel === "feishu" || channel === "lark") {
    if (!input.url) throw new DeskError("MISSING_URL", `${channel} requires --url (or FEISHU_WEBHOOK_URL)`);
    const colorMap: Record<NotifyLevel, string> = {
      info: "blue",
      success: "green",
      warn: "orange",
      error: "red",
    };
    const payload: Record<string, unknown> = {
      msg_type: "interactive",
      card: {
        header: {
          template: colorMap[level] ?? "blue",
          title: { tag: "plain_text", content: title },
        },
        elements: [{ tag: "markdown", content: message }],
      },
    };
    if (input.secret) {
      const ts = Math.floor(Date.now() / 1000);
      payload.timestamp = String(ts);
      payload.sign = computeFeishuSign(ts, input.secret);
    }
    const res = await postJson(channel, input.url, payload);
    return { sent: true, channel, ...res };
  }

  if (channel === "dingtalk") {
    if (!input.url) throw new DeskError("MISSING_URL", "dingtalk requires --url (or DINGTALK_WEBHOOK_URL)");
    const targetUrl = input.secret ? computeDingTalkSignedUrl(input.url, Date.now(), input.secret) : input.url;
    const payload = {
      msgtype: "markdown",
      markdown: {
        title,
        text: `### ${title}\n\n${message}`,
      },
    };
    const res = await postJson(channel, targetUrl, payload);
    return { sent: true, channel, ...res };
  }

  if (channel === "wecom") {
    if (!input.url) throw new DeskError("MISSING_URL", "wecom requires --url (or WECOM_WEBHOOK_URL)");
    const payload = {
      msgtype: "markdown",
      markdown: {
        content: `**${title}**\n${message}`,
      },
    };
    const res = await postJson(channel, input.url, payload);
    return { sent: true, channel, ...res };
  }

  if (channel === "slack") {
    if (!input.url) throw new DeskError("MISSING_URL", "slack requires --url (or SLACK_WEBHOOK_URL)");
    const res = await postJson(channel, input.url, { text: `*${title}*\n${message}` });
    return { sent: true, channel, ...res };
  }

  if (channel === "discord") {
    if (!input.url) throw new DeskError("MISSING_URL", "discord requires --url (or DISCORD_WEBHOOK_URL)");
    const colors: Record<NotifyLevel, number> = {
      info: 0x38bdf8,
      success: 0x10b981,
      warn: 0xf59e0b,
      error: 0xef4444,
    };
    const res = await postJson(channel, input.url, {
      embeds: [{ title, description: message, color: colors[level] ?? 0x38bdf8 }],
    });
    return { sent: true, channel, ...res };
  }

  if (channel === "telegram") {
    if (!input.botToken || !input.chatId) {
      throw new DeskError("MISSING_TELEGRAM_CONFIG", "telegram requires --bot-token and --chat-id");
    }
    const caption = `*${title}*\n${message}`;
    if (input.imagePath) {
      if (!existsSync(input.imagePath)) throw new DeskError("FILE_NOT_FOUND", `Image not found: ${input.imagePath}`);
      const form = new FormData();
      form.append("chat_id", input.chatId);
      form.append("caption", caption);
      const bytes = readFileSync(input.imagePath);
      form.append("photo", new Blob([bytes]), basename(input.imagePath));
      const res = await fetch(`https://api.telegram.org/bot${input.botToken}/sendPhoto`, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(15_000),
      });
      const json = await res.json();
      if (!res.ok) throw new DeskError("TELEGRAM_ERROR", `Telegram HTTP ${res.status}`, json);
      checkDelivery(channel, json);
      return { sent: true, channel: "telegram", withImage: true, response: json };
    }
    const res = await postJson(channel, `https://api.telegram.org/bot${input.botToken}/sendMessage`, {
      chat_id: input.chatId,
      text: caption,
      parse_mode: "Markdown",
    });
    return { sent: true, channel: "telegram", ...res };
  }

  if (channel === "webhook") {
    if (!input.url) throw new DeskError("MISSING_URL", "webhook requires --url");
    const res = await postJson(channel, input.url, {
      title,
      message,
      level,
      timestamp: new Date().toISOString(),
    });
    return { sent: true, channel: "webhook", ...res };
  }

  throw new DeskError("INVALID_CHANNEL", `Unsupported channel: ${channel}`);
}
