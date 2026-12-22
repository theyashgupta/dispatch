import { randomBytes, createHash } from "node:crypto";
import { request } from "node:http";
import { decodeFrames, encodeFrame, failure } from "./utils/index.js";
import type { CodexFailure } from "./utils/index.js";

interface Socket {
  send: (text: string) => void;
  close: () => void;
}
export function connectSocket(
  socketPath: string,
  onText: (text: string) => void,
  onEnd: (error: CodexFailure) => void,
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString("base64");
    const accept = createHash("sha1")
      .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");
    const req = request({
      socketPath,
      agent: false,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Key": key,
        "Sec-WebSocket-Version": "13",
      },
    });
    const failed = () =>
      reject(failure("transport", "connect", "Cannot connect to Codex."));
    req.on("error", failed);
    req.setTimeout(10000, () => req.destroy(new Error("Connection timeout")));
    req.on("response", (response) => {
      response.destroy();
      failed();
    });
    req.on("upgrade", (response, stream, head) => {
      if (
        response.statusCode !== 101 ||
        response.headers["sec-websocket-accept"] !== accept
      ) {
        stream.destroy();
        failed();
        return;
      }
      req.setTimeout(0);
      const read = decodeFrames(false);
      let closed = false;
      function end() {
        if (closed) return;
        closed = true;
        stream.destroy();
        onEnd(
          failure("transport", "socket-end", "The Codex connection ended."),
        );
      }
      function write(op: number, data: Buffer) {
        if (closed || stream.destroyed)
          throw failure("transport", "closed", "The socket is closed.");
        stream.write(encodeFrame(op, data, randomBytes(4)));
      }
      function receive(chunk: Buffer) {
        if (closed) return;
        try {
          for (const frame of read(chunk)) {
            if (frame.opcode === 8) {
              write(8, frame.payload);
              stream.end();
              end();
              return;
            }
            if (frame.opcode === 9) write(10, frame.payload);
            if (frame.opcode === 1) onText(frame.payload.toString());
            if (closed) return;
          }
        } catch {
          end();
        }
      }
      stream
        .on("error", end)
        .on("close", end)
        .on("end", end)
        .on("data", receive);
      resolve({
        send: (text) => write(1, Buffer.from(text)),
        close() {
          if (closed) return;
          closed = true;
          stream.end(encodeFrame(8, Buffer.alloc(0), randomBytes(4)));
          stream.resume();
        },
      });
      if (head.length) receive(head);
    });
    req.end();
  });
}
