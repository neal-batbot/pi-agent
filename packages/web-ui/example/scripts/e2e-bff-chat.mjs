/**
 * Smoke-test Dify BFF streaming without opening a browser.
 *
 * Usage (from packages/web-ui/example):
 *   npm run e2e:bff
 *   npm run e2e:bff -- "your prompt"
 *
 * Avoids broken localhost routing via HTTP proxies (curl/NODE often honor HTTP_PROXY).
 */
process.env.NO_PROXY = ["127.0.0.1", "localhost", ...(process.env.NO_PROXY?.split(",") ?? []).filter(Boolean)].join(",");

const query = process.argv[2] ?? "Reply with exactly one word: OK";

const url = "http://127.0.0.1:3001/api/chat";
const body = JSON.stringify({
	query,
	user: "e2e-bff-script",
	conversation_id: "",
	inputs: {},
});

const res = await fetch(url, {
	method: "POST",
	headers: { "Content-Type": "application/json" },
	body,
});

console.log("HTTP", res.status, res.statusText);
if (!res.ok) {
	console.log(await res.text());
	process.exit(1);
}

const reader = res.body?.getReader();
if (!reader) {
	console.error("No response body");
	process.exit(1);
}

const decoder = new TextDecoder();
let buffer = "";
let messageChunks = 0;
let sawEnd = false;

while (true) {
	const { done, value } = await reader.read();
	if (done) break;
	buffer += decoder.decode(value, { stream: true });
	const parts = buffer.split("\n\n");
	buffer = parts.pop() ?? "";
	for (const raw of parts) {
		const lines = raw.split("\n").filter((l) => l.startsWith("data:"));
		if (lines.length === 0) continue;
		const jsonText = lines.map((l) => l.slice(5).trim()).join("\n");
		let data;
		try {
			data = JSON.parse(jsonText);
		} catch {
			console.log("skip non-json chunk");
			continue;
		}
		const ev = data.event;
		const preview =
			typeof data.answer === "string" ? JSON.stringify(data.answer.slice(0, 120)) : "";
		console.log("sse:", ev, preview);
		if (ev === "message") messageChunks += 1;
		if (ev === "message_end") sawEnd = true;
		if (ev === "error") {
			console.error("stream error:", data.message ?? data);
			process.exit(1);
		}
	}
}

if (!sawEnd) {
	console.error("No message_end received");
	process.exit(1);
}
if (messageChunks === 0) {
	console.error("No message chunks received (check Agent/chatflow events vs BFF filter)");
	process.exit(1);
}

console.log("PASS:", messageChunks, "message chunk(s)");
process.exit(0);
