import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { EventEmitter } from "node:events";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export class SimpleWebSocket extends EventEmitter {
  private readonly socket: Duplex;
  private buffer: Buffer = Buffer.alloc(0);
  private fragOpcode = 0;
  private fragChunks: Buffer[] = [];
  private closed = false;

  constructor(socket: Duplex) {
    super();
    this.socket = socket;

    socket.on("data", (chunk: Buffer) => this.onData(chunk));
    socket.on("close", () => {
      if (!this.closed) {
        this.closed = true;
        this.emit("close", 1006, "");
      }
    });
    socket.on("error", (err) => {
      this.emit("error", err);
    });
  }

  get isOpen(): boolean {
    return !this.closed && !this.socket.destroyed;
  }

  sendText(text: string): void {
    if (!this.isOpen) return;
    this.sendFrame(0x1, Buffer.from(text, "utf8"));
  }

  ping(): void {
    if (!this.isOpen) return;
    this.sendFrame(0x9, Buffer.alloc(0));
  }

  close(code = 1000, reason = ""): void {
    if (this.closed) return;
    this.closed = true;
    const reasonBuf = Buffer.from(reason, "utf8");
    const payload = Buffer.alloc(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    this.sendFrame(0x8, payload);
    this.socket.end();
  }

  private sendFrame(opcode: number, payload: Buffer): void {
    const len = payload.length;
    let header: Buffer;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    this.socket.write(Buffer.concat([header, payload]));
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskBytes = masked ? 4 : 0;
      const frameEnd = offset + maskBytes + payloadLen;
      if (this.buffer.length < frameEnd) return;

      let payload = Buffer.from(this.buffer.subarray(offset + maskBytes, frameEnd));
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i & 3];
        }
      }
      this.buffer = this.buffer.subarray(frameEnd);

      this.handleFrame(fin, opcode, payload);
    }
  }

  private handleFrame(fin: boolean, opcode: number, payload: Buffer): void {
    if (opcode === 0x8) {
      // Close frame
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
      const reason = payload.length > 2 ? payload.subarray(2).toString("utf8") : "";
      if (!this.closed) {
        this.closed = true;
        this.sendFrame(0x8, payload.subarray(0, 2));
        this.socket.end();
        this.emit("close", code, reason);
      }
      return;
    }
    if (opcode === 0x9) {
      // Ping -> Pong
      this.sendFrame(0xa, payload);
      return;
    }
    if (opcode === 0xa) {
      // Pong
      this.emit("pong");
      return;
    }

    if (opcode !== 0x0) {
      this.fragOpcode = opcode;
      this.fragChunks = [payload];
    } else {
      this.fragChunks.push(payload);
    }

    if (fin) {
      const full = Buffer.concat(this.fragChunks);
      const op = this.fragOpcode;
      this.fragChunks = [];
      this.fragOpcode = 0;
      if (op === 0x1) {
        this.emit("message", full.toString("utf8"));
      } else if (op === 0x2) {
        this.emit("message", full);
      }
    }
  }
}

export function upgradeWebSocket(req: IncomingMessage, socket: Duplex, head: Buffer): SimpleWebSocket | null {
  const key = req.headers["sec-websocket-key"];
  if (!key || typeof key !== "string") {
    socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
    socket.destroy();
    return null;
  }
  const accept = createHash("sha1")
    .update(key + WS_GUID)
    .digest("base64");
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "\r\n",
    ].join("\r\n"),
  );
  const ws = new SimpleWebSocket(socket);
  if (head.length > 0) {
    socket.emit("data", head);
  }
  return ws;
}
