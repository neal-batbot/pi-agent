import { describe, expect, it } from "vitest";
import { idTimestamp, isId, newId, nowIso } from "../src/ids.js";
import { decodeSseData, formatSseEvent, parseLastEventId } from "../src/sse.js";
import { runEventSequenceFixture } from "./fixtures.js";

describe("identifiers", () => {
	it("generates well-formed UUIDv7 values", () => {
		expect(isId(newId())).toBe(true);
	});

	it("encodes the supplied timestamp", () => {
		const at = Date.parse("2026-07-25T02:15:00.000Z");
		expect(idTimestamp(newId(at))).toBe(at);
	});

	it("sorts lexicographically in creation order", () => {
		const earlier = newId(Date.parse("2026-07-25T02:15:00.000Z"));
		const later = newId(Date.parse("2026-07-25T02:15:01.000Z"));
		expect(earlier < later).toBe(true);
	});

	it("rejects a UUIDv4", () => {
		expect(isId("f47ac10b-58cc-4372-a567-0e02b2c3d479")).toBe(false);
	});

	it("formats timestamps as ISO-8601 UTC", () => {
		expect(nowIso(Date.parse("2026-07-25T02:15:00.000Z"))).toBe("2026-07-25T02:15:00.000Z");
	});
});

describe("SSE framing", () => {
	it("emits id, event and single-line data", () => {
		const frame = formatSseEvent(runEventSequenceFixture[0]);
		expect(frame.startsWith("id: 0\nevent: run_start\ndata: {")).toBe(true);
		expect(frame.endsWith("\n\n")).toBe(true);
		expect(frame.split("\n").filter((line) => line.startsWith("data: "))).toHaveLength(1);
	});

	it("round-trips every event in the reference sequence", () => {
		for (const event of runEventSequenceFixture) {
			const data = formatSseEvent(event).split("\ndata: ")[1].replace(/\n\n$/, "");
			expect(decodeSseData(data)).toEqual(event);
		}
	});

	it("ignores a payload that is not a run event", () => {
		expect(decodeSseData('{"type":"thinking_delta"}')).toBeUndefined();
		expect(decodeSseData("not json")).toBeUndefined();
	});

	it("resumes after the reported sequence number", () => {
		expect(parseLastEventId("3")).toBe(3);
		expect(parseLastEventId(["3"])).toBe(3);
	});

	it("replays from the beginning when the header is missing or malformed", () => {
		expect(parseLastEventId(undefined)).toBe(-1);
		expect(parseLastEventId("abc")).toBe(-1);
		expect(parseLastEventId("-5")).toBe(-1);
	});
});
