import { describe, expect, it } from "vitest";
import {
	changePackagePage,
	changePackageQuery,
	changePackageScope,
	changePackageType,
	type PackagePanelState,
} from "../src/client/package-panel-state.js";

describe("package panel state", () => {
	it("updates scope without changing filters", () => {
		expect(changePackageScope(createState(), "global")).toEqual({ ...createState(), packageScope: "global" });
	});

	it("resets pagination when query or type changes", () => {
		const state = createState({ packagePage: 5 });

		expect(changePackageQuery(state, "skill")).toEqual({ ...state, packageQuery: "skill", packagePage: 1 });
		expect(changePackageType(state, "extension")).toEqual({ ...state, packageType: "extension", packagePage: 1 });
	});

	it("keeps package pages one-based", () => {
		expect(changePackagePage(createState({ packagePage: 5 }), 3)).toEqual({ ...createState(), packagePage: 3 });
		expect(changePackagePage(createState({ packagePage: 5 }), 0)).toEqual({ ...createState(), packagePage: 1 });
	});
});

function createState(overrides: Partial<PackagePanelState> = {}): PackagePanelState {
	return {
		packageScope: "project",
		packageQuery: "",
		packageType: "all",
		packagePage: 1,
		...overrides,
	};
}
