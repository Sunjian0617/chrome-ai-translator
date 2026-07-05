import { cp, mkdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(root, "dist");

const copyFile = async (from, to) => {
  await mkdir(dirname(to), { recursive: true });
  await cp(from, to);
};

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

const entries = [
  {
    entryPoints: [join(root, "src/background/service-worker.ts")],
    outfile: join(dist, "background/service-worker.js"),
    platform: "browser",
    format: "esm"
  },
  {
    entryPoints: [join(root, "src/content/content-script.ts")],
    outfile: join(dist, "content/content-script.js"),
    platform: "browser",
    format: "iife",
    globalName: "ChromeAiTranslatorContent"
  },
  {
    entryPoints: [join(root, "src/popup/popup.ts")],
    outfile: join(dist, "popup.js"),
    platform: "browser",
    format: "iife",
    globalName: "ChromeAiTranslatorPopup"
  },
  {
    entryPoints: [join(root, "src/options/options.ts")],
    outfile: join(dist, "options.js"),
    platform: "browser",
    format: "iife",
    globalName: "ChromeAiTranslatorOptions"
  }
];

for (const options of entries) {
  await esbuild.build({
    ...options,
    bundle: true,
    sourcemap: true,
    target: ["chrome116"],
    logLevel: "info"
  });
}

await copyFile(join(root, "public/manifest.json"), join(dist, "manifest.json"));
await copyFile(join(root, "public/popup.html"), join(dist, "popup.html"));
await copyFile(join(root, "public/options.html"), join(dist, "options.html"));
await cp(join(root, "public/icons"), join(dist, "icons"), { recursive: true });

for (const stylesheet of ["popup.css", "options.css", "content.css"]) {
  await copyFile(join(root, "src/styles", stylesheet), join(dist, stylesheet));
}
