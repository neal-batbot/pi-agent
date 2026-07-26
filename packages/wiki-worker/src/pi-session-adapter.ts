import type { Agent } from "@earendil-works/pi-agent-core";

/**
 * The single place the worker touches Pi's hook surface.
 *
 * Every alias below is derived from Pi's own `Agent` type rather than declared
 * locally. If a Pi upgrade renames `afterToolCall` or changes its signature,
 * compilation fails here — loudly — instead of the output budget silently
 * becoming a no-op, which is exactly the failure mode an untyped monkeypatch
 * once allowed.
 */
export type PiAfterToolCall = NonNullable<Agent["afterToolCall"]>;
export type PiAfterToolCallContext = Parameters<PiAfterToolCall>[0];
export type PiAfterToolCallResult = NonNullable<Awaited<ReturnType<PiAfterToolCall>>>;

export type ToolCallInterceptor = (context: PiAfterToolCallContext) => Promise<PiAfterToolCallResult | undefined>;

/** The slice of the agent the adapter needs; also what tests fake. */
export type PiHookHost = Pick<Agent, "afterToolCall">;

/**
 * Chains an interceptor in front of Pi's public `afterToolCall` hook.
 *
 * The interceptor sees the finalized tool result on `context.result` — that is
 * where Pi puts it; the hook's second parameter is an abort signal. When the
 * interceptor returns a replacement the original hook is skipped, mirroring how
 * Pi itself treats a returned override.
 */
export function installAfterToolCall(agent: PiHookHost, interceptor: ToolCallInterceptor): void {
	const existing = agent.afterToolCall;
	agent.afterToolCall = async (context, signal) => {
		const replacement = await interceptor(context);
		if (replacement) {
			return replacement;
		}
		return existing ? existing(context, signal) : undefined;
	};
}
