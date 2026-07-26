import { describe, expect, it } from "vitest";
import type { SessionSummary } from "../src/client/api.js";
import { presentSessions, relativeSessionTime } from "../src/client/session-presentation.js";

const NOW = new Date("2026-07-26T12:00:00.000Z");

function session(id: string, title: string, updatedAt: string): SessionSummary {
	return { id, title, updatedAt, createdAt: updatedAt, corpusRevision: "sha256:test" };
}

describe("session presentation", () => {
	it("filters, sorts, and groups sessions by their last update", () => {
		const grouped = presentSessions(
			[
				session("older", "ADC 校准", "2026-07-18T12:00:00.000Z"),
				session("today-earlier", "PWM 配置", "2026-07-26T09:00:00.000Z"),
				session("today-later", "PWM 死区", "2026-07-26T11:00:00.000Z"),
			],
			"pwm",
			NOW,
		);

		expect(grouped).toEqual([
			{
				label: "今天",
				sessions: [
					expect.objectContaining({ id: "today-later" }),
					expect.objectContaining({ id: "today-earlier" }),
				],
			},
		]);
	});

	it("keeps empty search results explicit and formats relative time", () => {
		expect(presentSessions([session("adc", "ADC 校准", "2026-07-26T11:00:00.000Z")], "pwm", NOW)).toEqual([]);
		expect(relativeSessionTime("2026-07-26T11:55:00.000Z", NOW)).toBe("5 分钟前");
		expect(relativeSessionTime("2026-07-25T10:00:00.000Z", NOW)).toBe("1 天前");
	});
});
