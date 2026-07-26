import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

type ArtifactCommand = "create" | "update" | "rewrite" | "get" | "delete" | "logs";

interface ArtifactRecord {
	filename: string;
	content: string;
	createdAt: string;
	updatedAt: string;
}

interface ArtifactToolDetails {
	command: ArtifactCommand;
	filename: string;
	files: string[];
}

interface ArtifactParams {
	command: ArtifactCommand;
	filename: string;
	content?: string;
	old_str?: string;
	new_str?: string;
}

const ARTIFACT_COMMANDS = ["create", "update", "rewrite", "get", "delete", "logs"] as const;

const artifactParamsSchema = Type.Object({
	command: Type.Unsafe<ArtifactCommand>({
		type: "string",
		enum: ARTIFACT_COMMANDS,
		description: "The operation to perform",
	}),
	filename: Type.String({ description: "Filename including extension, for example index.html or notes.md" }),
	content: Type.Optional(Type.String({ description: "File content for create or rewrite" })),
	old_str: Type.Optional(Type.String({ description: "String to replace for update" })),
	new_str: Type.Optional(Type.String({ description: "Replacement string for update" })),
});

export function createArtifactsToolDefinition(messages: AgentMessage[] = []): ToolDefinition {
	const artifacts = reconstructArtifacts(messages);
	return {
		name: "artifacts",
		label: "Artifacts",
		description: [
			"Create and manage files that should appear in the Pi Agent Web artifact panel.",
			"Use this for user-facing HTML, Markdown, SVG, text, JSON, CSV, or other generated files.",
			"Prefer update for small edits, rewrite for replacing a whole file, and get before editing existing files.",
		].join("\n"),
		promptSnippet: "artifacts: create and manage files shown in the Pi Agent Web artifact panel",
		promptGuidelines: [
			"Use artifacts for substantial user-facing files, previews, reports, diagrams, or interactive HTML.",
			"Do not use artifacts for ordinary code changes in the workspace; use file editing tools for repository files.",
		],
		parameters: artifactParamsSchema,
		execute: async (_toolCallId, params) => {
			if (!isArtifactParams(params)) {
				return {
					content: [{ type: "text", text: "Error: invalid artifacts tool arguments" }],
					details: undefined,
				};
			}
			const output = executeArtifactCommand(artifacts, params);
			return {
				content: [{ type: "text", text: output }],
				details: {
					command: params.command,
					filename: params.filename,
					files: [...artifacts.keys()],
				} satisfies ArtifactToolDetails,
			};
		},
	};
}

function executeArtifactCommand(artifacts: Map<string, ArtifactRecord>, params: ArtifactParams): string {
	switch (params.command) {
		case "create":
			return createArtifact(artifacts, params);
		case "update":
			return updateArtifact(artifacts, params);
		case "rewrite":
			return rewriteArtifact(artifacts, params);
		case "get":
			return getArtifact(artifacts, params.filename);
		case "delete":
			return deleteArtifact(artifacts, params.filename);
		case "logs":
			return `Logs are available in the browser artifact panel for HTML artifacts: ${params.filename}`;
	}
}

function createArtifact(artifacts: Map<string, ArtifactRecord>, params: ArtifactParams): string {
	if (!params.filename || !params.content) return "Error: create command requires filename and content";
	if (artifacts.has(params.filename)) return `Error: File ${params.filename} already exists`;
	const now = new Date().toISOString();
	artifacts.set(params.filename, {
		filename: params.filename,
		content: params.content,
		createdAt: now,
		updatedAt: now,
	});
	return `Created file ${params.filename}`;
}

function updateArtifact(artifacts: Map<string, ArtifactRecord>, params: ArtifactParams): string {
	const artifact = artifacts.get(params.filename);
	if (!artifact) return missingFileMessage(artifacts, params.filename);
	if (!params.old_str || params.new_str === undefined) return "Error: update command requires old_str and new_str";
	if (!artifact.content.includes(params.old_str)) {
		return `Error: String not found in file. Here is the full content:\n\n${artifact.content}`;
	}
	artifact.content = artifact.content.replace(params.old_str, params.new_str);
	artifact.updatedAt = new Date().toISOString();
	return `Updated file ${params.filename}`;
}

function rewriteArtifact(artifacts: Map<string, ArtifactRecord>, params: ArtifactParams): string {
	const artifact = artifacts.get(params.filename);
	if (!artifact) return missingFileMessage(artifacts, params.filename);
	if (!params.content) return "Error: rewrite command requires content";
	artifact.content = params.content;
	artifact.updatedAt = new Date().toISOString();
	return `Rewrote file ${params.filename}`;
}

function getArtifact(artifacts: Map<string, ArtifactRecord>, filename: string): string {
	const artifact = artifacts.get(filename);
	if (!artifact) return missingFileMessage(artifacts, filename);
	return artifact.content;
}

function deleteArtifact(artifacts: Map<string, ArtifactRecord>, filename: string): string {
	if (!artifacts.has(filename)) return missingFileMessage(artifacts, filename);
	artifacts.delete(filename);
	return `Deleted file ${filename}`;
}

function missingFileMessage(artifacts: Map<string, ArtifactRecord>, filename: string): string {
	const files = [...artifacts.keys()];
	if (files.length === 0) return `Error: File ${filename} not found. No files have been created yet.`;
	return `Error: File ${filename} not found. Available files: ${files.join(", ")}`;
}

function reconstructArtifacts(messages: AgentMessage[]): Map<string, ArtifactRecord> {
	const toolCalls = new Map<string, ArtifactParams>();
	const artifacts = new Map<string, ArtifactRecord>();
	for (const message of messages) {
		if (isAssistantMessage(message)) {
			for (const chunk of message.content) {
				if (isArtifactToolCall(chunk)) {
					toolCalls.set(chunk.id, chunk.arguments);
				}
			}
			continue;
		}
		if (!isSuccessfulArtifactToolResult(message)) continue;
		const params = toolCalls.get(message.toolCallId);
		if (!params) continue;
		applyPersistedArtifactCommand(artifacts, params);
	}
	return artifacts;
}

function applyPersistedArtifactCommand(artifacts: Map<string, ArtifactRecord>, params: ArtifactParams): void {
	switch (params.command) {
		case "create":
			if (params.content) {
				const now = new Date().toISOString();
				artifacts.set(params.filename, {
					filename: params.filename,
					content: params.content,
					createdAt: now,
					updatedAt: now,
				});
			}
			return;
		case "update": {
			const artifact = artifacts.get(params.filename);
			if (artifact && params.old_str && params.new_str !== undefined && artifact.content.includes(params.old_str)) {
				artifact.content = artifact.content.replace(params.old_str, params.new_str);
				artifact.updatedAt = new Date().toISOString();
			}
			return;
		}
		case "rewrite": {
			const artifact = artifacts.get(params.filename);
			if (artifact && params.content) {
				artifact.content = params.content;
				artifact.updatedAt = new Date().toISOString();
			}
			return;
		}
		case "delete":
			artifacts.delete(params.filename);
			return;
		case "get":
		case "logs":
			return;
	}
}

function isAssistantMessage(message: AgentMessage): message is Extract<AgentMessage, { role: "assistant" }> {
	return message.role === "assistant";
}

function isSuccessfulArtifactToolResult(
	message: AgentMessage,
): message is Extract<AgentMessage, { role: "toolResult" }> {
	return message.role === "toolResult" && message.toolName === "artifacts" && !message.isError;
}

function isArtifactToolCall(value: unknown): value is { id: string; arguments: ArtifactParams } {
	if (!isRecord(value) || value.type !== "toolCall" || value.name !== "artifacts") return false;
	if (typeof value.id !== "string") return false;
	return isArtifactParams(value.arguments);
}

function isArtifactParams(value: unknown): value is ArtifactParams {
	if (!isRecord(value)) return false;
	return (
		isArtifactCommand(value.command) &&
		typeof value.filename === "string" &&
		(value.content === undefined || typeof value.content === "string") &&
		(value.old_str === undefined || typeof value.old_str === "string") &&
		(value.new_str === undefined || typeof value.new_str === "string")
	);
}

function isArtifactCommand(value: unknown): value is ArtifactCommand {
	return ARTIFACT_COMMANDS.some((command) => command === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
