/**
 * One JSON object per line on stdout.
 *
 * Deliberately not a logging framework: the platform needs run lifecycle events
 * correlated by runId/sessionId/userId, and a shape any collector can ingest.
 * `process.stdout.write` keeps it out of the console.* lint surface and free of
 * formatting magic.
 */
export function logEvent(event: string, fields: Record<string, unknown> = {}): void {
	process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), event, ...fields })}\n`);
}
