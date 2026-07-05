import { createTranslationBatches } from "../shared/batching";
import { createCacheKey } from "../shared/cache";
import { buildPageContext } from "../shared/context";
import {
  DEFAULT_SETTINGS,
  getProviderDefinition,
  mergeSettings
} from "../shared/defaults";
import { buildPageBatchPrompt, buildSelectionPrompt } from "../shared/prompt";
import type {
  CacheKeyInput,
  ExtensionSettings,
  TranslationItem,
  TranslationSegment
} from "../shared/types";
import { callModelProvider, ProviderRequestError } from "./providers";

export const SETTINGS_KEY = "aiTranslatorSettings";
export const CACHE_KEY_PREFIX = "aiTranslatorCache:";
const PAGE_TRANSLATION_CONCURRENCY = 3;
const FIRST_PAGE_BATCH_MAX_CHARACTERS = 900;
const PAGE_BATCH_MAX_CHARACTERS = 1600;

type StorageValues = Record<string, unknown>;

export type StorageAreaLike = {
  get(keys?: null | string | string[] | StorageValues): Promise<StorageValues>;
  set(items: StorageValues): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
};

type SettingsPatch = Partial<Omit<ExtensionSettings, "providers">> & {
  providers?: Partial<
    Record<string, Partial<ExtensionSettings["providers"][keyof ExtensionSettings["providers"]]>>
  >;
};

export const createMemoryStorageArea = (
  initial: StorageValues = {}
): StorageAreaLike => {
  const values = new Map<string, unknown>(Object.entries(initial));

  return {
    async get(keys: null | string | string[] | StorageValues = null) {
      if (keys === null || keys === undefined) {
        return Object.fromEntries(values.entries());
      }
      if (typeof keys === "string") {
        return values.has(keys) ? { [keys]: values.get(keys) } : {};
      }
      if (Array.isArray(keys)) {
        return Object.fromEntries(
          keys.filter((key) => values.has(key)).map((key) => [key, values.get(key)])
        );
      }
      return Object.fromEntries(
        Object.keys(keys).map((key) => [
          key,
          values.has(key) ? values.get(key) : keys[key]
        ])
      );
    },
    async set(items: StorageValues) {
      for (const [key, value] of Object.entries(items)) {
        values.set(key, value);
      }
    },
    async remove(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        values.delete(key);
      }
    }
  };
};

const getDefaultStorage = (): StorageAreaLike => chrome.storage.local;

export const loadSettings = async (
  storage: StorageAreaLike = getDefaultStorage()
): Promise<ExtensionSettings> => {
  const result = await storage.get(SETTINGS_KEY);
  return mergeSettings(result[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined);
};

export const saveSettings = async (
  storage: StorageAreaLike,
  patch: SettingsPatch
): Promise<ExtensionSettings> => {
  const current = await loadSettings(storage);
  const nextProviders = { ...current.providers };

  for (const [id, providerPatch] of Object.entries(patch.providers ?? {})) {
    const providerId = id as keyof ExtensionSettings["providers"];
    nextProviders[providerId] = {
      ...nextProviders[providerId],
      ...providerPatch
    };
  }

  const next = mergeSettings({
    ...current,
    ...patch,
    providers: nextProviders
  });
  await storage.set({ [SETTINGS_KEY]: next });
  return next;
};

export const clearTranslationCache = async (
  storage: StorageAreaLike = getDefaultStorage()
): Promise<void> => {
  const all = await storage.get(null);
  const cacheKeys = Object.keys(all).filter((key) =>
    key.startsWith(CACHE_KEY_PREFIX)
  );
  if (cacheKeys.length > 0) {
    await storage.remove(cacheKeys);
  }
};

export type ProviderValidation =
  | { ok: true }
  | { ok: false; code: "settings_required"; message: string };

export const validateActiveProvider = (
  settings: ExtensionSettings
): ProviderValidation => {
  const provider = settings.providers[settings.activeProviderId];
  const definition = getProviderDefinition(settings.activeProviderId);

  if (!provider?.apiKey.trim()) {
    return {
      ok: false,
      code: "settings_required",
      message: "请先打开设置并配置 API 密钥。"
    };
  }
  if (!provider.model.trim()) {
    return {
      ok: false,
      code: "settings_required",
      message: "请先打开设置并配置模型名称。"
    };
  }
  if (
    (definition?.requiresBaseUrl || provider.transport === "openai-compatible") &&
    !provider.baseUrl.trim()
  ) {
    return {
      ok: false,
      code: "settings_required",
      message: "请先打开设置并配置接口地址。"
    };
  }

  return { ok: true };
};

type TabMessenger = (
  tabId: number,
  message: Record<string, unknown>
) => Promise<unknown>;

type TranslationMode = "page" | "selection";

type CachedTranslationEntry = {
  action: TranslationItem["action"];
  translation: string;
  note?: string;
  createdAt: number;
};

const isCachedTranslationEntry = (
  value: unknown
): value is CachedTranslationEntry => {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<CachedTranslationEntry>;
  return (
    (candidate.action === "translate" ||
      candidate.action === "preserve" ||
      candidate.action === "skip") &&
    typeof candidate.translation === "string"
  );
};

const createTranslationCacheKey = async ({
  settings,
  mode,
  contextSummary,
  segment
}: {
  settings: ExtensionSettings;
  mode: TranslationMode;
  contextSummary: string;
  segment: TranslationSegment;
}): Promise<string> => {
  const provider = settings.providers[settings.activeProviderId];
  const cacheMode: CacheKeyInput["mode"] =
    mode === "selection" ? "selection" : "page_batch";
  const key = await createCacheKey({
    providerId: settings.activeProviderId,
    model: provider.model,
    mode: cacheMode,
    targetLanguage: settings.targetLanguage,
    contextSummary,
    sourceText: segment.text
  });
  return `${CACHE_KEY_PREFIX}${key}`;
};

const readCachedTranslations = async ({
  storage,
  settings,
  mode,
  contextSummary,
  segments
}: {
  storage: StorageAreaLike;
  settings: ExtensionSettings;
  mode: TranslationMode;
  contextSummary: string;
  segments: TranslationSegment[];
}): Promise<{
  cachedItems: TranslationItem[];
  missingSegments: TranslationSegment[];
  cacheKeyBySegmentId: Map<string, string>;
}> => {
  const cacheInputs = await Promise.all(
    segments.map(async (segment) => ({
      segment,
      key: await createTranslationCacheKey({
        settings,
        mode,
        contextSummary,
        segment
      })
    }))
  );
  const cacheKeyBySegmentId = new Map(
    cacheInputs.map(({ segment, key }) => [segment.id, key])
  );
  if (cacheInputs.length === 0) {
    return { cachedItems: [], missingSegments: [], cacheKeyBySegmentId };
  }

  const cachedValues = await storage.get(cacheInputs.map(({ key }) => key));
  const cachedItems: TranslationItem[] = [];
  const missingSegments: TranslationSegment[] = [];

  for (const { segment, key } of cacheInputs) {
    const cached = cachedValues[key];
    if (!isCachedTranslationEntry(cached)) {
      missingSegments.push(segment);
      continue;
    }
    cachedItems.push({
      id: segment.id,
      action: cached.action,
      translation: cached.translation,
      note: cached.note
    });
  }

  return { cachedItems, missingSegments, cacheKeyBySegmentId };
};

const writeTranslationsToCache = async ({
  storage,
  cacheKeyBySegmentId,
  items
}: {
  storage: StorageAreaLike;
  cacheKeyBySegmentId: Map<string, string>;
  items: TranslationItem[];
}): Promise<void> => {
  const updates: StorageValues = {};
  const createdAt = Date.now();

  for (const item of items) {
    const key = cacheKeyBySegmentId.get(item.id);
    if (!key) continue;
    updates[key] = {
      action: item.action,
      translation: item.translation,
      note: item.note,
      createdAt
    } satisfies CachedTranslationEntry;
  }

  if (Object.keys(updates).length > 0) {
    await storage.set(updates);
  }
};

const runWithConcurrency = async <T>(
  entries: T[],
  concurrency: number,
  run: (entry: T, index: number) => Promise<void>
): Promise<void> => {
  let nextIndex = 0;
  let firstError: unknown;
  const workerCount = Math.min(concurrency, entries.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < entries.length && !firstError) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        await run(entries[index], index);
      } catch (error) {
        firstError = error;
      }
    }
  });

  await Promise.all(workers);
  if (firstError) throw firstError;
};

const sendStatus = async (
  tabId: number,
  sendMessage: TabMessenger,
  payload: Record<string, unknown>
): Promise<void> => {
  try {
    await sendMessage(tabId, {
      type: "pageTranslationStatus",
      ...payload
    });
  } catch {
    // 页面可能已经关闭或还未准备好，进度失败不应中断翻译。
  }
};

export const translateSegmentsForTab = async ({
  tabId,
  segments,
  mode = "page",
  storage = getDefaultStorage(),
  sendMessage = chrome.tabs.sendMessage,
  fetchImpl = fetch
}: {
  tabId: number;
  segments: TranslationSegment[];
  mode?: TranslationMode;
  storage?: StorageAreaLike;
  sendMessage?: TabMessenger;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; items: TranslationItem[] } | ProviderValidation> => {
  const settings = await loadSettings(storage);
  const validation = validateActiveProvider(settings);
  if (!validation.ok) {
    if (mode === "page") {
      await sendStatus(tabId, sendMessage, {
        state: "error",
        message: validation.message
      });
    }
    return validation;
  }

  const provider = settings.providers[settings.activeProviderId];
  const context = buildPageContext({
    paragraphs: segments.map((segment) => segment.text)
  });
  const { cachedItems, missingSegments, cacheKeyBySegmentId } =
    await readCachedTranslations({
      storage,
      settings,
      mode,
      contextSummary: context.summary,
      segments
    });
  const items: TranslationItem[] = [];
  if (cachedItems.length > 0) {
    items.push(...cachedItems);
    if (mode === "page") {
      await sendMessage(tabId, {
        type: "applyPageTranslations",
        items: cachedItems
      });
    }
  }
  const batches = createTranslationBatches(missingSegments, {
    firstBatchMaxCharacters: FIRST_PAGE_BATCH_MAX_CHARACTERS,
    maxCharacters: PAGE_BATCH_MAX_CHARACTERS
  });

  await runWithConcurrency(
    batches,
    mode === "page" ? PAGE_TRANSLATION_CONCURRENCY : 1,
    async (batch, index) => {
      if (mode === "page") {
        await sendStatus(tabId, sendMessage, {
          state: "translating",
          message: `正在翻译第 ${index + 1}/${batches.length} 批...`,
          current: index + 1,
          total: batches.length
        });
      }
      const prompt =
        mode === "selection"
          ? buildSelectionPrompt({
              segmentId: batch.segments[0]?.id,
              selectedText: batch.segments
                .map((segment) => segment.text)
                .join("\n"),
              targetLanguage: settings.targetLanguage,
              pageContext: context,
              nearbyText: context.summary
            })
          : buildPageBatchPrompt({
              targetLanguage: settings.targetLanguage,
              pageContext: context,
              segments: batch.segments
            });
      const response = await callModelProvider({
        provider,
        prompt,
        expectedSegmentIds: batch.segments.map((segment) => segment.id),
        fetchImpl
      });
      await writeTranslationsToCache({
        storage,
        cacheKeyBySegmentId,
        items: response.items
      });
      items.push(...response.items);
      if (mode === "page") {
        await sendMessage(tabId, {
          type: "applyPageTranslations",
          items: response.items
        });
      }
    }
  );

  if (mode === "page") {
    await sendStatus(tabId, sendMessage, {
      state: "done",
      message: `已完成 ${items.length} 段翻译。`
    });
  }

  return { ok: true, items };
};

const hasChromeRuntime = (): boolean =>
  typeof chrome !== "undefined" && Boolean(chrome.runtime?.onInstalled);

const injectContentScript = async (tabId: number): Promise<void> => {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/content-script.js"]
  });
  await chrome.scripting.insertCSS({
    target: { tabId },
    files: ["content.css"]
  });
};

if (hasChromeRuntime()) {
  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({
      id: "ai-translator-translate-page",
      title: "翻译当前网页",
      contexts: ["page", "selection"]
    });
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === "ai-translator-translate-page" && tab?.id) {
      void injectContentScript(tab.id).then(() =>
        chrome.tabs.sendMessage(tab.id!, { type: "translatePage" })
      );
    }
  });

  chrome.commands.onCommand.addListener((command) => {
    if (command !== "translate-page" && command !== "translate-selection") return;
    void chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
      if (tab?.id) {
        void injectContentScript(tab.id).then(() =>
          chrome.tabs.sendMessage(tab.id!, {
            type: command === "translate-page" ? "translatePage" : "translateSelection"
          })
        );
      }
    });
  });

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request?.type !== "translateSegments" || !sender.tab?.id) {
      return false;
    }
    translateSegmentsForTab({
      tabId: sender.tab.id,
      mode: request.mode === "selection" ? "selection" : "page",
      segments: request.segments ?? []
    })
      .then(sendResponse)
      .catch((error: unknown) => {
        const message =
          error instanceof ProviderRequestError
            ? error.message
            : "翻译失败，请稍后重试。";
        if (request.mode !== "selection") {
          void chrome.tabs.sendMessage(sender.tab!.id!, {
            type: "pageTranslationStatus",
            state: "error",
            message
          });
        }
        sendResponse({ ok: false, code: "translation_failed", message });
      });
    return true;
  });
}
