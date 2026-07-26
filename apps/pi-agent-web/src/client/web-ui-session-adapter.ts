import type { Agent } from "@earendil-works/pi-web-ui";
import type { RemotePiAgentSession } from "./remote-session.js";

export function asWebUiAgentSession(session: RemotePiAgentSession): Agent {
	// AgentInterface consumes the structural session subset: state, subscribe, prompt, abort,
	// with optional getApiKey and streamFn supplied only for direct browser providers.
	return session as unknown as Agent;
}
