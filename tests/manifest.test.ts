import { describe, expect, it } from "vitest";
import manifest from "../public/manifest.json";

describe("manifest", () => {
  it("uses Manifest V3 and automatically loads the content script on web pages", () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual([
      "activeTab",
      "storage",
      "contextMenus",
      "commands",
      "scripting"
    ]);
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
  });

  it("declares the core extension surfaces", () => {
    expect(manifest.background?.service_worker).toBe("background/service-worker.js");
    expect(manifest.action?.default_popup).toBe("popup.html");
    expect(manifest.action?.default_icon).toEqual({
      "16": "icons/icon-16.png",
      "32": "icons/icon-32.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png"
    });
    expect(manifest.icons).toEqual({
      "16": "icons/icon-16.png",
      "32": "icons/icon-32.png",
      "48": "icons/icon-48.png",
      "128": "icons/icon-128.png"
    });
    expect(manifest.options_page).toBe("options.html");
    expect(manifest.commands).toHaveProperty("translate-selection");
    expect(manifest.commands).toHaveProperty("translate-page");
  });
});
