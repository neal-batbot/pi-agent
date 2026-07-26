import { describe, expect, it } from "vitest";
import {
	createMissingPackageTrustError,
	isReservedPackageRoute,
	packageScopeFromValue,
	readOptionalPackageSourceValue,
	readRequiredPackageSource,
} from "../src/server/package-route-request.js";

describe("package route request helpers", () => {
	it("normalizes package scope values", () => {
		expect(packageScopeFromValue("global")).toBe("global");
		expect(packageScopeFromValue("project")).toBe("project");
		expect(packageScopeFromValue("other")).toBe("project");
		expect(packageScopeFromValue(undefined)).toBe("project");
	});

	it("reads required and optional package sources", () => {
		expect(readRequiredPackageSource(" npm:pi-subagents ")).toBe("npm:pi-subagents");
		expect(readRequiredPackageSource("   ")).toBeUndefined();
		expect(readRequiredPackageSource(42)).toBeUndefined();

		expect(readOptionalPackageSourceValue({})).toBeUndefined();
		expect(readOptionalPackageSourceValue({ source: undefined })).toBeUndefined();
		expect(readOptionalPackageSourceValue({ source: " npm:pi-subagents " })).toBe("npm:pi-subagents");
		expect(readOptionalPackageSourceValue({ source: "" })).toBe(false);
	});

	it("guards package detail routes from reserved route names", () => {
		expect(isReservedPackageRoute("catalog")).toBe(true);
		expect(isReservedPackageRoute("install")).toBe(true);
		expect(isReservedPackageRoute("pi-subagents")).toBe(false);
	});

	it("creates explicit trust errors for package mutations", () => {
		expect(
			createMissingPackageTrustError({
				action: "install",
				source: "npm:pi-subagents",
				scope: "project",
				trustAccepted: false,
			}),
		).toEqual({
			error: "Package installation requires explicit trustAccepted confirmation",
			action: "install",
			source: "npm:pi-subagents",
			scope: "project",
		});
		expect(
			createMissingPackageTrustError({
				action: "remove",
				source: "npm:pi-subagents",
				scope: "global",
				trustAccepted: true,
			}),
		).toBeUndefined();
	});
});
