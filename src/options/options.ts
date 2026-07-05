import {
  DEFAULT_SETTINGS,
  PROVIDER_DEFINITIONS,
  mergeSettings
} from "../shared/defaults";
import {
  formatShortcutForDisplay,
  formatShortcutKeyForDisplay,
  getKeyboardShortcutKeys,
  normalizeShortcutKey,
  serializeShortcutKeys
} from "../shared/shortcuts";
import type { ExtensionSettings, ProviderId } from "../shared/types";

const PRESET_SELECTION_TRIGGER_KEYS = ["Control", "Alt", "Shift", "Meta"];
const LISTENING_TEXT = "正在监听...";
const isClearKey = (key: string): boolean =>
  key === "Backspace" || key === "Delete";

type ChromePermissionsLike = {
  contains(permissions: { origins: string[] }): Promise<boolean>;
  request(permissions: { origins: string[] }): Promise<boolean>;
};

const getElement = <T extends Element>(
  root: Document,
  selector: string
): T => {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`缺少设置页面元素：${selector}`);
  return element;
};

const getSelectedProvider = (root: Document): ProviderId =>
  getElement<HTMLSelectElement>(root, "#provider").value as ProviderId;

const fillProviderFields = (root: Document, settings: ExtensionSettings): void => {
  const provider = settings.providers[getSelectedProvider(root)];
  getElement<HTMLInputElement>(root, "#api-key").value = provider.apiKey;
  getElement<HTMLInputElement>(root, "#base-url").value = provider.baseUrl;
  getElement<HTMLInputElement>(root, "#model").value = provider.model;
};

const fillSelectionTriggerFields = (
  root: Document,
  settings: ExtensionSettings
): void => {
  const triggerKey = settings.selectionTriggerKey.trim();
  const triggerSelect = getElement<HTMLSelectElement>(
    root,
    "#selection-trigger-key"
  );
  const customTriggerInput = getElement<HTMLInputElement>(
    root,
    "#selection-custom-trigger-key"
  );
  const customTriggerKey = settings.selectionCustomTriggerKey.trim();
  customTriggerInput.value = customTriggerKey;
  customTriggerInput.dataset.recordedValue = customTriggerKey;

  if (PRESET_SELECTION_TRIGGER_KEYS.includes(triggerKey)) {
    triggerSelect.value = triggerKey;
    return;
  }

  triggerSelect.value = "custom";
  customTriggerInput.value = triggerKey || customTriggerKey;
  customTriggerInput.dataset.recordedValue = customTriggerInput.value;
};

const fillPageTranslateShortcutField = (
  root: Document,
  settings: ExtensionSettings
): void => {
  const input = getElement<HTMLInputElement>(root, "#page-translate-shortcut");
  input.value = formatShortcutForDisplay(settings.pageTranslateShortcut);
  input.dataset.recordedValue = input.value;
};

const setStatus = (root: Document, message: string): void => {
  const status = root.querySelector("#status");
  if (status) status.textContent = message;
};

const bindSelectionTriggerRecorder = (root: Document): void => {
  const triggerSelect = getElement<HTMLSelectElement>(
    root,
    "#selection-trigger-key"
  );
  const customTriggerInput = getElement<HTMLInputElement>(
    root,
    "#selection-custom-trigger-key"
  );

  customTriggerInput.addEventListener("focus", () => {
    customTriggerInput.dataset.previousValue =
      customTriggerInput.dataset.recordedValue ?? customTriggerInput.value;
    customTriggerInput.value = LISTENING_TEXT;
  });
  customTriggerInput.addEventListener("blur", () => {
    if (customTriggerInput.value === LISTENING_TEXT) {
      customTriggerInput.value =
        customTriggerInput.dataset.recordedValue ??
        customTriggerInput.dataset.previousValue ??
        "";
    }
  });
  customTriggerInput.addEventListener("keydown", (event) => {
    event.preventDefault();
    if (isClearKey(event.key)) {
      customTriggerInput.value = "";
      customTriggerInput.dataset.recordedValue = "";
      setStatus(root, "已清除自定义触发键。");
      return;
    }
    triggerSelect.value = "custom";
    customTriggerInput.value = formatShortcutKeyForDisplay(event.key);
    customTriggerInput.dataset.recordedValue = customTriggerInput.value;
  });
};

const bindPageTranslateShortcutRecorder = (root: Document): void => {
  const shortcutInput = getElement<HTMLInputElement>(
    root,
    "#page-translate-shortcut"
  );

  shortcutInput.addEventListener("focus", () => {
    shortcutInput.dataset.previousValue =
      shortcutInput.dataset.recordedValue ?? shortcutInput.value;
    shortcutInput.value = LISTENING_TEXT;
  });
  shortcutInput.addEventListener("blur", () => {
    if (shortcutInput.value === LISTENING_TEXT) {
      shortcutInput.value =
        shortcutInput.dataset.recordedValue ??
        shortcutInput.dataset.previousValue ??
        "";
    }
  });
  shortcutInput.addEventListener("keydown", (event) => {
    event.preventDefault();
    if (isClearKey(event.key)) {
      shortcutInput.value = "";
      shortcutInput.dataset.recordedValue = "";
      setStatus(root, "已清除网页翻译快捷键。");
      return;
    }
    const keys = getKeyboardShortcutKeys(event);
    if (keys.length < 2) {
      shortcutInput.value =
        shortcutInput.dataset.recordedValue ??
        shortcutInput.dataset.previousValue ??
        "";
      setStatus(root, "网页翻译快捷键至少需要两个按键。");
      return;
    }
    if (keys.length > 3) {
      shortcutInput.value =
        shortcutInput.dataset.recordedValue ??
        shortcutInput.dataset.previousValue ??
        "";
      setStatus(root, "网页翻译快捷键最多只能三个按键。");
      return;
    }

    const shortcut = serializeShortcutKeys(keys);
    shortcutInput.value = formatShortcutForDisplay(shortcut);
    shortcutInput.dataset.recordedValue = shortcutInput.value;
    setStatus(root, `已录入网页翻译快捷键：${shortcutInput.value}`);
  });
};

const getRecordedInputValue = (input: HTMLInputElement): string => {
  if (input.value === LISTENING_TEXT) {
    return (
      input.dataset.recordedValue ??
      input.dataset.previousValue ??
      ""
    ).trim();
  }
  return input.value.trim();
};

const normalizeShortcutInput = (value: string): string =>
  serializeShortcutKeys(
    value
      .split("+")
      .map((key) => normalizeShortcutKey(key))
      .filter(Boolean)
  );

export const fillOptionsForm = (
  root: Document,
  settings: ExtensionSettings
): void => {
  const providerSelect = getElement<HTMLSelectElement>(root, "#provider");
  providerSelect.replaceChildren(
    ...PROVIDER_DEFINITIONS.map((provider) => {
      const option = root.createElement("option");
      option.value = provider.id;
      option.textContent = provider.label;
      return option;
    })
  );
  providerSelect.value = settings.activeProviderId;
  providerSelect.addEventListener("change", () =>
    fillProviderFields(root, settings)
  );

  getElement<HTMLSelectElement>(root, "#target-language").value =
    settings.targetLanguage;
  getElement<HTMLInputElement>(
    root,
    "#selection-auto-translate"
  ).checked = settings.selectionAutoTranslate;
  fillSelectionTriggerFields(root, settings);
  fillPageTranslateShortcutField(root, settings);
  bindSelectionTriggerRecorder(root);
  bindPageTranslateShortcutRecorder(root);
  fillProviderFields(root, settings);
};

export const readOptionsForm = (
  root: Document,
  currentSettings: ExtensionSettings
): ExtensionSettings => {
  const activeProviderId = getSelectedProvider(root);
  const selectedTriggerKey = getElement<HTMLSelectElement>(
    root,
    "#selection-trigger-key"
  ).value;
  const selectionTriggerKey =
    selectedTriggerKey === "custom"
      ? getRecordedInputValue(
          getElement<HTMLInputElement>(root, "#selection-custom-trigger-key")
        ) || DEFAULT_SETTINGS.selectionTriggerKey
      : selectedTriggerKey;
  const selectionCustomTriggerKey = getRecordedInputValue(
    getElement<HTMLInputElement>(root, "#selection-custom-trigger-key")
  );
  const pageTranslateShortcut =
    normalizeShortcutInput(
      getRecordedInputValue(
        getElement<HTMLInputElement>(root, "#page-translate-shortcut")
      )
    );

  return mergeSettings({
    ...currentSettings,
    activeProviderId,
    targetLanguage: getElement<HTMLSelectElement>(root, "#target-language").value,
    selectionAutoTranslate: getElement<HTMLInputElement>(
      root,
      "#selection-auto-translate"
    ).checked,
    selectionTriggerKey,
    selectionCustomTriggerKey,
    pageTranslateShortcut,
    providers: {
      ...currentSettings.providers,
      [activeProviderId]: {
        ...currentSettings.providers[activeProviderId],
        apiKey: getElement<HTMLInputElement>(root, "#api-key").value.trim(),
        baseUrl: getElement<HTMLInputElement>(root, "#base-url").value.trim(),
        model: getElement<HTMLInputElement>(root, "#model").value.trim()
      }
    }
  });
};

const hasChromeStorage = (): boolean =>
  typeof chrome !== "undefined" && Boolean(chrome.storage?.local);

const getChromePermissions = (): ChromePermissionsLike | null => {
  if (typeof chrome === "undefined" || !chrome.permissions) return null;
  return chrome.permissions as ChromePermissionsLike;
};

export const getHostPermissionPattern = (baseUrl: string): string | null => {
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.origin}/*`;
  } catch {
    return null;
  }
};

const requestApiHostPermission = async (
  settings: ExtensionSettings
): Promise<boolean> => {
  const permissions = getChromePermissions();
  if (!permissions) return true;

  const provider = settings.providers[settings.activeProviderId];
  const origin = getHostPermissionPattern(provider.baseUrl);
  if (!origin) return true;

  if (await permissions.contains({ origins: [origin] })) return true;
  return permissions.request({ origins: [origin] });
};

export const bindOptionsPage = async (root: Document = document): Promise<void> => {
  if (!hasChromeStorage()) {
    fillOptionsForm(root, DEFAULT_SETTINGS);
    return;
  }

  const { aiTranslatorSettings } = await chrome.storage.local.get(
    "aiTranslatorSettings"
  );
  let current = mergeSettings(
    aiTranslatorSettings as Partial<ExtensionSettings> | undefined
  );
  fillOptionsForm(root, current);

  root.querySelector("#options-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    void (async () => {
      current = readOptionsForm(root, current);
      const permissionGranted = await requestApiHostPermission(current);
      await chrome.storage.local.set({ aiTranslatorSettings: current });
      const status = root.querySelector("#status");
      if (status) {
        status.textContent = permissionGranted
          ? "设置已保存。"
          : "设置已保存，但接口站点访问权限未授权，翻译请求可能失败。";
      }
    })();
  });

  root.querySelector("#clear-cache")?.addEventListener("click", async () => {
    const all = await chrome.storage.local.get(null);
    const cacheKeys = Object.keys(all).filter((key) =>
      key.startsWith("aiTranslatorCache:")
    );
    if (cacheKeys.length > 0) {
      await chrome.storage.local.remove(cacheKeys);
    }
    const status = root.querySelector("#status");
    if (status) status.textContent = "本地缓存已清空。";
  });
};

if (typeof document !== "undefined") {
  if (document.querySelector("#options-form")) {
    void bindOptionsPage();
  } else {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        if (document.querySelector("#options-form")) {
          void bindOptionsPage();
        }
      },
      { once: true }
    );
  }
}
