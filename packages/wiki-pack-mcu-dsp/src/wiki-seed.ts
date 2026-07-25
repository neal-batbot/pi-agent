import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packManifest } from "./source-authority.js";

/** Directory holding the checked-in Wiki Seed pages. */
export function wikiSeedDir(): string {
	return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "wiki-seed");
}

/** Template rules from the pack manifest, in the shape `@wiki-platform/pages` wants. */
export function wikiTemplateRules() {
	return packManifest.wikiPageTemplates.map((template) => ({
		id: template.id,
		requiredFrontmatter: template.requiredFrontmatter,
		requiredSections: template.requiredSections,
	}));
}

/** Every seed page, as `{ relativePath, content }`. */
export function readSeedPages(seedDir = wikiSeedDir()): { relativePath: string; content: string }[] {
	const pagesDir = path.join(seedDir, "pages");
	return walk(pagesDir)
		.filter((file) => file.endsWith(".md"))
		.sort()
		.map((file) => ({
			relativePath: path.relative(seedDir, file).split(path.sep).join("/"),
			content: readFileSync(file, "utf8"),
		}));
}

export interface SeedResult {
	readonly repositoryPath: string;
	readonly commit: string;
	readonly pages: number;
	readonly created: boolean;
}

/**
 * Initializes a Published Wiki repository from the seed.
 *
 * Refuses to touch an existing repository: publication history is the audit trail
 * for what a human approved, and re-seeding over it would erase that.
 */
export function seedWikiRepository(repositoryPath: string, seedDir = wikiSeedDir()): SeedResult {
	const target = path.resolve(repositoryPath);

	if (existsSync(path.join(target, ".git"))) {
		return {
			repositoryPath: target,
			commit: git(target, ["rev-parse", "HEAD"]).trim(),
			pages: readSeedPages(seedDir).length,
			created: false,
		};
	}

	mkdirSync(target, { recursive: true });
	git(target, ["init", "--quiet", "--initial-branch=main"]);
	cpSync(path.join(seedDir, "pages"), path.join(target, "pages"), { recursive: true });
	git(target, ["add", "."]);
	git(target, [
		"-c",
		"user.name=Wiki Platform",
		"-c",
		"user.email=wiki-platform@localhost",
		"commit",
		"--quiet",
		"-m",
		`seed: ${packManifest.packId}@${packManifest.packVersion} Wiki Seed`,
	]);

	return {
		repositoryPath: target,
		commit: git(target, ["rev-parse", "HEAD"]).trim(),
		pages: readSeedPages(seedDir).length,
		created: true,
	};
}

function walk(directory: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(directory)) {
		const full = path.join(directory, entry);
		if (statSync(full).isDirectory()) {
			files.push(...walk(full));
		} else {
			files.push(full);
		}
	}
	return files;
}

function git(cwd: string, args: string[]): string {
	// The inherited git environment is scrubbed: when this runs from inside a git
	// hook, GIT_DIR points at the *calling* repository, and `git init` would
	// re-initialize that instead of the Wiki.
	const env = { ...process.env };
	for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR"]) {
		delete env[key];
	}
	return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env });
}
