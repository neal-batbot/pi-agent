/**
 * File-based Pi Extension entry point.
 *
 * This is what makes the pack a real Pi Package: `pi install <path>` discovers
 * this file through the `pi.extensions` field in package.json, and the tools
 * appear in a plain `pi` session with no platform involved. Useful for evaluating
 * the pack against the corpus without booting the control plane.
 *
 * In production the platform does *not* use this path — `KnowledgeSessionRuntime`
 * injects `createMcuDspExtensionFactory` in-process so the host, budgets and
 * citation sink are wired to a specific Knowledge Session. Both routes register
 * the same tools and share the same `evaluateToolCall` gate.
 *
 * Configuration comes from the environment because a discovered extension has no
 * other channel:
 *
 *   WIKI_RETRIEVAL_URL    default http://127.0.0.1:8611
 *   WIKI_RETRIEVAL_TOKEN  required
 *   WIKI_CORPUS_REVISION  required — the revision this session is pinned to
 *   WIKI_SPACE_ID         default "local"
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { DEFAULT_TOOL_CALL_BUDGET, DEFAULT_TURN_DEADLINE_MS, newId, nowIso } from "@wiki-platform/contracts";
import { RetrievalClient } from "@wiki-platform/retrieval-client";
import { createMcuDspExtensionFactory, type PackHost, type SignalDraft } from "../src/index.js";

export default function (pi: ExtensionAPI): void {
	const token = process.env.WIKI_RETRIEVAL_TOKEN;
	const corpusRevision = process.env.WIKI_CORPUS_REVISION;
	if (!token || !corpusRevision) {
		throw new Error("WIKI_RETRIEVAL_TOKEN and WIKI_CORPUS_REVISION must be set to load the NOVOSENSE MCU/DSP pack");
	}

	let target: import("@wiki-platform/contracts").TargetContext | undefined;
	const signals: SignalDraft[] = [];

	const host: PackHost = {
		knowledgeSpaceId: process.env.WIKI_SPACE_ID ?? "local",
		corpusRevision,
		retrieval: new RetrievalClient({
			baseUrl: process.env.WIKI_RETRIEVAL_URL ?? "http://127.0.0.1:8611",
			token,
			pinnedCorpusRevision: corpusRevision,
		}),
		// Standalone mode has no Published Wiki; the tools report that honestly
		// rather than pretending the Wiki is empty of relevant content.
		wiki: {
			search: () => [],
			readPage: () => Promise.reject(new Error("No Published Wiki is attached to this standalone session")),
			writePage: () => Promise.reject(new Error("No Published Wiki is attached to this standalone session")),
		},
		getTarget: () => target,
		setTarget: (next) => {
			target = next;
		},
		recordCitation: () => {},
		recordSignal: (draft) => {
			signals.push(draft);
		},
		newId: () => newId(),
		now: () => nowIso(),
	};

	// A standalone session has no scheduler, so the budget is per-session rather
	// than per-turn. The bounds are the same ones the platform enforces.
	const startedAt = Date.now();
	let toolCalls = 0;

	createMcuDspExtensionFactory({
		host,
		budget: {
			toolCallsUsed: () => toolCalls,
			toolCallBudget: () => DEFAULT_TOOL_CALL_BUDGET,
			remainingMs: () => Math.max(0, DEFAULT_TURN_DEADLINE_MS - (Date.now() - startedAt)),
			consume: () => {
				toolCalls += 1;
			},
		},
	})(pi);

	pi.on("turn_start", () => {
		toolCalls = 0;
		return undefined;
	});
}
