import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

export interface WebSocketPeer {
	sendJson(value: unknown): void;
	close(): void;
	onClose(listener: () => void): void;
}

const WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function encodeFrame(text: string): Buffer {
	const payload = Buffer.from(text, "utf8");
	if (payload.length < 126) {
		return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
	}
	if (payload.length <= 0xffff) {
		const header = Buffer.alloc(4);
		header[0] = 0x81;
		header[1] = 126;
		header.writeUInt16BE(payload.length, 2);
		return Buffer.concat([header, payload]);
	}
	const header = Buffer.alloc(10);
	header[0] = 0x81;
	header[1] = 127;
	header.writeBigUInt64BE(BigInt(payload.length), 2);
	return Buffer.concat([header, payload]);
}

export function acceptWebSocket(request: IncomingMessage, socket: Duplex): WebSocketPeer | undefined {
	const key = request.headers["sec-websocket-key"];
	if (typeof key !== "string") {
		socket.destroy();
		return undefined;
	}

	const accept = createHash("sha1").update(`${key}${WEBSOCKET_GUID}`).digest("base64");
	socket.write(
		[
			"HTTP/1.1 101 Switching Protocols",
			"Upgrade: websocket",
			"Connection: Upgrade",
			`Sec-WebSocket-Accept: ${accept}`,
			"",
			"",
		].join("\r\n"),
	);

	const closeListeners = new Set<() => void>();
	socket.on("close", () => {
		for (const listener of closeListeners) {
			listener();
		}
	});
	socket.on("error", () => socket.destroy());

	return {
		sendJson(value) {
			if (!socket.destroyed) {
				socket.write(encodeFrame(JSON.stringify(value)));
			}
		},
		close() {
			socket.end();
		},
		onClose(listener) {
			closeListeners.add(listener);
		},
	};
}
