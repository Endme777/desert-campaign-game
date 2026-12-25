// One self-contained page: after Vite writes the build, its scripts and styles are put inside index.html and the
// separate files removed, so the game opens with a double-click from disk, with no server. Plain JavaScript, as it
// uses Node's own modules, whose types the project does not install.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** @returns {import("vite").Plugin} */
export function singleFile() {
  let outDir = "";
  return {
    name: "single-file",
    apply: "build",
    configResolved(config) {
      outDir = isAbsolute(config.build.outDir) ? config.build.outDir : join(config.root, config.build.outDir);
    },
    // After the files are written, when Vite has made its own last changes to them.
    writeBundle(_options, bundle) {
      const htmlPath = join(outDir, "index.html");
      let page = readFileSync(htmlPath, "utf8");
      for (const name of Object.keys(bundle)) {
        const path = join(outDir, name);
        if (name.endsWith(".js")) {
          const code = readFileSync(path, "utf8").replace(/<\/script/gi, "<\\/script");
          page = page.replace(new RegExp(`<script[^>]*src="[^"]*${escape(name)}"[^>]*></script>`), () => `<script type="module">${code}</script>`);
        } else if (name.endsWith(".css")) {
          page = page.replace(new RegExp(`<link[^>]*href="[^"]*${escape(name)}"[^>]*>`), () => `<style>${readFileSync(path, "utf8")}</style>`);
        } else continue;
        rmSync(path);
      }
      // The bundled packages' licences go into the page too, so that it can be handed on as one file.
      const licences = join(outDir, "third-party-licences.md");
      if (existsSync(licences)) {
        const text = readFileSync(licences, "utf8").replace(/<\/script/gi, "<\\/script");
        page = page.replace("</body>", () => `<script type="text/plain" id="third-party-licences">\n${text}</script>\n</body>`);
        rmSync(licences);
      }
      writeFileSync(htmlPath, page);
      rmSync(join(outDir, "assets"), { recursive: true, force: true });
    },
  };
}
