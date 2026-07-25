import type { WikiRunEvent } from "@wiki-platform/contracts";
import { describe, expect, it } from "vitest";
import { RunEventBus, SseStream } from "../src/server/sse.js";
import { CapturedResponse } from "./fixtures.js";

function event(seq: number, delta = `chunk-${seq}`): WikiRunEvent {
	return { type: "text_delta", runId: "run-1", seq, delta, at: "2026-07-25T00:00:00.000Z" };
}

const runEnd: WikiRunEvent = {
	type: "run_end",
	runId: "run-1",
	seq: 99,
	outcome: "completed",
	usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0, durationMs: 0 },
	at: "2026-07-25T00:00:00.000Z",
};

describe("SseStream", () => {
	it("opens with the SSE content type and no buffering", () => {
		const response = new CapturedResponse();
		new SseStream({ response: response as never, replay: [] });
		expect(response.headers["content-type"]).toBe("text/event-stream; charset=utf-8");
		expect(response.headers["x-accel-buffering"]).toBe("no");
	});

	it("replays the whole log for a fresh client", () => {
		const response = new CapturedResponse();
		new SseStream({ response: response as never, replay: [event(0), event(1), event(2)] });
		expect(response.sseFrames.map((frame) => frame.id)).toEqual([0, 1, 2]);
	});

	it("resumes strictly after Last-Event-ID, with no gap and no duplicate", () => {
		const response = new CapturedResponse();
		const stream = new SseStream({
			response: response as never,
			lastEventIdHeader: "1",
			replay: [event(0), event(1), event(2)],
		});
		stream.write(event(3));
		expect(response.sseFrames.map((frame) => frame.id)).toEqual([2, 3]);
	});

	it("replays everything when Last-Event-ID is malformed, rather than losing the transcript", () => {
		const response = new CapturedResponse();
		new SseStream({ response: response as never, lastEventIdHeader: "not-a-number", replay: [event(0), event(1)] });
		expect(response.sseFrames.map((frame) => frame.id)).toEqual([0, 1]);
	});

	it("drops an out-of-order event it has already sent", () => {
		const response = new CapturedResponse();
		const stream = new SseStream({ response: response as never, replay: [] });
		stream.write(event(5));
		stream.write(event(3));
		expect(response.sseFrames.map((frame) => frame.id)).toEqual([5]);
	});

	it("carries the event type and a decodable payload", () => {
		const response = new CapturedResponse();
		const stream = new SseStream({ response: response as never, replay: [] });
		stream.write(event(0, "hello"));
		const [frame] = response.sseFrames;
		expect(frame.event).toBe("text_delta");
		expect(frame.data).toMatchObject({ type: "text_delta", delta: "hello" });
	});

	it("writes nothing after close", () => {
		const response = new CapturedResponse();
		const stream = new SseStream({ response: response as never, replay: [] });
		stream.close();
		stream.write(event(0));
		expect(response.sseFrames).toEqual([]);
		expect(response.ended).toBe(true);
	});

	it("is idempotent on close", () => {
		const response = new CapturedResponse();
		const stream = new SseStream({ response: response as never, replay: [] });
		stream.close();
		stream.close();
		expect(stream.isClosed).toBe(true);
	});

	it("closes when the client disconnects", () => {
		const response = new CapturedResponse();
		const stream = new SseStream({ response: response as never, replay: [] });
		response.emit("close");
		expect(stream.isClosed).toBe(true);
	});
});

describe("RunEventBus", () => {
	it("delivers only to subscribers of that run", () => {
		const bus = new RunEventBus();
		const first: WikiRunEvent[] = [];
		const second: WikiRunEvent[] = [];
		bus.subscribe("run-1", (received) => first.push(received));
		bus.subscribe("run-2", (received) => second.push(received));

		bus.publish(event(0));
		expect(first).toHaveLength(1);
		expect(second).toHaveLength(0);
	});

	it("supports several watchers of one run", () => {
		const bus = new RunEventBus();
		let count = 0;
		bus.subscribe("run-1", () => count++);
		bus.subscribe("run-1", () => count++);
		bus.publish(event(0));
		expect(count).toBe(2);
	});

	it("stops delivering after unsubscribe", () => {
		const bus = new RunEventBus();
		const received: WikiRunEvent[] = [];
		const unsubscribe = bus.subscribe("run-1", (value) => received.push(value));
		unsubscribe();
		bus.publish(event(0));
		expect(received).toEqual([]);
		expect(bus.subscriberCount("run-1")).toBe(0);
	});

	it("drops every watcher when the run closes", () => {
		const bus = new RunEventBus();
		bus.subscribe("run-1", () => undefined);
		bus.closeRun("run-1");
		expect(bus.subscriberCount("run-1")).toBe(0);
	});

	it("publishing to a run nobody watches is harmless", () => {
		expect(() => new RunEventBus().publish(event(0))).not.toThrow();
	});
});

describe("stream plus bus", () => {
	it("hands a mid-run reconnect exactly the events it missed", () => {
		const bus = new RunEventBus();
		const log = [event(0), event(1), event(2)];

		const response = new CapturedResponse();
		const stream = new SseStream({ response: response as never, lastEventIdHeader: "0", replay: log });
		bus.subscribe("run-1", (received) => {
			stream.write(received);
			if (received.type === "run_end") {
				stream.close();
			}
		});

		bus.publish(event(3));
		bus.publish(runEnd);

		expect(response.sseFrames.map((frame) => frame.id)).toEqual([1, 2, 3, 99]);
		expect(stream.isClosed).toBe(true);
	});
});
