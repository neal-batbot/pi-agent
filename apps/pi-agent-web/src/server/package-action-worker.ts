import type { PackageActionResult } from "../shared/types.js";
import { installPackage, removePackage, updatePackage } from "./package-market.js";
import { decodePackageActionWorkerInput, encodePackageActionWorkerResult } from "./package-process-runner.js";

async function main(): Promise<void> {
	const encoded = process.argv[2];
	if (!encoded) throw new Error("Missing package action worker input");
	const input = decodePackageActionWorkerInput(encoded);
	const result =
		input.action === "install"
			? await runMutation(input)
			: input.action === "remove"
				? await runMutation(input)
				: await updatePackage(input.workspacePath, input.source);
	process.stdout.write(`${encodePackageActionWorkerResult(result)}\n`);
}

async function runMutation(
	input: ReturnType<typeof decodePackageActionWorkerInput> & { action: "install" | "remove" },
): Promise<PackageActionResult> {
	if (!input.source) throw new Error(`Package ${input.action} requires a source`);
	const request = {
		source: input.source,
		scope: input.scope,
		workspacePath: input.workspacePath,
	};
	return input.action === "install" ? installPackage(request) : removePackage(request);
}

main().catch((error: unknown) => {
	const message = error instanceof Error ? error.stack || error.message : String(error);
	process.stderr.write(`${message}\n`);
	process.exitCode = 1;
});
