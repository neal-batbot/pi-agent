import { describe, expect, it } from "vitest";
import { tokenize } from "../src/tokenize.js";

describe("tokenize", () => {
	it("lowercases Latin words", () => {
		expect(tokenize("ADC Trigger")).toContain("adc");
		expect(tokenize("ADC Trigger")).toContain("trigger");
	});

	it("keeps an identifier whole and also splits it", () => {
		const tokens = tokenize("ADC_Init");
		expect(tokens).toContain("adc_init");
		expect(tokens).toContain("adc");
		expect(tokens).toContain("init");
	});

	it("splits camelCase so a query for one part still matches", () => {
		const tokens = tokenize("epwmTriggerSource");
		expect(tokens).toContain("epwm");
		expect(tokens).toContain("trigger");
		expect(tokens).toContain("source");
	});

	it("emits overlapping bigrams for Chinese so substring queries match without a segmenter", () => {
		expect(tokenize("电气参数")).toEqual(["电气", "气参", "参数"]);
	});

	it("keeps a single Chinese character as its own token", () => {
		expect(tokenize("电")).toEqual(["电"]);
	});

	it("handles mixed Chinese and English in one string", () => {
		const tokens = tokenize("ADC 采样率");
		expect(tokens).toContain("adc");
		expect(tokens).toContain("采样");
	});

	it("drops punctuation and whitespace", () => {
		expect(tokenize("  , . ; ")).toEqual([]);
	});

	it("keeps digits, which register names depend on", () => {
		expect(tokenize("EPWM1REGS")).toContain("epwm1regs");
	});

	it("lets a Chinese query overlap a Chinese document at the bigram level", () => {
		const document = new Set(tokenize("最大工作电压参数如下"));
		expect(tokenize("工作电压").every((token) => document.has(token))).toBe(true);
	});
});
