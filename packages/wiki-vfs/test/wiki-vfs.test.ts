import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWikiVfs } from "../src/index.js";

let scratch: string;
let corpusRoot: string;
let wikiRoot: string;

beforeEach(async () => {
	scratch = await mkdtemp(path.join(tmpdir(), "wiki-vfs-"));
	corpusRoot = path.join(scratch, "corpus");
	wikiRoot = path.join(scratch, "wiki");
	await mkdir(path.join(corpusRoot, "NS800RT102x"), { recursive: true });
	await mkdir(path.join(wikiRoot, "pages"), { recursive: true });
	await writeFile(path.join(corpusRoot, "NS800RT102x", "manual.md"), "ADC trigger\nregister value\n", "utf8");
	await writeFile(path.join(wikiRoot, "pages", "index.md"), "seed\n", "utf8");
});

afterEach(() => {
	scratch = "";
});

describe("WikiVfs", () => {
	it("searches the corpus with rg and records the source file read", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
		vfs.startObserving();

		const result = await vfs.exec('rg -n "ADC" /corpus/NS800RT102x');
		const observations = vfs.stopObserving();

		expect(result.exitCode).toBe(0);
		expect(result.stdout).toContain("/corpus/NS800RT102x/manual.md:1:ADC trigger");
		expect(observations.readFiles).toContain("/corpus/NS800RT102x/manual.md");
	});

	it("keeps wiki writes in memory and reports the changed path", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
		vfs.startObserving();

		const result = await vfs.exec("printf 'draft\\n' > /wiki/pages/new.md");
		const observations = vfs.stopObserving();

		expect(result.exitCode).toBe(0);
		expect(await vfs.readText("/wiki/pages/new.md")).toBe("draft\n");
		await expect(readFile(path.join(wikiRoot, "pages", "new.md"), "utf8")).rejects.toThrow();
		expect(observations.changedPaths).toEqual(["/wiki/pages/new.md"]);
	});

	it("rejects writes beneath the corpus mount", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });

		const result = await vfs.exec("echo pwned > /corpus/evil.md").catch((error: Error) => error);

		if (result instanceof Error) {
			expect(result.message).toMatch(/EROFS|read-only/i);
		} else {
			expect(result.exitCode).not.toBe(0);
			expect(result.stderr).toMatch(/EROFS|read-only/i);
		}
	});

	it("cannot see or traverse to host paths", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });

		for (const command of ["cat /etc/passwd", "cat ../../etc/passwd", "cd / && cat etc/passwd"]) {
			const result = await vfs.exec(command);
			expect(result.exitCode).not.toBe(0);
			expect(result.stdout).not.toContain("root:");
		}
	});

	it("blocks symlinks in an overlay mount", async () => {
		const outside = path.join(scratch, "outside.txt");
		await writeFile(outside, "secret", "utf8");
		await symlink(outside, path.join(corpusRoot, "NS800RT102x", "escape"));
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });

		const result = await vfs.exec("cat /corpus/NS800RT102x/escape");

		expect(result.exitCode).not.toBe(0);
		expect(result.stdout).not.toContain("secret");
	});

	it("bounds infinite loops and output flooding", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });

		const result = await vfs.exec("while true; do echo x; done");

		expect(result.stderr).toMatch(/too many iterations|too many commands|output size/i);
		expect(result.stdout.length + result.stderr.length).toBeLessThanOrEqual(1024 * 1024 + 4096);
	});
});

describe("uploads mount", () => {
	it("exposes attached files read-only at /uploads", async () => {
		const uploadsRoot = path.join(scratch, "uploads");
		await mkdir(uploadsRoot, { recursive: true });
		await writeFile(path.join(uploadsRoot, "boot.log"), "EPWM fault at tick 42\n", "utf8");

		const vfs = await createWikiVfs({ corpusRoot, wikiRoot, uploadsRoot });

		const listed = await vfs.exec("ls /uploads");
		expect(listed.stdout).toContain("boot.log");

		const grepped = await vfs.exec('rg -n "EPWM fault" /uploads/boot.log');
		expect(grepped.stdout).toContain("1:EPWM fault at tick 42");

		await expect(vfs.exec("echo nope > /uploads/boot.log")).rejects.toThrow(/read-only|EROFS/i);
	});

	it("has no /uploads mount when nothing was attached", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
		expect(await vfs.exists("/uploads/anything.log")).toBe(false);
	});
});
