import { resolve } from "node:path";
import { build, type Plugin } from "esbuild";
import { describe, expect, it } from "vitest";

describe("browser entry bundle smoke", () => {
	it("bundles the Pi Agent Web browser entry with web-ui integration", async () => {
		const result = await build({
			entryPoints: ["src/client/app.ts"],
			bundle: true,
			format: "esm",
			platform: "browser",
			write: false,
			logLevel: "silent",
			define: {
				process: JSON.stringify({ env: {} }),
			},
			plugins: [processShimPlugin(), viteCssStubPlugin()],
		});

		const output = result.outputFiles[0]?.text ?? "";
		expect(output).toContain("pi-agent-web-app");
		expect(output).toContain("pi-agent-session-host");
		expect(output).toContain("pi-chat-panel");
		expect(output).toContain("registerFileOperationRenderers");
	});
});

function processShimPlugin(): Plugin {
	return {
		name: "process-shim",
		setup(buildSetup) {
			buildSetup.onResolve({ filter: /^process$/ }, () => ({
				path: resolve("src/client/process-shim.ts"),
			}));
		},
	};
}

function viteCssStubPlugin(): Plugin {
	return {
		name: "vite-css-stub",
		setup(buildSetup) {
			buildSetup.onResolve({ filter: /\.css(\?url)?$/ }, (args) => ({
				path: args.path,
				namespace: "vite-css-stub",
			}));
			buildSetup.onLoad({ filter: /.*/, namespace: "vite-css-stub" }, (args) => ({
				contents: args.path.endsWith("?url") ? "export default '';" : "",
				loader: "js",
			}));
		},
	};
}
