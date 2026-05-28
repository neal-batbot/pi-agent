import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./supabase-schema.js";

export type SupabaseTraceDb = ReturnType<typeof createSupabaseTraceDb>;

export function requireSupabaseDatabaseUrl(): string {
	const connectionString = process.env.TRACE_COLLECTOR_SUPABASE_DATABASE_URL ?? process.env.DATABASE_URL;
	if (!connectionString) {
		throw new Error("TRACE_COLLECTOR_SUPABASE_DATABASE_URL or DATABASE_URL is required for Supabase Drizzle access");
	}
	return connectionString;
}

export function createSupabaseTraceDb(connectionString = requireSupabaseDatabaseUrl()) {
	const client = postgres(connectionString, {
		prepare: false,
		max: 1,
		idle_timeout: 20,
		connect_timeout: 5,
	});

	return drizzle(client, { schema });
}
