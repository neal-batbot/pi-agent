// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlatformApi, ProposalChangeView, ProposalSummary } from "../src/client/api.js";
import { ReviewWorkspace } from "../src/client/components/review-view.js";

afterEach(() => {
	document.body.replaceChildren();
});

const PROPOSAL: ProposalSummary = {
	id: "p1",
	title: "TZ trip zones",
	rationale: "run r-1",
	status: "pending_review",
	corpusRevision: "sha256:c",
	createdAt: "2026-07-26T00:00:00.000Z",
	pageCount: 1,
};

const CHANGE: ProposalChangeView = {
	id: "c1",
	pageId: "concept/tz-trip",
	kind: "create",
	template: "concept",
	draft: {
		title: "TZ trip zones",
		template: "concept",
		sources: ["/corpus/manual.md:1-2"],
		body: "## Overview\n\nTrip zones latch faults.",
	},
	previousBody: null,
};

describe("review workspace", () => {
	it("lists pending proposals, previews the pages and publishes on approval", async () => {
		const approveProposal = vi.fn(async () => ({ published: true, committedPageIds: ["concept/tz-trip"] }));
		const onDecided = vi.fn();
		const view = new ReviewWorkspace();
		view.api = {
			listProposals: async () => ({ proposals: [PROPOSAL] }),
			getProposal: async () => ({ proposal: PROPOSAL, changes: [CHANGE] }),
			approveProposal,
		} as unknown as PlatformApi;
		view.onDecided = onDecided;
		document.body.append(view);
		await vi.waitFor(() => expect(view.querySelector(".review-item")).not.toBeNull());

		view.querySelector<HTMLButtonElement>(".review-item")?.click();
		await vi.waitFor(() => expect(view.textContent).toContain("Trip zones latch faults"));
		expect(view.querySelector(".review-kind.create")?.textContent).toBe("新增");

		const publish = [...view.querySelectorAll<HTMLButtonElement>("button")].find(
			(button) => button.textContent === "批准并发布",
		);
		publish?.click();
		await vi.waitFor(() => expect(approveProposal).toHaveBeenCalledWith("p1"));
		await vi.waitFor(() => expect(view.textContent).toContain("已发布 1 页"));
		expect(onDecided).toHaveBeenCalled();
	});

	it("rejects with a comment and reports the wiki untouched", async () => {
		const rejectProposal = vi.fn(async () => ({ rejected: true }));
		const view = new ReviewWorkspace();
		view.api = {
			listProposals: async () => ({ proposals: [PROPOSAL] }),
			getProposal: async () => ({ proposal: PROPOSAL, changes: [CHANGE] }),
			rejectProposal,
		} as unknown as PlatformApi;
		document.body.append(view);
		await vi.waitFor(() => expect(view.querySelector(".review-item")).not.toBeNull());
		view.querySelector<HTMLButtonElement>(".review-item")?.click();
		await vi.waitFor(() => expect(view.querySelector(".review-reject-comment")).not.toBeNull());

		const comment = view.querySelector<HTMLInputElement>(".review-reject-comment");
		if (comment) {
			comment.value = "来源不足";
			comment.dispatchEvent(new Event("input", { bubbles: true }));
		}
		[...view.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "驳回")?.click();

		await vi.waitFor(() => expect(rejectProposal).toHaveBeenCalledWith("p1", "来源不足"));
		await vi.waitFor(() => expect(view.textContent).toContain("知识库未改动"));
	});
});
