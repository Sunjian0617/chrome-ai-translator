/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import {
  getHostPermissionPattern,
  fillOptionsForm,
  readOptionsForm
} from "../../src/options/options";

describe("options page form", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <form id="options-form">
        <select id="provider"></select>
        <input id="api-key" />
        <input id="base-url" />
        <input id="model" />
        <select id="target-language">
          <option value="zh-CN">Simplified Chinese</option>
          <option value="zh-TW">Traditional Chinese</option>
          <option value="ja">Japanese</option>
          <option value="ko">Korean</option>
          <option value="custom">Custom</option>
        </select>
        <label>
          <input id="selection-auto-translate" type="checkbox" />
          Enable selected-text auto translation
        </label>
        <select id="selection-trigger-key">
          <option value="Control">Ctrl</option>
          <option value="Alt">Alt</option>
          <option value="Shift">Shift</option>
          <option value="Meta">Command</option>
          <option value="custom">Custom</option>
        </select>
        <input id="selection-custom-trigger-key" />
        <input id="page-translate-shortcut" />
        <p id="status"></p>
      </form>
    `;
  });

  it("renders provider choices without Claude or OpenRouter", () => {
    fillOptionsForm(document, DEFAULT_SETTINGS);

    const provider = document.querySelector<HTMLSelectElement>("#provider");
    const values = [...(provider?.options ?? [])].map((option) => option.value);

    expect(values).toContain("deepseek");
    expect(values).toContain("siliconflow");
    expect(values).toContain("minimax");
    expect(values).toContain("kimi");
    expect(values).toContain("glm");
    expect(values).not.toContain("claude");
    expect(values).not.toContain("openrouter");
  });

  it("reads the active provider fields while preserving other provider settings", () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      providers: {
        ...DEFAULT_SETTINGS.providers,
        openai: {
          ...DEFAULT_SETTINGS.providers.openai,
          apiKey: "existing-openai-api-key"
        }
      }
    };
    fillOptionsForm(document, settings);

    document.querySelector<HTMLSelectElement>("#provider")!.value = "kimi";
    document.querySelector<HTMLInputElement>("#api-key")!.value =
      "test-kimi-api-key";
    document.querySelector<HTMLInputElement>("#base-url")!.value =
      "https://api.moonshot.cn/v1";
    document.querySelector<HTMLInputElement>("#model")!.value = "moonshot-v1-8k";

    const updated = readOptionsForm(document, settings);

    expect(updated.activeProviderId).toBe("kimi");
    expect(updated.providers.openai.apiKey).toBe("existing-openai-api-key");
    expect(updated.providers.kimi.apiKey).toBe("test-kimi-api-key");
  });

  it("reads preset and custom selected-text trigger keys", () => {
    fillOptionsForm(document, {
      ...DEFAULT_SETTINGS,
      selectionTriggerKey: "Alt",
      selectionCustomTriggerKey: "x"
    });

    expect(
      document.querySelector<HTMLSelectElement>("#selection-trigger-key")!.value
    ).toBe("Alt");
    expect(
      document.querySelector<HTMLInputElement>(
        "#selection-custom-trigger-key"
      )!.value
    ).toBe("x");

    document.querySelector<HTMLSelectElement>("#selection-trigger-key")!.value =
      "custom";
    document.querySelector<HTMLInputElement>(
      "#selection-custom-trigger-key"
    )!.value = "x";

    const updated = readOptionsForm(document, DEFAULT_SETTINGS);

    expect(updated.selectionTriggerKey).toBe("x");
    expect(updated.selectionCustomTriggerKey).toBe("x");
  });

  it("records a custom trigger key from the next key press", () => {
    fillOptionsForm(document, DEFAULT_SETTINGS);
    const triggerSelect = document.querySelector<HTMLSelectElement>(
      "#selection-trigger-key"
    )!;
    const customTriggerInput = document.querySelector<HTMLInputElement>(
      "#selection-custom-trigger-key"
    )!;
    const preventDefault = vi.fn();

    triggerSelect.value = "custom";
    customTriggerInput.dispatchEvent(new FocusEvent("focus"));
    expect(customTriggerInput.value).toBe("正在监听...");

    customTriggerInput.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: " ",
        bubbles: true
      })
    );

    expect(customTriggerInput.value).toBe("Space");
    customTriggerInput.dispatchEvent(
      Object.assign(new KeyboardEvent("keydown", { key: "Enter" }), {
        preventDefault
      })
    );
    expect(preventDefault).toHaveBeenCalled();
    expect(customTriggerInput.value).toBe("Enter");

    customTriggerInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Backspace", bubbles: true })
    );

    expect(customTriggerInput.value).toBe("");
    expect(readOptionsForm(document, DEFAULT_SETTINGS)).toMatchObject({
      selectionTriggerKey: "Control",
      selectionCustomTriggerKey: ""
    });
  });

  it("preserves the last custom trigger key while using a preset trigger", () => {
    fillOptionsForm(document, {
      ...DEFAULT_SETTINGS,
      selectionTriggerKey: "Alt",
      selectionCustomTriggerKey: "x"
    });

    const updated = readOptionsForm(document, DEFAULT_SETTINGS);

    expect(updated.selectionTriggerKey).toBe("Alt");
    expect(updated.selectionCustomTriggerKey).toBe("x");
  });

  it("records only two or three key page translation shortcuts", () => {
    fillOptionsForm(document, DEFAULT_SETTINGS);
    const shortcutInput = document.querySelector<HTMLInputElement>(
      "#page-translate-shortcut"
    )!;
    const status = document.querySelector("#status")!;

    shortcutInput.dispatchEvent(new FocusEvent("focus"));
    expect(shortcutInput.value).toBe("正在监听...");

    shortcutInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "x", bubbles: true })
    );

    expect(shortcutInput.value).toBe("Ctrl + Shift + L");
    expect(status.textContent).toContain("至少需要两个按键");

    shortcutInput.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "l",
        ctrlKey: true,
        altKey: true,
        shiftKey: true,
        bubbles: true
      })
    );

    expect(shortcutInput.value).toBe("Ctrl + Shift + L");
    expect(status.textContent).toContain("最多只能三个按键");

    shortcutInput.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "l",
        ctrlKey: true,
        shiftKey: true,
        bubbles: true
      })
    );

    expect(shortcutInput.value).toBe("Ctrl + Shift + L");
    expect(status.textContent).toContain("已录入网页翻译快捷键");

    const updated = readOptionsForm(document, DEFAULT_SETTINGS);

    expect(updated.pageTranslateShortcut).toBe("Ctrl+Shift+L");

    shortcutInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Delete", bubbles: true })
    );

    expect(shortcutInput.value).toBe("");
    expect(status.textContent).toContain("已清除网页翻译快捷键");
    expect(readOptionsForm(document, DEFAULT_SETTINGS).pageTranslateShortcut).toBe(
      ""
    );
  });

  it("derives optional host permission patterns from custom API URLs", () => {
    expect(getHostPermissionPattern("https://api.example.com/v1")).toBe(
      "https://api.example.com/*"
    );
    expect(getHostPermissionPattern("http://127.0.0.1:8080/v1")).toBe(
      "http://127.0.0.1:8080/*"
    );
    expect(getHostPermissionPattern("not a url")).toBeNull();
  });
});
