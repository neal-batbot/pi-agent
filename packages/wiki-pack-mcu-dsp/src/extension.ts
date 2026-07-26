import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { WikiVfs } from "@wiki-platform/vfs";
import { createMcuDspTools } from "./tools/index.js";

export interface McuDspExtensionOptions {
	readonly vfs: WikiVfs;
}

/**
 * The complete MCU/DSP capability surface.
 *
 * Pi's host filesystem tools remain disabled. These four tools happen to use
 * familiar names, but every operation is backed by the package-owned VFS.
 */
export function createMcuDspExtensionFactory(options: McuDspExtensionOptions) {
	return (pi: ExtensionAPI): void => {
		for (const tool of createMcuDspTools(options.vfs)) {
			pi.registerTool(tool);
		}
	};
}
