import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import pkg from "./package.json" with { type: "json" };
import { singleFile } from "./single-file.mjs";

/**
 * The playtest build (`vite build --mode playtest`) carries the data files of the finished scenarios;
 * any other file in packages/content/data/ is left out of the bundle.
 */
const PLAYTEST_FILES = [
  "italian-advance-1940.json", "italian-campaign-1940.json", "race-to-tobruk-1941.json", "crusader-1941.json",
  "el-alamein-1942.json", "long-retreat-1942.json", "full-war-1940.json", "full-war-1941.json",
  "map-east.json", "map-west.json", "rail-1941.json", "wells.json",
];

function onlyPlaytestData(): Plugin {
  return {
    name: "only-playtest-data",
    enforce: "pre",
    load(id) {
      const m = /[\\/]content[\\/]data[\\/]([^\\/?]+\.json)/.exec(id);
      if (m && !PLAYTEST_FILES.includes(m[1]!)) return "null"; // still JSON: the JSON plugin turns it into a module
      return null;
    },
  };
}

/** The page title carries the version, so the playtest window reads "Desert Campaign v0.1.0-playtest". */
function versionTitle(version: string): Plugin {
  return { name: "version-title", transformIndexHtml: (html) => html.replace(/<title>[^<]*<\/title>/, `<title>Desert Campaign v${version}</title>`) };
}

/**
 * Modes: "playtest" (the playtest data only), and "single" or "playtest-single" for one self-contained page that
 * opens from disk (see single-file.mjs).
 */
export default defineConfig(({ mode }) => {
  const playtest = mode === "playtest" || mode === "playtest-single";
  const SINGLE = mode === "single" || mode === "playtest-single";
  return {
  plugins: [react(), ...(playtest ? [onlyPlaytestData(), versionTitle(`${pkg.version}-playtest`)] : []), ...(SINGLE ? [singleFile()] : [])],
  // The version shown on the start screen and written into bug reports.
  define: { __APP_VERSION__: JSON.stringify(playtest ? `${pkg.version}-playtest` : pkg.version) },
  // Relative paths so the build also works from a sub-folder or a file share.
  base: "./",
  // PixiJS alone is about 500 kB; that is expected for a WebGL game.
  build: {
    // The licences of the packages bundled into the game have to travel with it.
    license: { fileName: "third-party-licences.md" },
    chunkSizeWarningLimit: SINGLE ? 10_000 : 1500,
    ...(playtest ? { outDir: SINGLE ? "dist-playtest-single" : "dist-playtest" } : SINGLE ? { outDir: "dist-single" } : {}),
    ...(SINGLE ? { modulePreload: false, assetsInlineLimit: Number.MAX_SAFE_INTEGER, cssCodeSplit: false, rollupOptions: { output: { inlineDynamicImports: true } } } : {}),
  },
  };
});
