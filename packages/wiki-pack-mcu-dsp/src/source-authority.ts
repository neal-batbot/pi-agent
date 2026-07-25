import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DomainPackManifest, SourceTypeDeclaration } from "@wiki-platform/contracts";

// Read rather than imported: JSON import attributes need module "nodenext", and the
// manifest is package data that ships beside dist/ regardless of module resolution.
const manifestPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "pack.manifest.json");

export const packManifest = JSON.parse(readFileSync(manifestPath, "utf8")) as DomainPackManifest;

export const PACK_ID = packManifest.packId;
export const PACK_VERSION = packManifest.packVersion;

/**
 * Which source type is allowed to settle which class of fact.
 *
 * This is the heart of the MCU/DSP pack and the reason the platform refuses to
 * rank sources by recency: an SDK example is newer than a datasheet and is still
 * the wrong authority for an absolute maximum rating. The table is declared in
 * `pack.manifest.json`; this module is the typed view onto it.
 */
export function sourceTypesFor(claimClass: string): SourceTypeDeclaration[] {
	return packManifest.sourceTypes.filter((sourceType) => sourceType.authoritativeFor.includes(claimClass));
}

export function sourceTypeById(id: string): SourceTypeDeclaration | undefined {
	return packManifest.sourceTypes.find((sourceType) => sourceType.id === id);
}

export function isAuthoritative(sourceType: string, claimClass: string): boolean {
	return sourceTypeById(sourceType)?.authoritativeFor.includes(claimClass) ?? false;
}

/**
 * True when the source type is versioned by an SDK release rather than a document
 * revision, which decides whether `sdkVersion` or `revision` pins its evidence.
 */
export function isSdkVersioned(sourceType: string): boolean {
	return sourceTypeById(sourceType)?.versionedBySdk ?? false;
}

/**
 * The corpus records source types with more granularity than the pack declares
 * (`driver_header`, `sdk_example`, `device_header`, …). Everything software-shaped
 * folds into `sdk`, because they share one authority rule and one version axis.
 */
const CORPUS_TO_PACK: Readonly<Record<string, string>> = {
	datasheet: "datasheet",
	reference_manual: "reference_manual",
	user_manual: "reference_manual",
	application_note: "application_note",
	driver_header: "sdk",
	driver_source: "sdk",
	device_header: "sdk",
	sdk_device: "sdk",
	sdk_document: "sdk",
	sdk_source: "sdk",
	sdk_example: "sdk",
	sdk_readme: "sdk",
};

export function normalizeSourceType(corpusSourceType: string | null | undefined): string {
	if (!corpusSourceType) {
		return "document";
	}
	return CORPUS_TO_PACK[corpusSourceType] ?? corpusSourceType;
}

/** Corpus source-type filters to send for a pack-level source type. */
export function corpusFiltersFor(packSourceType: string): string[] {
	if (packSourceType === "sdk") {
		return ["sdk"];
	}
	const matches = Object.entries(CORPUS_TO_PACK)
		.filter(([, mapped]) => mapped === packSourceType)
		.map(([corpus]) => corpus);
	return matches.length > 0 ? matches : [packSourceType];
}
