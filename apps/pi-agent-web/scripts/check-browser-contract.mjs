import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";

const root = process.cwd();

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
	plugins: [processShimPlugin(), viteCssStubPlugin()],
});

const bundleText = bundle.outputFiles[0]?.text ?? "";
const sourceFiles = await readSources([
	"src/client/app.ts",
	"src/client/components/session-host.ts",
	"src/client/components/session-host-state.ts",
	"src/client/components/project-nav.ts",
	"src/client/components/package-market-panel.ts",
	"src/client/components/workbench-drawer.ts",
	"src/client/tool-renderers/file-operation-renderers.ts",
]);

const contracts = [
	[bundleText, "pi-agent-web-app", "browser bundle defines the app custom element"],
	[bundleText, "pi-agent-session-host", "browser bundle includes the session host"],
	[bundleText, "pi-chat-panel", "browser bundle mounts packages/web-ui chat panel"],
	[bundleText, "registerFileOperationRenderers", "browser bundle registers write/edit renderers"],
	[sourceFiles, "SessionLoadController", "shell keeps session hydrate ownership explicit"],
	[sourceFiles, "sessionHydrating", "shell exposes a hydrating state while switching sessions"],
	[sourceFiles, "Loading session", "session host renders a loading state during history hydration"],
	[sourceFiles, "Hydrating JSONL history.", "session host explains history hydration"],
	[sourceFiles, "New session", "project navigation exposes session creation"],
	[sourceFiles, "Cancel", "package market exposes cancellable package jobs"],
	[sourceFiles, "viewPluginPanel", "shell routes plugin panel views through the server"],
	[sourceFiles, "onViewPluginPanel", "Workbench exposes declarative plugin panel views"],
	[sourceFiles, "Action palette", "Workbench exposes plugin and package actions"],
	[sourceFiles, "Promise.allSettled", "workspace workbench data loads degrade independently from session selection"],
	[sourceFiles, "Workspace files unavailable", "workspace file failures become Workbench errors instead of blocking chat"],
	[sourceFiles, "Installed packages unavailable", "package loading failures do not block session hydration"],
	[sourceFiles, "Runtime resources unavailable", "runtime resource failures do not block session hydration"],
	[sourceFiles, "Resume interrupted run", "browser exposes interrupted runtime resume action"],
	[sourceFiles, "resumeInterruptedRun", "shell routes interrupted runtime resume through the server"],
];

const missing = contracts.filter(([haystack, needle]) => !haystack.includes(needle));
if (missing.length > 0) {
	for (const [, needle, description] of missing) {
		console.error(`Missing browser contract "${needle}": ${description}`);
	}
	process.exit(1);
}

console.log(`Pi Agent Web browser contract smoke passed (${contracts.length} checks).`);

async function readSources(paths) {
	const sources = await Promise.all(paths.map((path) => readFile(resolve(root, path), "utf8")));
	return sources.join("\n");
}

function processShimPlugin() {
	return {
		name: "process-shim",
		setup(buildSetup) {
			buildSetup.onResolve({ filter: /^process$/ }, () => ({
				path: resolve(root, "src/client/process-shim.ts"),
			}));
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
