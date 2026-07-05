import { describe, expect, it, vi } from "vitest";
import {
  CACHE_KEY_PREFIX,
  SETTINGS_KEY,
  clearTranslationCache,
  createMemoryStorageArea,
  loadSettings,
  saveSettings,
  translateSegmentsForTab,
  validateActiveProvider
} from "../../src/background/service-worker";

describe("service worker settings helpers", () => {
  it("applies default settings only when storage is missing", async () => {
    const storage = createMemoryStorageArea();

    const settings = await loadSettings(storage);

    expect(settings.activeProviderId).toBe("openai");
    expect(settings.providers.openai.model).toBeTruthy();
  });

  it("saves settings without discarding user-entered provider fields", async () => {
    const storage = createMemoryStorageArea({
      [SETTINGS_KEY]: {
        activeProviderId: "openai",
        providers: {
          openai: {
            apiKey: "existing-openai-api-key",
            model: "gpt-existing",
            baseUrl: "https://api.example.com/v1"
          }
        }
      }
    });

    const updated = await saveSettings(storage, {
      activeProviderId: "kimi",
      providers: {
        kimi: {
          apiKey: "test-kimi-api-key",
          model: "moonshot-v1-8k",
          baseUrl: "https://api.moonshot.cn/v1"
        }
      }
    });

    expect(updated.activeProviderId).toBe("kimi");
    expect(updated.providers.openai.apiKey).toBe("existing-openai-api-key");
    expect(updated.providers.kimi.apiKey).toBe("test-kimi-api-key");
  });

  it("clears only translation cache entries", async () => {
    const storage = createMemoryStorageArea({
      [SETTINGS_KEY]: { activeProviderId: "openai" },
      [`${CACHE_KEY_PREFIX}one`]: { translation: "一" },
      unrelated: true
    });

    await clearTranslationCache(storage);

    await expect(storage.get(null)).resolves.toEqual({
      [SETTINGS_KEY]: { activeProviderId: "openai" },
      unrelated: true
    });
  });

  it("returns a settings-required error when the active provider is incomplete", async () => {
    const storage = createMemoryStorageArea();
    const settings = await loadSettings(storage);

    expect(validateActiveProvider(settings)).toEqual({
      ok: false,
      code: "settings_required",
      message: "请先打开设置并配置 API 密钥。"
    });
  });
});

describe("memory storage helper", () => {
  it("matches the chrome.storage.local get/set/remove shape used by the service worker", async () => {
    const storage = createMemoryStorageArea();

    await storage.set({ one: 1, two: 2 });
    await expect(storage.get("one")).resolves.toEqual({ one: 1 });
    await storage.remove(["one"]);

    expect(vi.isMockFunction(storage.get)).toBe(false);
    await expect(storage.get(null)).resolves.toEqual({ two: 2 });
  });
});

describe("service worker translation orchestration", () => {
  const createConfiguredStorage = () =>
    createMemoryStorageArea({
      [SETTINGS_KEY]: {
        activeProviderId: "openai",
        providers: {
          openai: {
            apiKey: "test-openai-api-key",
            model: "gpt-test",
            baseUrl: "https://api.example.com/v1"
          }
        }
      }
    });

  const createFetch = (translations: Record<string, string>) =>
    vi.fn(async (_input: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ content: string }>;
      };
      const payload = JSON.parse(body.messages.at(-1)?.content ?? "{}") as {
        segments?: Array<{ id: string }>;
        selectedText?: string;
      };
      const responseSegments = payload.segments ?? [
        { id: "selection", text: payload.selectedText ?? "" }
      ];
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: responseSegments.map((segment) => ({
                    id: segment.id,
                    action: "translate",
                    translation: translations[segment.id]
                  }))
                })
              }
            }
          ]
        }),
        { status: 200 }
      );
    });

  it("sends page progress and applies translated batches for page mode", async () => {
    const sendMessage = vi.fn(async () => undefined);

    await translateSegmentsForTab({
      tabId: 7,
      segments: [
        {
          id: "one",
          text: "The system retrieves documents and ranks evidence."
        }
      ],
      storage: createConfiguredStorage(),
      sendMessage,
      fetchImpl: createFetch({ one: "系统会检索文档并排序证据。" }) as typeof fetch
    });

    expect(sendMessage).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        type: "pageTranslationStatus",
        state: "translating"
      })
    );
    expect(sendMessage).toHaveBeenCalledWith(7, {
      type: "applyPageTranslations",
      items: [
        {
          id: "one",
          action: "translate",
          translation: "系统会检索文档并排序证据。"
        }
      ]
    });
    expect(sendMessage).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        type: "pageTranslationStatus",
        state: "done"
      })
    );
  });

  it("reuses persistent cached page translations before calling the provider", async () => {
    const storage = createConfiguredStorage();
    const sendMessage = vi.fn(async () => undefined);
    const fetchImpl = createFetch({
      one: "系统会检索文档并排序证据。"
    }) as typeof fetch;
    const text = "The system retrieves documents and ranks evidence.";

    await translateSegmentsForTab({
      tabId: 7,
      segments: [{ id: "one", text }],
      storage,
      sendMessage,
      fetchImpl
    });

    sendMessage.mockClear();

    await translateSegmentsForTab({
      tabId: 7,
      segments: [{ id: "fresh-id", text }],
      storage,
      sendMessage,
      fetchImpl
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(7, {
      type: "applyPageTranslations",
      items: [
        {
          id: "fresh-id",
          action: "translate",
          translation: "系统会检索文档并排序证据。"
        }
      ]
    });
  });

  it("translates page batches with limited concurrency", async () => {
    const storage = createConfiguredStorage();
    const sendMessage = vi.fn(async () => undefined);
    const releaseFetches: Array<() => void> = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const longText = (suffix: string) =>
      `${"The long paragraph explains retrieval, ranking, grounded answers, and latency improvements. ".repeat(35)}${suffix}`;
    const fetchImpl = vi.fn(async (_input: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ content: string }>;
      };
      const payload = JSON.parse(body.messages.at(-1)?.content ?? "{}") as {
        segments: Array<{ id: string }>;
      };
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve) => {
        releaseFetches.push(resolve);
      });
      inFlight -= 1;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: payload.segments.map((segment) => ({
                    id: segment.id,
                    action: "translate",
                    translation: `译文：${segment.id}`
                  }))
                })
              }
            }
          ]
        }),
        { status: 200 }
      );
    });

    const resultPromise = translateSegmentsForTab({
      tabId: 7,
      segments: [
        { id: "one", text: longText("one") },
        { id: "two", text: longText("two") },
        { id: "three", text: longText("three") }
      ],
      storage,
      sendMessage,
      fetchImpl: fetchImpl as typeof fetch
    });

    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(3));
    expect(maxInFlight).toBe(3);

    releaseFetches.splice(0).forEach((release) => release());

    await expect(resultPromise).resolves.toMatchObject({ ok: true });
    expect(maxInFlight).toBe(3);
  });

  it("sends a smaller first page batch so visible translations appear sooner", async () => {
    const fetchImpl = createFetch({
      one: "译文一",
      two: "译文二",
      three: "译文三",
      four: "译文四"
    });
    const text = "The paragraph explains faster progressive translation. ".repeat(10);

    await translateSegmentsForTab({
      tabId: 7,
      segments: [
        { id: "one", text },
        { id: "two", text },
        { id: "three", text },
        { id: "four", text }
      ],
      storage: createConfiguredStorage(),
      sendMessage: vi.fn(async () => undefined),
      fetchImpl: fetchImpl as typeof fetch
    });

    const firstBody = JSON.parse(
      String(fetchImpl.mock.calls[0][1]?.body)
    ) as { messages: Array<{ content: string }> };
    const firstPayload = JSON.parse(
      firstBody.messages.at(-1)?.content ?? "{}"
    ) as { segments: Array<{ id: string }> };

    expect(firstPayload.segments.map((segment) => segment.id)).toEqual(["one"]);
  });

  it("does not send page insertion messages for selection mode", async () => {
    const sendMessage = vi.fn(async () => undefined);

    await translateSegmentsForTab({
      mode: "selection",
      tabId: 7,
      segments: [{ id: "selection", text: "contextual translation" }],
      storage: createConfiguredStorage(),
      sendMessage,
      fetchImpl: createFetch({ selection: "上下文翻译" }) as typeof fetch
    } as Parameters<typeof translateSegmentsForTab>[0] & { mode: "selection" });

    expect(sendMessage).not.toHaveBeenCalledWith(
      7,
      expect.objectContaining({ type: "applyPageTranslations" })
    );
  });

  it("reuses persistent cached selection translations", async () => {
    const storage = createConfiguredStorage();
    const sendMessage = vi.fn(async () => undefined);
    const fetchImpl = createFetch({ selection: "上下文翻译" }) as typeof fetch;

    await translateSegmentsForTab({
      mode: "selection",
      tabId: 7,
      segments: [{ id: "selection", text: "contextual translation" }],
      storage,
      sendMessage,
      fetchImpl
    } as Parameters<typeof translateSegmentsForTab>[0] & { mode: "selection" });

    const second = await translateSegmentsForTab({
      mode: "selection",
      tabId: 7,
      segments: [{ id: "selection", text: "contextual translation" }],
      storage,
      sendMessage,
      fetchImpl
    } as Parameters<typeof translateSegmentsForTab>[0] & { mode: "selection" });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(second).toEqual({
      ok: true,
      items: [
        {
          id: "selection",
          action: "translate",
          translation: "上下文翻译"
        }
      ]
    });
  });

  it("uses the selection prompt for selected Chinese text", async () => {
    let promptPayload: Record<string, unknown> | undefined;
    const fetchImpl = vi.fn(async (_input: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ content: string }>;
      };
      promptPayload = JSON.parse(body.messages.at(-1)?.content ?? "{}") as
        | Record<string, unknown>
        | undefined;

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  items: [
                    {
                      id: "selection",
                      action: "translate",
                      translation: "指根据前后文理解词句的意思。"
                    }
                  ]
                })
              }
            }
          ]
        }),
        { status: 200 }
      );
    });

    await translateSegmentsForTab({
      mode: "selection",
      tabId: 7,
      segments: [{ id: "selection", text: "上下文翻译" }],
      storage: createConfiguredStorage(),
      sendMessage: vi.fn(async () => undefined),
      fetchImpl: fetchImpl as typeof fetch
    } as Parameters<typeof translateSegmentsForTab>[0] & { mode: "selection" });

    expect(promptPayload).toMatchObject({
      task: "划词翻译",
      selectedText: "上下文翻译"
    });
    expect(promptPayload).not.toHaveProperty("segments");
  });
});
