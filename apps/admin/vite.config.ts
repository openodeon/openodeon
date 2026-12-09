import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { adminCatalogs, appCatalogs } from "./catalogs.ts";
import { mapAssets } from "./map-assets.ts";
import { siteAssets } from "./site-assets.ts";
import { defineConfig, type Plugin } from "vite";

// The admin is a static single-page app served by the server at /admin (apps/server/src/admin-static.ts).
// `pnpm dev` proxies the API to ODEON_DEV_API (default http://localhost:3000), so the session cookie
// stays first-party.
const api = process.env.ODEON_DEV_API ?? "http://localhost:3000";

/** Writes .br and .gz next to each text file of the build; the server sends them when accepted. */
function precompress(): Plugin {
  let outDir = "dist";
  return {
    name: "odeon-precompress",
    apply: "build",
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      const walk = (dir: string): string[] =>
        readdirSync(dir).flatMap((n) => {
          const p = join(dir, n);
          return statSync(p).isDirectory() ? walk(p) : [p];
        });
      for (const file of walk(outDir)) {
        if (!/\.(js|mjs|css|html|svg|json|wasm)$/.test(file)) continue;
        const data = readFileSync(file);
        if (data.length < 1024) continue;
        writeFileSync(`${file}.gz`, gzipSync(data, { level: 9 }));
        writeFileSync(
          `${file}.br`,
          brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }),
        );
      }
    },
  };
}

export default defineConfig({
  base: "/admin/",
  plugins: [
    react(),
    tailwindcss(),
    adminCatalogs(),
    appCatalogs(),
    siteAssets(),
    mapAssets(),
    precompress(),
  ],
  build: {
    outDir: "dist",
    // Hashed file names under assets/: served as immutable. index.html is never cached.
    assetsDir: "assets",
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
  server: {
    port: Number(process.env.ODEON_ADMIN_DEV_PORT ?? 5173),
    proxy: {
      "/v1": { target: api, changeOrigin: false },
      "/api": { target: api, changeOrigin: false },
    },
  },
});
