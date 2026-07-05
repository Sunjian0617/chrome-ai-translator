type PopupChromeApi = {
  tabs: {
    query(queryInfo: { active: boolean; currentWindow: boolean }): Promise<Array<{ id?: number }>>;
    sendMessage(tabId: number, message: Record<string, unknown>): Promise<unknown>;
  };
  scripting?: {
    executeScript(options: {
      target: { tabId: number };
      files: string[];
    }): Promise<unknown>;
    insertCSS(options: {
      target: { tabId: number };
      files: string[];
    }): Promise<unknown>;
  };
  runtime: {
    openOptionsPage(): void;
  };
};

const getButton = (root: Document, selector: string): HTMLButtonElement | null =>
  root.querySelector<HTMLButtonElement>(selector);

const setStatus = (root: Document, message: string): void => {
  const status = root.querySelector("#status");
  if (status) status.textContent = message;
};

const sendToActiveTab = async (
  root: Document,
  chromeApi: PopupChromeApi,
  message: Record<string, unknown>
): Promise<void> => {
  const [tab] = await chromeApi.tabs.query({
    active: true,
    currentWindow: true
  });
  if (!tab?.id) {
    setStatus(root, "未找到当前活动标签页。");
    return;
  }
  setStatus(root, "正在准备当前页面...");
  await chromeApi.scripting?.executeScript({
    target: { tabId: tab.id },
    files: ["content/content-script.js"]
  });
  await chromeApi.scripting?.insertCSS({
    target: { tabId: tab.id },
    files: ["content.css"]
  });
  const response = chromeApi.tabs.sendMessage(tab.id, message);
  setStatus(root, "已发送，网页右下角会显示进度。");
  await response;
};

export const bindPopupActions = (
  root: Document,
  chromeApi: PopupChromeApi
): void => {
  getButton(root, "#translate-page")?.addEventListener("click", () => {
    void sendToActiveTab(root, chromeApi, { type: "translatePage" });
  });
  getButton(root, "#restore-page")?.addEventListener("click", () => {
    void sendToActiveTab(root, chromeApi, { type: "restorePageTranslations" });
  });
  getButton(root, "#open-options")?.addEventListener("click", () => {
    chromeApi.runtime.openOptionsPage();
  });
};

const hasChromeTabs = (): boolean =>
  typeof chrome !== "undefined" && Boolean(chrome.tabs?.query);

if (typeof document !== "undefined" && hasChromeTabs()) {
  bindPopupActions(document, chrome);
}
