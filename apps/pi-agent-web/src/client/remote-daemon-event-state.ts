import type { DaemonEvent, ExtensionUiRequest, SessionSummary } from "../shared/types.js";
import { defaultExtensionUiValue } from "./components/extension-request-dialog.js";
import { applySessionStatusEvent } from "./session-summary-status.js";

export interface RemoteDaemonEventState {
	events: DaemonEvent[];
	extensionUiRequest?: ExtensionUiRequest;
	extensionUiValue: string;
	sessions: SessionSummary[];
}

export function applyRemoteDaemonEventState(options: {
	currentEvents: readonly DaemonEvent[];
	currentExtensionUiRequest?: ExtensionUiRequest;
	currentExtensionUiValue: string;
	event: DaemonEvent;
	sessions: readonly SessionSummary[];
}): RemoteDaemonEventState {
	const extensionUiRequest =
		options.event.type === "extension_ui_request" ? options.event.request : options.currentExtensionUiRequest;
	return {
		extensionUiRequest,
		extensionUiValue:
			options.event.type === "extension_ui_request"
				? defaultExtensionUiValue(options.event.request)
				: options.currentExtensionUiValue,
		sessions: applySessionStatusEvent([...options.sessions], options.event),
		events: [...options.currentEvents, options.event].slice(-240),
	};
}
