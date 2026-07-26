export function resourceDisplayName(value: string): string {
	const normalized = value.replace(/\\/g, "/");
	const parts = normalized.split("/").filter(Boolean);
	return parts.at(-1) || value;
}
