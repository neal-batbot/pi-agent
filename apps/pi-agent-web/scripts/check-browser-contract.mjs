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
// NOTE: the haystack must only contain real app sources. Including test/check
// scripts here would make contract entries self-referential (asserting that a
// check script still contains its own strings), which inflates the check count
// without verifying app behavior. The browser e2e script's own execution in
// `npm run check` is the real guarantee for e2e coverage.
const sourceFiles = await readSources([
	"src/client/app.ts",
	"src/client/styles/base.ts",
	"src/client/styles/shell-sidebar.ts",
	"src/client/styles/chat.ts",
	"src/client/styles/agent-host-overrides.ts",
	"src/client/styles/empty-state.ts",
	"src/client/styles/workbench.ts",
	"src/client/styles/modal-responsive.ts",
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
	[sourceFiles, "New Chat", "shell exposes session creation"],
	[sourceFiles, "Cancel", "package market exposes cancellable package jobs"],
	[sourceFiles, "viewPluginPanel", "shell routes plugin panel views through the server"],
	[sourceFiles, "onViewPluginPanel", "Workbench exposes declarative plugin panel views"],
	[sourceFiles, "Action palette", "Workbench exposes plugin and package actions"],
	[sourceFiles, "Promise.allSettled", "workspace workbench data loads degrade independently from session selection"],
	[sourceFiles, "Workspace files unavailable", "workspace file failures become Workbench errors instead of blocking chat"],
	[sourceFiles, "Installed packages unavailable", "package loading failures do not block session hydration"],
	[sourceFiles, "Runtime resources unavailable", "runtime resource failures do not block session hydration"],
	[sourceFiles, "--bg: #030303", "shell keeps the Chat LangChain dark product theme"],
	[sourceFiles, "--brand: #8fded4", "shell keeps the Chat LangChain teal product accent"],
	[sourceFiles, "-webkit-font-smoothing: antialiased", "shell text rendering matches the Chat LangChain antialiased dark UI"],
	[sourceFiles, "grid-template-columns: 224px minmax(0, 1fr)", "desktop sidebar matches the Chat LangChain rail width"],
	[sourceFiles, "grid-template-columns: 64px minmax(0, 1fr)", "collapsed desktop sidebar keeps the Chat LangChain mini rail width"],
	[sourceFiles, "width: 64px", "collapsed desktop sidebar renders as a 64px mini rail"],
	[sourceFiles, "flex: 0 0 36px", "sidebar toggle keeps the Chat LangChain 36px button footprint in collapsed flex layout"],
	[sourceFiles, ".shell.sidebar-collapsed .chat-identity.sidebar-hidden", "collapsed desktop topbar hides duplicate identity text"],
	[sourceFiles, "text-transform: uppercase", "sidebar title matches the Chat LangChain uppercase thread label"],
	[sourceFiles, "letter-spacing: 0.6px", "sidebar title matches the Chat LangChain label tracking"],
	[sourceFiles, "translateY(-1px)", "sidebar header controls align to the Chat LangChain 13px/23px vertical rhythm"],
	[sourceFiles, "min-height: 64px", "top bars keep the Chat LangChain header height"],
	[sourceFiles, "background: var(--bg)", "main topbar keeps the Chat LangChain flat dark background"],
	[sourceFiles, "justify-content: space-between", "main topbar keeps the Chat LangChain left brand and right actions layout"],
	[sourceFiles, "Pi Agent Web", "main topbar exposes the Pi Agent Web product brand like Chat LangChain"],
	[sourceFiles, "π", "main topbar and collapsed headers keep a logo-like Pi mark"],
	[sourceFiles, "width: 200px", "main topbar brand keeps the Chat LangChain wordmark footprint"],
	[sourceFiles, "height: 40px", "thread search keeps the Chat LangChain input height"],
	[sourceFiles, "scrollbar-width: thin", "scrollable shell surfaces keep the Chat LangChain low-noise scrollbar treatment"],
	[sourceFiles, "::-webkit-scrollbar-thumb", "scrollable shell surfaces style WebKit scrollbars instead of default rails"],
	[sourceFiles, "scrollbar-width: none", "sidebar thread rail keeps full Chat LangChain content width without a visible scrollbar"],
	[sourceFiles, "box-shadow: 0 1px 0 var(--panel)", "sidebar nav paints over the one-pixel footer boundary seam without moving footer links"],
	[sourceFiles, "flex: 1 1 0", "sidebar nav consumes only the remaining middle rail space"],
	[sourceFiles, "padding: 8px 12px 58px", "sidebar nav keeps a bottom safety buffer above the fixed footer"],
	[sourceFiles, "mask-image: linear-gradient(to bottom, #000 calc(100% - 34px), transparent)", "sidebar nav fades before the fixed footer instead of letting clipped threads show through"],
	[sourceFiles, "width: 122px", "New Chat keeps the Chat LangChain pill width"],
	[sourceFiles, "color-mix(in oklch, var(--brand) 22%, transparent)", "New Chat uses the Chat LangChain low-contrast primary accent"],
	[sourceFiles, ".chat-actions .new-chat::before", "New Chat keeps the Chat LangChain icon-plus-label action shape"],
	[sourceFiles, "model-settings", "topbar keeps the Chat LangChain secondary pill between icon action and New Chat"],
	[sourceFiles, "width: 71px", "Models pill matches the Chat LangChain secondary action width"],
	[sourceFiles, "dot-menu", "Workbench trigger renders as an icon affordance instead of raw ellipsis text"],
	[sourceFiles, "border: 0", "icon-only topbar and sidebar buttons match Chat LangChain borderless controls"],
	[sourceFiles, "sidebar-refresh", "Refresh stays available without adding a fourth sidebar footer link"],
	[sourceFiles, "refresh-mark", "Refresh uses an app-local CSS icon instead of a raw text glyph"],
	[sourceFiles, "pointer-events: none", "Hidden refresh affordance does not create an invisible click target"],
	[sourceFiles, "transform: translateY(1px)", "sidebar footer keeps the Chat LangChain three-link bottom rhythm"],
	[sourceFiles, "height: 139px", "sidebar footer matches the Chat LangChain footer frame height"],
	[sourceFiles, "z-index: 1", "sidebar footer stays above the scrollable thread rail"],
	[sourceFiles, ".resource-link:nth-child(n + 2)", "sidebar footer mirrors Chat LangChain's one-pixel lower-link overlap rhythm"],
	[sourceFiles, "grid-template-columns: 32px minmax(0, 1fr)", "sidebar footer keeps the Chat LangChain icon-and-label rail alignment"],
	[sourceFiles, "line-height: 15px", "sidebar footer primary labels match the Chat LangChain 15px line box"],
	[sourceFiles, "line-height: 13px", "sidebar footer secondary labels match the Chat LangChain 13px line box"],
	[sourceFiles, "package-link", "sidebar footer renders app-local package icon affordance"],
	[sourceFiles, "action-link", "sidebar footer renders app-local command icon affordance"],
	[sourceFiles, "docs-link", "sidebar footer renders app-local docs icon affordance"],
	[sourceFiles, "Package Catalog", "sidebar footer uses product-grade package catalog title"],
	[sourceFiles, "Extensions & Skills", "sidebar footer uses product-grade package catalog subtitle"],
	[sourceFiles, "Action Palette", "sidebar footer uses product-grade action palette title"],
	[sourceFiles, "Commands & Tools", "sidebar footer uses product-grade action palette subtitle"],
	[sourceFiles, "Documentation", "sidebar footer uses reference-style documentation title"],
	[sourceFiles, "Pi Docs", "sidebar footer uses reference-style documentation subtitle"],
	[sourceFiles, 'session.status === "idle"', "thread rail hides idle status chips to keep the LangChain density"],
	[sourceFiles, "min-height: 44px", "thread rows keep the Chat LangChain compact list density"],
	[sourceFiles, "padding: 8px 12px 58px", "thread rail keeps the Chat LangChain 12px list inset with a footer safety buffer"],
	[sourceFiles, "thread-action-dots", "thread action controls render as CSS icon dots instead of raw text ellipsis"],
	[sourceFiles, "Start chatting to see your threads here!", "sidebar no-conversation copy matches the Chat LangChain thread rail tone"],
	[sourceFiles, "height: 120px", "active chat composer keeps the Chat LangChain input plus footer group"],
	[sourceFiles, "color-mix(in oklch, var(--brand) 46%, transparent)", "chat composers keep the Chat LangChain lightweight primary accent border"],
	[sourceFiles, "color-mix(in oklch, var(--brand) 56%, transparent)", "focused chat composer keeps a restrained accent border"],
	[sourceFiles, "0 16px 36px", "chat composers keep a restrained Chat LangChain-style shadow"],
	[sourceFiles, "width: min(768px, 100%)", "active chat composer keeps the Chat LangChain centered width"],
	[sourceFiles, "padding-left: 0", "visible active composer card fills the Chat LangChain 768px shell"],
	[sourceFiles, "Ask Pi Agent anything about this workspace...", "active composer uses a product-specific Chat LangChain-style prompt placeholder"],
	[sourceFiles, "ACTIVE_COMPOSER_PLACEHOLDER", "active composer placeholder is centralized in the app-local session host"],
	[sourceFiles, "syncActiveComposerPlaceholder", "active composer placeholder is re-applied after packages/web-ui rerenders"],
	[sourceFiles, "MutationObserver", "active composer placeholder survives message-editor subtree mutations"],
	[sourceFiles, ".agent-host message-editor button", "active composer restores packages/web-ui transparent button styling under the shell"],
	[sourceFiles, "chatPanel.agentInterface.enableThinkingSelector = false", "active composer hides the extra thinking selector like Chat LangChain"],
	[sourceFiles, ".px-2.pb-2.flex.items-center.justify-between > div:first-child", "active composer removes the empty left control group"],
	[sourceFiles, ".px-2.pb-2.flex.items-center.justify-between > div:last-child", "active composer stretches model and send controls across the footer"],
	[sourceFiles, '.agent-host message-editor button[class~="h-8"]:not([class~="w-8"])', "active composer model control matches the Chat LangChain transparent footer control"],
	[sourceFiles, '.agent-host message-editor button[class~="w-8"]', "active composer send affordance matches the Chat LangChain circular action"],
	[sourceFiles, "right: 16px", "active composer controls keep the Chat LangChain 18px visual inset"],
	[sourceFiles, '[class~="p-4"]', "active message list keeps the Chat LangChain centered width without relying on upstream Tailwind"],
	[sourceFiles, ".shell.workbench-open .agent-host pi-chat-panel", "Workbench drawer avoids covering the Chat LangChain chat surface"],
	[sourceFiles, "calc(100vw - 224px - 490px)", "Workbench-open chat surface reserves room for the drawer"],
	[sourceFiles, "background: var(--panel)", "Workbench drawer uses the Chat LangChain panel plane"],
	[sourceFiles, "resource-summary-grid", "Workbench overview uses compact runtime resource summaries instead of long resource card stacks"],
	[sourceFiles, "Open palette", "Workbench overview links detailed runtime resources to the action palette"],
	[sourceFiles, ".panel-card:hover", "Workbench action and diff rows use lightweight hoverable row surfaces instead of heavy cards"],
	[sourceFiles, ".package-card:hover", "Package market rows use lightweight hoverable row surfaces instead of heavy cards"],
	[sourceFiles, "color-mix(in oklch, var(--text) 3%, transparent)", "Workbench and package rows keep low-noise Chat LangChain surfaces"],
	[sourceFiles, "width: min(420px, calc(100vw - 32px))", "extension dialogs keep the Chat LangChain modal width and mobile inset"],
	[sourceFiles, "grid-template-columns: 1fr 1fr", "extension dialog actions keep balanced modal buttons"],
	[sourceFiles, "width: min(768px, calc(100% - 40px))", "empty composer keeps the Chat LangChain centered width"],
	[sourceFiles, "clamp(210px, calc(50vh - 214px), 286px)", "empty state keeps the Chat LangChain vertical placement"],
	[sourceFiles, "composer-preview-shell", "empty composer uses the Chat LangChain 120px composer group"],
	[sourceFiles, "grid-template-rows: 76px 36px", "empty composer keeps the Chat LangChain input row and footer control row"],
	[sourceFiles, "gap: 8px", "empty composer keeps the Chat LangChain 8px visual gap after the input card"],
	[sourceFiles, "border: 2px solid color-mix(in oklch, var(--brand) 46%, transparent)", "empty composer preview uses the Chat LangChain full-width 2px input border"],
	[sourceFiles, "background: var(--surface)", "empty composer preview keeps the Chat LangChain dark input surface"],
	[sourceFiles, "border-radius: 16px", "empty composer preview keeps the Chat LangChain rounded input container"],
	[sourceFiles, ".composer-preview-pill", "empty composer footer keeps an app-local model pill"],
	[sourceFiles, "gpt-5.3-codex", "empty composer footer model pill mirrors the Chat LangChain model label slot"],
	[sourceFiles, "justify-content: flex-start", "empty composer footer model label keeps the Chat LangChain left alignment"],
	[sourceFiles, "padding: 0 8px", "empty composer footer model label keeps the Chat LangChain 8px text inset"],
	[sourceFiles, "border-radius: 6px", "empty composer footer pill mirrors the Chat LangChain transparent 6px control"],
	[sourceFiles, "composer-preview-add", "empty composer uses icon-only add affordance instead of text"],
	[sourceFiles, "composer-preview-send", "empty composer uses icon-only send affordance instead of text"],
	[sourceFiles, "transform: translateY(-2px)", "empty composer action buttons match the Chat LangChain vertical optical alignment"],
	[sourceFiles, "transform: translateY(18px)", "mobile empty composer action buttons match the Chat LangChain lower textarea alignment"],
	[sourceFiles, "color-mix(in oklch, var(--text) 13%, transparent)", "empty composer action buttons keep the Chat LangChain low-contrast translucent fill"],
	[sourceFiles, "height: 48px", "empty composer middle input footprint matches the Chat LangChain textarea height"],
	[sourceFiles, "transform: translateY(-4px)", "empty composer middle input footprint matches the Chat LangChain textarea vertical position"],
	[sourceFiles, "empty-mark", "empty state shows a centered Pi mark like the Chat LangChain logo block"],
	[sourceFiles, "What can I help with?", "empty state keeps the Chat LangChain prompt title"],
	[sourceFiles, "top: 270px", "empty overview suggestions sit above the Chat LangChain prompt title"],
	[sourceFiles, "grid-template-columns: repeat(3, 161px)", "empty overview suggestions keep compact Chat LangChain chip sizing"],
	[sourceFiles, "width: 161px", "empty overview suggestion cards avoid dashboard-sized cards"],
	[sourceFiles, "@media (max-width: 720px)", "shell has a mobile layout breakpoint"],
	[sourceFiles, "MOBILE_SIDEBAR_OPEN_STORAGE_KEY", "mobile sidebar persistence is isolated from desktop sidebar state"],
	[sourceFiles, "handleSidebarViewportChange", "shell re-applies sidebar state when crossing the mobile breakpoint"],
	[sourceFiles, 'window.addEventListener("resize", this.handleSidebarViewportChange)', "shell re-applies sidebar state on browser viewport resize"],
	[sourceFiles, "grid-template-columns: repeat(2, 161px)", "mobile empty suggestions avoid horizontal overflow"],
	[sourceFiles, "grid-template-rows: 100px 36px", "mobile empty composer keeps the Chat LangChain taller input preview"],
	[sourceFiles, "padding-right: 16px", "mobile collapsed topbar keeps the Chat LangChain 16px right inset"],
	[sourceFiles, "height: 100dvh", "mobile sidebar opens as a full-height overlay instead of disappearing"],
	[sourceFiles, ".shell.sidebar-collapsed .sidebar", "mobile sidebar remains reachable through explicit collapsed state"],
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
