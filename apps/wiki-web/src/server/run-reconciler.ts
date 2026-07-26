import { EMPTY_RUN_USAGE, nowIso } from "@wiki-platform/contracts";
import { collectAnswerText } from "./agent-host.js";
import { logEvent } from "./log.js";
import type { PlatformStore } from "./store.js";

/**
 * Closes out runs the previous process left mid-flight.
 *
 * A run lives in process memory while it executes; a restart therefore strands
 * its row at `status='running'` with no terminal event in the log. Without this
 * pass, a reconnecting SSE client replays the partial log and then waits forever
 * for a `run_end` that no one will ever write.
 *
 * The pass writes the missing `run_error` + `run_end` into the durable log,
 * salvages whatever answer text had streamed into a stored message, and marks
 * the run failed. It runs before the server accepts connections, so no client
 * can observe the half-reconciled state.
 */
export async function reconcileInterruptedRuns(store: PlatformStore): Promise<number> {
	const interrupted = await store.listInterruptedRuns();

	for (const run of interrupted) {
		const events = await store.listRunEvents(run.id);
		const alreadyEnded = events.some((event) => event.type === "run_end");
		const at = nowIso();

		if (!alreadyEnded) {
			const seq = await store.nextRunEventSeq(run.id);
			await store.appendRunEvent({
				type: "run_error",
				runId: run.id,
				seq,
				error: { code: "INVALID_REQUEST", message: "服务在回答过程中重启，这一轮已中断。" },
				at,
			});
			await store.appendRunEvent({
				type: "run_end",
				runId: run.id,
				seq: seq + 1,
				outcome: "error",
				usage: EMPTY_RUN_USAGE,
				at,
			});
		}

		// Whatever streamed before the crash is real work; keep it as the stored
		// answer so reopening the session shows the partial text, not a blank turn.
		// A crash during a previous reconcile pass must not double the message.
		const answer = collectAnswerText(events);
		if (answer.length > 0) {
			const messages = await store.listMessages(run.sessionId);
			const alreadyStored = messages.some((message) => message.role === "assistant" && message.runId === run.id);
			if (!alreadyStored) {
				await store.appendMessage(run.sessionId, "assistant", answer, run.id);
			}
		}

		await store.finishRun(run.id, "error", EMPTY_RUN_USAGE, {
			code: "INTERRUPTED",
			message: "Server restarted while the run was in flight",
		});
		if (answer.length > 0) {
			await store.compactRunEvents(run.id);
		}
		logEvent("run_reconciled", { runId: run.id, sessionId: run.sessionId, salvagedChars: answer.length });
	}

	return interrupted.length;
}
