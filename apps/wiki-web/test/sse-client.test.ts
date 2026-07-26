import type { WikiRunEvent } from "@wiki-platform/contracts";
import { describe, expect, it, vi } from "vitest";
import { RunStream } from "../src/client/sse-client.js";

const AT = "2026-07-25T00:00:00.000Z";

function delta(seq: number): WikiRunEvent {
	return { type: "text_delta", runId: "r1", seq, delta: `d${seq}`, at: AT };
}

const runEnd: WikiRunEvent = {
	type: "run_end",
	runId: "r1",
	seq: 9,
	outcome: "completed",
	usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0, durationMs: 0 },
	at: AT,
};

/** A minimal EventSource stand-in that lets a test drive the wire. */
class FakeEventSource {
	static instances: FakeEventSource[] = [];
	onmessage: ((event: MessageEvent<string>) => void) | null = null;
	onerror: ((event: Event) => void) | null = null;
	closed = false;
	private readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();

	constructor(readonly url: string) {
		FakeEventSource.instances.push(this);
	}

	addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
	}

	close(): void {
		this.closed = true;
	}

	emit(event: WikiRunEvent): void {
		const message = { data: JSON.stringify(event) } as MessageEvent<string>;
		for (const listener of this.listeners.get(event.type) ?? []) {
			listener(message);
		}
	}

	emitRaw(data: string, type = "text_delta"): void {
		for (const listener of this.listeners.get(type) ?? []) {
			listener({ data } as MessageEvent<string>);
		}
	}

	fail(): void {
		this.onerror?.(new Event("error"));
	}
}

function createStream(overrides: Partial<ConstructorParameters<typeof RunStream>[0]> = {}) {
	FakeEventSource.instances = [];
	const received: WikiRunEvent[] = [];
	const closes: string[] = [];
	const stream = new RunStream({
		runId: "r1",
		urlFor: (runId, lastEventId) => `/api/runs/${runId}/events?lastEventId=${lastEventId}`,
		onEvent: (event) => received.push(event),
		onClose: (reason) => closes.push(reason),
		eventSourceFactory: (url) => new FakeEventSource(url) as unknown as EventSource,
		...overrides,
	});
	return { stream, received, closes, sources: FakeEventSource.instances };
}

describe("RunStream", () => {
	it("opens with the sequence number it has applied so far", () => {
		const { sources } = createStream();
		expect(sources[0].url).toBe("/api/runs/r1/events?lastEventId=-1");
	});

	it("delivers named events, which onmessage alone would miss", () => {
		const { received, sources } = createStream();
		sources[0].emit(delta(0));
		expect(received).toHaveLength(1);
	});

	it("ignores an event it has already applied", () => {
		const { received, sources } = createStream();
		sources[0].emit(delta(3));
		sources[0].emit(delta(3));
		sources[0].emit(delta(2));
		expect(received.map((event) => event.seq)).toEqual([3]);
	});

	it("ignores a payload that is not a run event", () => {
		const { received, sources } = createStream();
		sources[0].emitRaw('{"type":"thinking_delta","runId":"r1","seq":0,"at":"x"}');
		sources[0].emitRaw("not json");
		expect(received).toEqual([]);
	});

	it("closes itself when the run ends", () => {
		const { sources, closes, stream } = createStream();
		sources[0].emit(runEnd);
		expect(sources[0].closed).toBe(true);
		expect(closes).toEqual(["completed"]);
		expect(stream.lastSeq).toBe(9);
	});

	it("reports an aborted run distinctly from a completed one", () => {
		const { sources, closes } = createStream();
		sources[0].emit({ ...runEnd, outcome: "aborted" });
		expect(closes).toEqual(["aborted"]);
	});

	it("reconnects from the last applied sequence number, not from zero", async () => {
		vi.useFakeTimers();
		const { sources } = createStream();
		sources[0].emit(delta(4));
		sources[0].fail();
		await vi.advanceTimersByTimeAsync(300);
		expect(sources[1].url).toBe("/api/runs/r1/events?lastEventId=4");
		vi.useRealTimers();
	});

	it("gives up after the reconnect budget and says so", async () => {
		vi.useFakeTimers();
		const { sources, closes } = createStream({ maxReconnects: 2 });
		sources[0].fail();
		await vi.advanceTimersByTimeAsync(300);
		sources[1].fail();
		await vi.advanceTimersByTimeAsync(700);
		sources[2].fail();
		expect(closes).toEqual(["failed"]);
		vi.useRealTimers();
	});

	it("stops reconnecting once closed by the caller", async () => {
		vi.useFakeTimers();
		const { stream, sources } = createStream();
		stream.close();
		sources[0].fail();
		await vi.advanceTimersByTimeAsync(1000);
		expect(sources).toHaveLength(1);
		vi.useRealTimers();
	});
});
