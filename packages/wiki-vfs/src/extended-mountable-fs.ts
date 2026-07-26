import {
	type CpOptions,
	type FileContent,
	type InitialFiles,
	InMemoryFs,
	MountableFs,
	type MountableFsOptions,
	type RmOptions,
} from "just-bash";

interface ExtendedMountableFsOptions extends Omit<MountableFsOptions, "base"> {
	readonly initialFiles?: InitialFiles;
}

export interface VfsObservations {
	readonly readFiles: string[];
	readonly readDirectories: string[];
	readonly changedPaths: string[];
}

export class ExtendedMountableFs extends MountableFs {
	private readonly base: InMemoryFs;
	private readonly readFiles = new Set<string>();
	private readonly readDirectories = new Set<string>();
	private readonly changedPaths = new Set<string>();
	private observing = false;

	constructor(options: ExtendedMountableFsOptions = {}) {
		const { initialFiles, ...mountOptions } = options;
		const base = new InMemoryFs(initialFiles);
		super({ ...mountOptions, base });
		this.base = base;
	}

	startObserving(): void {
		this.readFiles.clear();
		this.readDirectories.clear();
		this.changedPaths.clear();
		this.observing = true;
	}

	stopObserving(): VfsObservations {
		this.observing = false;
		const observations = {
			readFiles: [...this.readFiles].sort(),
			readDirectories: [...this.readDirectories].sort(),
			changedPaths: [...this.changedPaths].sort(),
		};
		this.readFiles.clear();
		this.readDirectories.clear();
		this.changedPaths.clear();
		return observations;
	}

	override async readFile(
		path: string,
		...args: Parameters<MountableFs["readFile"]> extends [string, ...infer Rest] ? Rest : never
	) {
		if (this.observing) {
			this.readFiles.add(path);
		}
		return super.readFile(path, ...args);
	}

	override async readFileBuffer(path: string): Promise<Uint8Array> {
		if (this.observing) {
			this.readFiles.add(path);
		}
		return super.readFileBuffer(path);
	}

	override async readdir(path: string): Promise<string[]> {
		if (this.observing) {
			this.readDirectories.add(path);
		}
		return super.readdir(path);
	}

	override async writeFile(path: string, content: FileContent): Promise<void> {
		await super.writeFile(path, content);
		this.recordChange(path);
	}

	override async appendFile(path: string, content: FileContent): Promise<void> {
		await super.appendFile(path, content);
		this.recordChange(path);
	}

	override async mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
		await super.mkdir(path, options);
		this.recordChange(path);
	}

	override async rm(path: string, options?: RmOptions): Promise<void> {
		await super.rm(path, options);
		this.recordChange(path);
	}

	override async cp(source: string, destination: string, options?: CpOptions): Promise<void> {
		await super.cp(source, destination, options);
		this.recordChange(destination);
	}

	override async mv(source: string, destination: string): Promise<void> {
		await super.mv(source, destination);
		this.recordChange(source);
		this.recordChange(destination);
	}

	override async chmod(path: string, mode: number): Promise<void> {
		await super.chmod(path, mode);
		this.recordChange(path);
	}

	override async symlink(target: string, linkPath: string): Promise<void> {
		await super.symlink(target, linkPath);
		this.recordChange(linkPath);
	}

	override async link(existingPath: string, newPath: string): Promise<void> {
		await super.link(existingPath, newPath);
		this.recordChange(newPath);
	}

	override async utimes(path: string, atime: Date, mtime: Date): Promise<void> {
		await super.utimes(path, atime, mtime);
		this.recordChange(path);
	}

	mkdirSync(path: string, options?: { recursive?: boolean }): void {
		this.base.mkdirSync(path, options);
	}

	writeFileSync(path: string, content: FileContent): void {
		this.base.writeFileSync(path, content);
	}

	private recordChange(path: string): void {
		if (this.observing) {
			this.changedPaths.add(path);
		}
	}
}
