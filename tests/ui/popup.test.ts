/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindPopupActions } from "../../src/popup/popup";

describe("popup actions", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <button id="translate-page">翻译当前网页</button>
      <button id="restore-page">恢复原文</button>
      <button id="open-options">设置</button>
      <p id="status"></p>
    `;
  });

  it("injects the content script, sends commands, and gives immediate feedback", async () => {
    let resolveSendMessage: (value: unknown) => void = () => {};
    const sendMessage = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveSendMessage = resolve;
        })
    );
    const executeScript = vi.fn(async () => undefined);
    const insertCSS = vi.fn(async () => undefined);
    const chromeApi = {
      tabs: {
        query: vi.fn(async () => [{ id: 42 }]),
        sendMessage
      },
      scripting: {
        executeScript,
        insertCSS
      },
      runtime: {
        openOptionsPage: vi.fn()
      }
    };

    bindPopupActions(document, chromeApi);
    document.querySelector<HTMLButtonElement>("#translate-page")!.click();
    await vi.waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith(42, { type: "translatePage" })
    );
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 42 },
      files: ["content/content-script.js"]
    });
    expect(insertCSS).toHaveBeenCalledWith({
      target: { tabId: 42 },
      files: ["content.css"]
    });
    expect(document.querySelector("#status")?.textContent).toContain("已发送");
    resolveSendMessage({ ok: true, started: true });

    document.querySelector<HTMLButtonElement>("#restore-page")!.click();
    await vi.waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith(42, {
        type: "restorePageTranslations"
      })
    );
  });
});
