import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Project } from "../shared/types.js";

interface ProjectsFile {
	projects: Project[];
}

function nowIso(): string {
	return new Date().toISOString();
}

async function readProjectsFile(path: string): Promise<ProjectsFile> {
	try {
		const parsed = JSON.parse(await readFile(path, "utf8")) as Partial<ProjectsFile>;
		return { projects: Array.isArray(parsed.projects) ? parsed.projects : [] };
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") {
			return { projects: [] };
		}
		throw error;
	}
}

async function assertDirectory(path: string): Promise<string> {
	const absolutePath = resolve(path);
	const info = await stat(absolutePath);
	if (!info.isDirectory()) {
		throw new Error(`Project path is not a directory: ${path}`);
	}
	return absolutePath;
}

export class ProjectStore {
	private readonly filePath: string;

	constructor(filePath: string) {
		this.filePath = filePath;
	}

	async list(): Promise<Project[]> {
		return (await readProjectsFile(this.filePath)).projects;
	}

	async create(input: { name: string; path: string }): Promise<Project> {
		const projectPath = await assertDirectory(input.path);
		const file = await readProjectsFile(this.filePath);
		if (file.projects.some((project) => project.path === projectPath)) {
			throw new Error(`Project already exists: ${projectPath}`);
		}

		const timestamp = nowIso();
		const project: Project = {
			id: randomUUID(),
			name: input.name.trim() || projectPath.split(/[\\/]/).pop() || projectPath,
			path: projectPath,
			createdAt: timestamp,
			updatedAt: timestamp,
		};
		file.projects.push(project);
		await this.write(file);
		return project;
	}

	async delete(id: string): Promise<void> {
		const file = await readProjectsFile(this.filePath);
		const nextProjects = file.projects.filter((project) => project.id !== id);
		if (nextProjects.length === file.projects.length) {
			throw new Error(`Project not found: ${id}`);
		}
		await this.write({ projects: nextProjects });
	}

	private async write(file: ProjectsFile): Promise<void> {
		await mkdir(dirname(this.filePath), { recursive: true });
		await writeFile(this.filePath, `${JSON.stringify(file, null, 2)}\n`, "utf8");
	}
}
