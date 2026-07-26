import { defineConfig } from "drizzle-kit";

export default defineConfig({
	schema: "./src/supabase-schema.ts",
	out: "./drizzle",
	dialect: "postgresql",
	dbCredentials: {
		url: process.env.TRACE_COLLECTOR_SUPABASE_DATABASE_URL ?? process.env.DATABASE_URL ?? "",
	},
});
