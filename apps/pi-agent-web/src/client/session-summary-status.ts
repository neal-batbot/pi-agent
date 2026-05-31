import type { DaemonEvent, SessionSummary } from "../shared/types.js";

export function applySessionStatusEvent(sessions: SessionSummary[], event: DaemonEvent): SessionSummary[] {
	const index = sessions.findIndex((session) => session.id === event.sessionId);
	if (index === -1) return sessions;
	const session = sessions[index];
	if (session.status === event.status) return sessions;
	return [...sessions.slice(0, index), { ...session, status: event.status }, ...sessions.slice(index + 1)];
}
