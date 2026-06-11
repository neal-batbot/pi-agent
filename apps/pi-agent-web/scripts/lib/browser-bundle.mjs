import { resolve } from "node:path";
import { build } from "esbuild";

// Shared browser-bundle build for the check scripts. Both the contract and
// e2e checks bundle src/client/app.ts the same way; keeping the esbuild
// config and plugins here prevents the two copies from drifting.
export async function buildBrowserBundle(root) {
	const bundle = await build({
		entryPoints: ["src/client/app.ts"],
		bundle: true,
		format: "esm",
		platform: "browser",
		write: false,
		logLevel: "silent",
		define: {
			process: JSON.stringify({ env: {} }),
		},
		plugins: [processShimPlugin(root), viteCssStubPlugin()],
	});
	return bundle.outputFiles[0]?.text ?? "";
}

function processShimPlugin(root) {
	return {
		name: "process-shim",
		setup(buildSetup) {
			buildSetup.onResolve({ filter: /^process$/ }, () => ({ path: resolve(root, "src/client/process-shim.ts") }));
		},
	};
}

function viteCssStubPlugin() {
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
