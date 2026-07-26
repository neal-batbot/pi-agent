import { html, type TemplateResult } from "lit";
import type { ExtensionUiRequest } from "../../shared/types.js";

interface ExtensionUiPayload {
	title?: string;
	message?: string;
	placeholder?: string;
	options?: string[];
}

interface ExtensionRequestDialogOptions {
	request: ExtensionUiRequest | undefined;
	value: string;
	onRespond: (value: unknown) => void;
	onValueChange: (value: string) => void;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function extensionUiPayload(request: ExtensionUiRequest): ExtensionUiPayload {
	const payload = asRecord(request.payload);
	if (!payload) return {};
	const options = Array.isArray(payload.options)
		? payload.options.filter((option): option is string => typeof option === "string")
		: undefined;
	return {
		title: asString(payload.title),
		message: asString(payload.message),
		placeholder: asString(payload.placeholder),
		options,
	};
}

function extensionUiResponseValue(request: ExtensionUiRequest, value: string): unknown {
	if (request.kind === "confirm" || request.kind === "notify" || request.kind === "status") return true;
	return value;
}

function renderExtensionUiControl(
	request: ExtensionUiRequest,
	payload: ExtensionUiPayload,
	value: string,
	onValueChange: (value: string) => void,
): TemplateResult {
	if (request.kind === "confirm" || request.kind === "notify" || request.kind === "status") return html``;
	if (request.kind === "select") {
		return html`
			<select .value=${value} @change=${(event: Event) => onValueChange((event.target as HTMLSelectElement).value)}>
				${(payload.options || []).map((option) => html`<option value=${option}>${option}</option>`)}
			</select>
		`;
	}
	return html`
		<input
			.placeholder=${payload.placeholder || "Response"}
			.value=${value}
			@input=${(event: InputEvent) => onValueChange((event.target as HTMLInputElement).value)}
		/>
	`;
}

export function defaultExtensionUiValue(request: ExtensionUiRequest): string {
	return extensionUiPayload(request).options?.[0] || "";
}

export function renderExtensionRequestDialog(options: ExtensionRequestDialogOptions): TemplateResult {
	const request = options.request;
	if (!request) return html``;
	const payload = extensionUiPayload(request);
	const title = payload.title || "Extension request";
	const message = payload.message || `${request.kind} request from Pi extension`;
	return html`
		<div class="modal-backdrop">
			<section class="modal" role="dialog" aria-modal="true" aria-label=${title}>
				<h2>${title}</h2>
				<div class="muted">${message}</div>
				${renderExtensionUiControl(request, payload, options.value, options.onValueChange)}
				<div class="modal-actions">
					<button @click=${() => options.onRespond(false)}>Cancel</button>
					<button class="primary" @click=${() => options.onRespond(extensionUiResponseValue(request, options.value))}>Send</button>
				</div>
			</section>
		</div>
	`;
}
