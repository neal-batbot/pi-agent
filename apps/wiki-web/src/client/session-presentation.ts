import type { SessionSummary } from "./api.js";

export interface SessionGroup {
	readonly label: string;
	readonly sessions: readonly SessionSummary[];
}

export function presentSessions(
	sessions: readonly SessionSummary[],
	query: string,
	now = new Date(),
): readonly SessionGroup[] {
	const normalizedQuery = query.trim().toLocaleLowerCase();
	const filtered = [...sessions]
		.filter((session) => normalizedQuery.length === 0 || session.title.toLocaleLowerCase().includes(normalizedQuery))
		.sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
	const groups = new Map<string, SessionSummary[]>();

	for (const session of filtered) {
		const label = dateGroupLabel(new Date(session.updatedAt), now);
		const group = groups.get(label);
		if (group) {
			group.push(session);
		} else {
			groups.set(label, [session]);
		}
	}

	return [...groups].map(([label, groupedSessions]) => ({ label, sessions: groupedSessions }));
}

export function relativeSessionTime(value: string, now = new Date()): string {
	const elapsed = Math.max(0, now.getTime() - Date.parse(value));
	const minutes = Math.floor(elapsed / 60_000);
	if (minutes < 1) return "刚刚";
	if (minutes < 60) return `${minutes} 分钟前`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours} 小时前`;
	const days = Math.floor(hours / 24);
	if (days < 7) return `${days} 天前`;
	return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(new Date(value));
}

function dateGroupLabel(value: Date, now: Date): string {
	const current = startOfDay(now).getTime();
	const target = startOfDay(value).getTime();
	const days = Math.round((current - target) / 86_400_000);
	if (days === 0) return "今天";
	if (days === 1) return "昨天";
	if (days >= 2 && days < 7) return "过去 7 天";
	return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" }).format(value);
}

function startOfDay(value: Date): Date {
	return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}
