import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [tailwindcss()],
	define: {
		process: { env: {} },
	},
	server: {
		proxy: {
			"/api": {
				target: "http://localhost:3001",
				changeOrigin: true,
				configure(proxy) {
					proxy.on("proxyRes", (proxyRes) => {
						const ct = proxyRes.headers["content-type"];
						if (ct && String(ct).includes("text/event-stream")) {
							proxyRes.headers["x-accel-buffering"] = "no";
							proxyRes.headers["cache-control"] = "no-cache, no-transform";
						}
					});
				},
			},
		},
	},
});
