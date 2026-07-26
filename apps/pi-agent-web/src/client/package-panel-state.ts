import type { PackageScope, PackageType } from "../shared/types.js";

export interface PackagePanelState {
	packagePage: number;
	packageQuery: string;
	packageScope: PackageScope;
	packageType: PackageType | "all";
}

export function changePackageScope(state: PackagePanelState, scope: PackageScope): PackagePanelState {
	return { ...state, packageScope: scope };
}

export function changePackageQuery(state: PackagePanelState, query: string): PackagePanelState {
	return { ...state, packageQuery: query, packagePage: 1 };
}

export function changePackageType(state: PackagePanelState, type: PackageType | "all"): PackagePanelState {
	return { ...state, packageType: type, packagePage: 1 };
}

export function changePackagePage(state: PackagePanelState, page: number): PackagePanelState {
	return { ...state, packagePage: Math.max(1, page) };
}
