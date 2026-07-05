import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

describe("build output", () => {
  it("creates a loadable MV3 extension with automatic content scripts", () => {
    execFileSync("npm", ["run", "build"], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe"
    });

    for (const file of [
      "dist/manifest.json",
      "dist/background/service-worker.js",
      "dist/content/content-script.js",
      "dist/popup.html",
      "dist/options.html",
      "dist/icons/icon-16.png",
      "dist/icons/icon-32.png",
      "dist/icons/icon-48.png",
      "dist/icons/icon-128.png",
      "README.md",
      "PRIVACY.md",
      "test-pages/article.html",
      "test-pages/technical.html",
      "test-pages/abbreviations.html",
      "test-pages/dynamic.html"
    ]) {
      expect(existsSync(join(root, file)), file).toBe(true);
    }

    const manifest = JSON.parse(
      readFileSync(join(root, "dist/manifest.json"), "utf8")
    );
    expect(manifest.host_permissions).toEqual([
      "https://api.openai.com/*",
      "https://api.deepseek.com/*",
      "https://generativelanguage.googleapis.com/*",
      "https://api.siliconflow.cn/*",
      "https://api.minimax.chat/*",
      "https://api.moonshot.cn/*",
      "https://open.bigmodel.cn/*",
      "http://localhost/*",
      "http://127.0.0.1/*"
    ]);
    expect(manifest.optional_host_permissions).toEqual([
      "https://*/*",
      "http://*/*"
    ]);
    expect(manifest.content_scripts).toEqual([
      {
        matches: ["http://*/*", "https://*/*"],
        js: ["content/content-script.js"],
        css: ["content.css"],
        run_at: "document_idle"
      }
    ]);
    expect(manifest.icons).toEqual({
      "16": "icons/icon-16.png",
      "32": "icons/icon-32.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png"
    });
    expect(manifest.action.default_icon).toEqual(manifest.icons);
  });
});
