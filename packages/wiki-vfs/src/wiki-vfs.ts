import { Bash, type ExecOptions, type ExecResult, type FsStat, OverlayFs } from "just-bash";
import { ExtendedMountableFs, type VfsObservations } from "./extended-mountable-fs.js";

export const WIKI_VFS_EXECUTION_LIMITS = {
	maxCommandCount: 1000,
	maxLoopIterations: 1000,
	maxCallDepth: 50,
	maxSubstitutionDepth: 20,
	maxSourceDepth: 10,
	maxFileDescriptors: 100,
	maxAwkIterations: 1000,
	maxSedIterations: 1000,
	maxJqIterations: 1000,
	maxGlobOperations: 10_000,
	maxArrayElements: 10_000,
	maxBraceExpansionResults: 1000,
	maxOutputSize: 1024 * 1024,
	maxStringLength: 1024 * 1024,
	maxHeredocSize: 1024 * 1024,
} as const;

export interface WikiVfsOptions {
	readonly corpusRoot: string;
	readonly wikiRoot: string;
	/** Optional directory of user-attached files, mounted read-only at /uploads. */
	readonly uploadsRoot?: string;
}

export class WikiVfs {
	private readonly bash: Bash;
	private readonly filesystem: ExtendedMountableFs;

	constructor(options: WikiVfsOptions) {
		this.filesystem = new ExtendedMountableFs({
			mounts: [
				{
					mountPoint: "/corpus",
					filesystem: new OverlayFs({
						root: options.corpusRoot,
						mountPoint: "/",
						readOnly: true,
						allowSymlinks: false,
					}),
				},
				{
					mountPoint: "/wiki",
					filesystem: new OverlayFs({
						root: options.wikiRoot,
						mountPoint: "/",
						allowSymlinks: false,
					}),
				},
				// Read-only like the corpus: attachments are evidence the user supplied,
				// not a scratch space, and nothing written there would survive the turn.
				...(options.uploadsRoot
					? [
							{
								mountPoint: "/uploads",
								filesystem: new OverlayFs({
									root: options.uploadsRoot,
									mountPoint: "/",
									readOnly: true,
									allowSymlinks: false,
								}),
							},
						]
					: []),
			],
		});
		this.bash = new Bash({
			fs: this.filesystem,
			cwd: "/",
			env: { HOME: "/" },
			defenseInDepth: true,
			executionLimits: WIKI_VFS_EXECUTION_LIMITS,
		});
	}

	exec(command: string, options?: ExecOptions): Promise<ExecResult> {
		return this.bash.exec(command, options);
	}

	readText(path: string): Promise<string> {
		return this.filesystem.readFile(path, "utf8");
	}

	async readBuffer(path: string): Promise<Buffer> {
		return Buffer.from(await this.filesystem.readFileBuffer(path));
	}

	exists(path: string): Promise<boolean> {
		return this.filesystem.exists(path);
	}

	stat(path: string): Promise<FsStat> {
		return this.filesystem.stat(path);
	}

	writeText(path: string, content: string): Promise<void> {
		return this.filesystem.writeFile(path, content);
	}

	mkdir(path: string): Promise<void> {
		return this.filesystem.mkdir(path, { recursive: true });
	}

	resolvePath(base: string, path: string): string {
		return this.filesystem.resolvePath(base, path);
	}

	startObserving(): void {
		this.filesystem.startObserving();
	}

	stopObserving(): VfsObservations {
		return this.filesystem.stopObserving();
	}
}

export async function createWikiVfs(options: WikiVfsOptions): Promise<WikiVfs> {
	return new WikiVfs(options);
}
