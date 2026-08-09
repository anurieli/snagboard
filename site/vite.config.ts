import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const src = (path: string) => fileURLToPath(new URL(`../src/${path}`, import.meta.url));

export default defineConfig({
  // Set SITE_BASE=/snagboard/ when serving from a GitHub Pages project path.
  // With a custom domain the site is at the root and this stays "/".
  base: process.env.SITE_BASE ?? "/",
  plugins: [react()],
  resolve: {
    // One React, from the repo root. This app compiles the library's source, so
    // a second copy in site/node_modules would mean two React instances in one
    // tree and every hook throwing.
    dedupe: ["react", "react-dom"],
    // The demo imports the library by its published names, so every snippet on
    // the page is literally the code a visitor would write. The aliases point
    // at SOURCE rather than dist, so the page can never demo a stale build:
    // there is no build step between changing the library and seeing it here.
    alias: {
      "snagboard/react": src("react/index.ts"),
      "snagboard/server": src("server/index.ts"),
      "snagboard/stores/memory": src("stores/memory.ts"),
      "snagboard/styles.css": src("react/styles.css"),
      snagboard: src("index.ts"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
