import { html, type TemplateResult } from "lit";
import type {
	InstalledPackage,
	PackageCatalogMetadata,
	PackageJob,
	PackageScope,
	PackageSummary,
	PackageType,
	RuntimeResourceSummary,
	RuntimeResourcesResponse,
} from "../../shared/types.js";
import { resourceDisplayName } from "../resource-display.js";

interface PackageMarketPanelOptions {
	packageScope: PackageScope;
	packageQuery: string;
	packageType: PackageType | "all";
	packagePage: number;
	packageError: string;
	packageStateRefreshReason: string;
	packageCatalog: PackageCatalogMetadata | undefined;
	selectedPackage: PackageSummary | undefined;
	packageDetailLoading: boolean;
	resourcesError: string;
	resourcesLoading: boolean;
	runtimeResources: RuntimeResourcesResponse;
	installedPackages: InstalledPackage[];
	packageJobs: PackageJob[];
	packageLoading: boolean;
	packages: PackageSummary[];
	onPackageScopeChange: (scope: PackageScope) => void;
	onCatalogSearch: () => void;
	onUpdatePackage: (source?: string) => void;
	onReloadPackageResources: () => void;
	onPackageQueryChange: (query: string) => void;
	onPackageTypeChange: (type: PackageType | "all") => void;
	onPackagePageChange: (page: number) => void;
	onSetPackageEnabled: (source: string, enabled: boolean) => void;
	onRemovePackage: (source: string) => void;
	onInstallPackage: (pkg: PackageSummary) => void;
	onViewPackageDetails: (pkg: PackageSummary) => void;
	onCancelPackageJob: (jobId: string) => void;
}

export function renderRuntimeResourceList(label: string, resources: RuntimeResourceSummary[]): TemplateResult {
	return html`
		<div class="resource-section">
			<div class="section-title"><span>${label}</span><span>${resources.length}</span></div>
			<div class="resource-list">
				${
					resources.length === 0
						? html`<div class="muted">No ${label} loaded.</div>`
						: resources.map((resource) => renderRuntimeResource(resource))
				}
			</div>
		</div>
	`;
}

export function renderPackageMarketPanel(options: PackageMarketPanelOptions): TemplateResult {
	return html`
		<section class="panel">
			<h3>Pi package market</h3>
			<div class="kv-row">
				<select
					.value=${options.packageScope}
					@change=${(event: Event) =>
						options.onPackageScopeChange(
							(event.target as HTMLSelectElement).value === "global" ? "global" : "project",
						)}
				>
					<option value="project">Project scope</option>
					<option value="global">Global scope</option>
				</select>
				<button @click=${options.onCatalogSearch}>Search</button>
			</div>
			<div class="inline-actions">
				<button @click=${() => options.onUpdatePackage()}>Update all</button>
				<button @click=${options.onReloadPackageResources}>Reload resources</button>
			</div>
			<input
				.placeholder=${"Search packages"}
				.value=${options.packageQuery}
				@input=${(event: InputEvent) => options.onPackageQueryChange((event.target as HTMLInputElement).value)}
			/>
			<div class="type-filters">
				${(["all", "extension", "skill", "prompt", "theme", "package"] as Array<PackageType | "all">).map(
					(type) => html`
						<button class=${options.packageType === type ? "active" : ""} @click=${() => options.onPackageTypeChange(type)}>${type}</button>
					`,
				)}
			</div>
			${options.packageError ? html`<div class="error">${options.packageError}</div>` : ""}
			${options.packageCatalog ? renderCatalogMetadata(options.packageCatalog) : ""}
			${options.packageCatalog ? renderCatalogPager(options) : ""}
			${
				options.packageStateRefreshReason
					? html`
							<div class="notice">
								<span>${options.packageStateRefreshReason}</span>
								<button @click=${options.onReloadPackageResources}>Reload resources</button>
							</div>
						`
					: ""
			}
			${options.resourcesError ? html`<div class="error">${options.resourcesError}</div>` : ""}
		</section>
		${
			options.packageDetailLoading || options.selectedPackage
				? html`
						<section class="panel">
							<h3>Package details</h3>
							${options.packageDetailLoading ? html`<div class="muted">Loading package details...</div>` : ""}
							${options.selectedPackage ? renderSelectedPackageDetails(options.selectedPackage) : ""}
						</section>
					`
				: ""
		}
		<section class="panel">
			<h3>Runtime resources</h3>
			${options.resourcesLoading ? html`<div class="muted">Loading runtime resources...</div>` : ""}
			${renderRuntimeResourceList("extensions", options.runtimeResources.extensions)}
			${renderRuntimeResourceList("skills", options.runtimeResources.skills)}
			${renderRuntimeResourceList("prompts", options.runtimeResources.prompts)}
			${renderRuntimeResourceList("themes", options.runtimeResources.themes)}
			${renderRuntimeResourceList("agents", options.runtimeResources.agents)}
			${renderRuntimeResourceList("commands", options.runtimeResources.commands)}
		</section>
		<section class="panel">
			<h3>Installed</h3>
			${options.installedPackages.length === 0 ? html`<div class="muted">No packages installed in this scope.</div>` : ""}
			${options.installedPackages.map((pkg) => renderInstalledPackage(pkg, options))}
		</section>
		<section class="panel">
			<h3>Package jobs</h3>
			${options.packageJobs.length === 0 ? html`<div class="muted">No package jobs yet.</div>` : ""}
			${options.packageJobs.slice(0, 12).map((job) => renderPackageJob(job, options.onCancelPackageJob))}
		</section>
		<section class="panel">
			<h3>Catalog</h3>
			${options.packageLoading ? html`<div class="muted">Loading package catalog...</div>` : ""}
			<div class="package-list">
				${options.packages.map((pkg) => renderCatalogPackage(pkg, options.onInstallPackage, options.onViewPackageDetails))}
			</div>
		</section>
	`;
}

function renderCatalogMetadata(catalog: PackageCatalogMetadata): TemplateResult {
	const label =
		catalog.source === "disk-cache"
			? `Catalog cache from ${catalog.updatedAt ? new Date(catalog.updatedAt).toLocaleString() : "disk"}`
			: catalog.source === "memory-cache"
				? "Catalog cached in memory"
				: "Catalog loaded from pi.dev";
	const range =
		catalog.pageStart && catalog.pageEnd && catalog.totalCount
			? ` Showing ${catalog.pageStart}-${catalog.pageEnd} of ${catalog.totalCount} packages.`
			: "";
	return html`<div class=${catalog.stale ? "notice" : "muted"}>${label}.${range}${catalog.stale ? " pi.dev was unavailable." : ""}</div>`;
}

function renderCatalogPager(options: PackageMarketPanelOptions): TemplateResult {
	const pageEnd = options.packageCatalog?.pageEnd;
	const totalCount = options.packageCatalog?.totalCount;
	const hasPrevious = options.packagePage > 1;
	const hasNext = Boolean(pageEnd && totalCount && pageEnd < totalCount);
	if (!hasPrevious && !hasNext) return html``;
	return html`
		<div class="inline-actions">
			<button ?disabled=${!hasPrevious} @click=${() => options.onPackagePageChange(options.packagePage - 1)}>
				Previous page
			</button>
			<span class="chip">Page ${options.packagePage}</span>
			<button ?disabled=${!hasNext} @click=${() => options.onPackagePageChange(options.packagePage + 1)}>
				Next page
			</button>
		</div>
	`;
}

function renderPackageJob(job: PackageJob, onCancelPackageJob: (jobId: string) => void): TemplateResult {
	const detail = job.error || job.events.at(-1) || `job ${job.status}`;
	return html`
		<div class="package-card">
			<div class="package-row">
				<strong class="truncate">${job.action} ${resourceDisplayName(job.source || "runtime resources")}</strong>
				<span
					class="chip ${job.status === "completed" ? "live" : job.status === "failed" || job.status === "cancelled" ? "danger" : ""}"
					>${job.status}</span
				>
			</div>
			<div class="muted truncate">${detail}</div>
			<div class="resource-meta">
				${job.scope ? html`<span class="chip">${job.scope}</span>` : ""}
				<span class="chip">${new Date(job.updatedAt).toLocaleString()}</span>
			</div>
			${
				job.status === "queued" || job.status === "running"
					? html`<div class="inline-actions"><button @click=${() => onCancelPackageJob(job.id)}>Cancel</button></div>`
					: ""
			}
		</div>
	`;
}

function renderRuntimeResource(resource: RuntimeResourceSummary): TemplateResult {
	return html`
		<div class="resource-row">
			<div class="item-row">
				<strong class="truncate">${resourceDisplayName(resource.path)}</strong>
				<span class="chip ${resource.enabled ? "live" : ""}">${resource.enabled ? "enabled" : "disabled"}</span>
			</div>
			<div class="resource-meta">
				<span class="chip">${resource.scope}</span>
				<span class="chip">${resource.origin}</span>
				${resource.source ? html`<span class="chip truncate">${resourceDisplayName(resource.source)}</span>` : ""}
			</div>
		</div>
	`;
}

function renderInstalledPackage(pkg: InstalledPackage, options: PackageMarketPanelOptions): TemplateResult {
	return html`
		<div class="package-card">
			<div class="package-row">
				<strong class="truncate">${pkg.source}</strong>
				<span class="chip">${pkg.scope}</span>
			</div>
			<div class="inline-actions">
				<button @click=${() => options.onSetPackageEnabled(pkg.source, true)}>Enable</button>
				<button @click=${() => options.onSetPackageEnabled(pkg.source, false)}>Disable</button>
				<button @click=${() => options.onUpdatePackage(pkg.source)}>Update</button>
				<button @click=${() => options.onRemovePackage(pkg.source)}>Remove</button>
				<span class="chip ${pkg.enabled ? "live" : ""}">${pkg.enabled ? "enabled" : "disabled"}</span>
			</div>
			${renderInstalledPackageResources(pkg)}
		</div>
	`;
}

function renderInstalledPackageResources(pkg: InstalledPackage): TemplateResult {
	const extensions = pkg.resources.extensions ?? [];
	const skills = pkg.resources.skills ?? [];
	const prompts = pkg.resources.prompts ?? [];
	const themes = pkg.resources.themes ?? [];
	if (extensions.length + skills.length + prompts.length + themes.length === 0) {
		return html`<div class="muted">No declared resources.</div>`;
	}
	return html`
		<div class="resource-meta">
			${renderResourceChips("extensions", extensions)}
			${renderResourceChips("skills", skills)}
			${renderResourceChips("prompts", prompts)}
			${renderResourceChips("themes", themes)}
		</div>
	`;
}

function renderResourceChips(label: string, resources: string[]): TemplateResult[] {
	return resources.map((resource) => html`<span class="chip">${label}: ${resourceDisplayName(resource)}</span>`);
}

function renderSelectedPackageDetails(pkg: PackageSummary): TemplateResult {
	return html`
		<div class="package-card">
			<div class="package-row">
				<strong class="truncate">${pkg.name}</strong>
				<span class="chip ${pkg.risk === "privileged" ? "privileged" : pkg.risk === "caution" ? "danger" : ""}">${pkg.risk}</span>
			</div>
			<div class="muted">${pkg.description || "No description."}</div>
			<div class="resource-meta">
				${pkg.types.map((type) => html`<span class="chip">${type}</span>`)}
				${pkg.downloads ? html`<span class="chip">${pkg.downloads}</span>` : ""}
				${pkg.publishedAt ? html`<span class="chip">${pkg.publishedAt}</span>` : ""}
			</div>
			<div class="notice">${pkg.riskReason}</div>
			<div class="resource-row">
				<strong>Install command</strong>
				<code>${pkg.installCommand}</code>
			</div>
			<div class="inline-actions">
				${pkg.npmUrl ? html`<a href=${pkg.npmUrl} target="_blank" rel="noreferrer">npm</a>` : ""}
				${pkg.repoUrl ? html`<a href=${pkg.repoUrl} target="_blank" rel="noreferrer">repo</a>` : ""}
				${pkg.reportUrl ? html`<a href=${pkg.reportUrl} target="_blank" rel="noreferrer">report</a>` : ""}
			</div>
		</div>
	`;
}

function renderCatalogPackage(
	pkg: PackageSummary,
	onInstallPackage: (pkg: PackageSummary) => void,
	onViewPackageDetails: (pkg: PackageSummary) => void,
): TemplateResult {
	return html`
		<div class="package-card">
			<div class="package-row">
				<strong class="truncate">${pkg.name}</strong>
				<span class="chip ${pkg.risk === "privileged" ? "privileged" : pkg.risk === "caution" ? "danger" : ""}">${pkg.risk}</span>
			</div>
			<div class="muted">${pkg.description || "No description."}</div>
			<div class="muted">${pkg.riskReason}</div>
			<div class="inline-actions">
				${pkg.types.map((type) => html`<span class="chip">${type}</span>`)}
				${pkg.downloads ? html`<span class="chip">${pkg.downloads}</span>` : ""}
			</div>
			<div class="inline-actions">
				<button @click=${() => onViewPackageDetails(pkg)}>Details</button>
				<button class="primary" @click=${() => onInstallPackage(pkg)}>Install</button>
				${pkg.npmUrl ? html`<a href=${pkg.npmUrl} target="_blank" rel="noreferrer">npm</a>` : ""}
				${pkg.repoUrl ? html`<a href=${pkg.repoUrl} target="_blank" rel="noreferrer">repo</a>` : ""}
			</div>
		</div>
	`;
}
