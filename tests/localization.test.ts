import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../public/manifest.json";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("Chinese localization", () => {
  it("localizes manifest, popup, and options user-facing text", () => {
    expect(manifest.name).toBe("AI 上下文翻译");
    expect(manifest.description).toContain("划词翻译");
    expect(manifest.action.default_title).toBe("AI 上下文翻译");
    expect(manifest.commands["translate-selection"].description).toBe(
      "翻译选中文本"
    );
    expect(manifest.commands["translate-page"].description).toBe(
      "翻译当前网页"
    );

    const popup = read("public/popup.html");
    expect(popup).toContain("翻译当前网页");
    expect(popup).toContain("恢复原文");
    expect(popup).toContain("设置");
    expect(popup).not.toMatch(/Translate current page|Restore original|Options/);

    const options = read("public/options.html");
    expect(options).toContain("模型供应商");
    expect(options).toContain("API 密钥");
    expect(options).toContain("目标语言");
    expect(options).toContain("清空本地缓存");
    expect(options).not.toMatch(/Provider|API Key|Target language|Clear local cache/);
  });

  it("localizes runtime status, error, card, menu, and model prompt text", () => {
    const files = [
      "src/popup/popup.ts",
      "src/options/options.ts",
      "src/content/content-script.ts",
      "src/background/service-worker.ts",
      "src/background/providers.ts",
      "src/shared/prompt.ts"
    ];
    const combined = files.map(read).join("\n");

    for (const phrase of [
      '"No active tab found."',
      '"Command sent."',
      '"Settings saved."',
      '"Local cache cleared."',
      '"Open settings to configure',
      '"Translation failed. Please try again."',
      '"Selected text translation"',
      '"Copy"',
      '"Retry"',
      '"Close"',
      '"You are a precise web-page translation engine',
      '"Model response must be valid JSON."'
    ]) {
      expect(combined).not.toContain(phrase);
    }

    expect(combined).toContain("未找到当前活动标签页。");
    expect(combined).toContain("已发送，网页右下角会显示进度。");
    expect(combined).toContain("设置已保存。");
    expect(combined).toContain("本地缓存已清空。");
    expect(combined).toContain("复制结果");
    expect(combined).toContain("复制原文");
    expect(combined).toContain("关闭");
    expect(combined).toContain("把英文网页文本翻译成目标语言");
    expect(combined).toContain("中文划词用通俗中文解释");
  });
});
