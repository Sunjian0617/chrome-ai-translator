import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  PROVIDER_DEFINITIONS,
  getProviderDefinition
} from "../../src/shared/defaults";
import {
  COMMON_ABBREVIATIONS,
  classifyText,
  shouldTranslateText
} from "../../src/shared/filters";
import { buildPageContext } from "../../src/shared/context";
import {
  buildPageBatchPrompt,
  buildSelectionPrompt,
  parseTranslationResponse
} from "../../src/shared/prompt";
import { createTranslationBatches } from "../../src/shared/batching";
import { createCacheKey, TranslationMemoryCache } from "../../src/shared/cache";

describe("provider defaults", () => {
  it("includes the approved providers and excludes Claude and OpenRouter", () => {
    const ids = PROVIDER_DEFINITIONS.map((provider) => provider.id);

    expect(ids).toEqual([
      "openai",
      "deepseek",
      "gemini",
      "siliconflow",
      "minimax",
      "kimi",
      "glm",
      "custom-openai-compatible"
    ]);
    expect(ids).not.toContain("claude");
    expect(ids).not.toContain("openrouter");
  });

  it("uses Simplified Chinese and OpenAI as conservative defaults", () => {
    expect(DEFAULT_SETTINGS.targetLanguage).toBe("zh-CN");
    expect(DEFAULT_SETTINGS.activeProviderId).toBe("openai");
    expect(DEFAULT_SETTINGS.selectionAutoTranslate).toBe(true);
    expect(DEFAULT_SETTINGS.selectionTriggerKey).toBe("Control");
    expect(DEFAULT_SETTINGS.selectionCustomTriggerKey).toBe("");
    expect(DEFAULT_SETTINGS.pageTranslateShortcut).toBe("Ctrl+Shift+L");
    expect(getProviderDefinition("gemini")?.transport).toBe("gemini");
  });
});

describe("text filtering", () => {
  it("preserves common abbreviations and technical acronyms", () => {
    expect(COMMON_ABBREVIATIONS).toContain("API");
    expect(classifyText("API").action).toBe("preserve");
    expect(classifyText("SDK").action).toBe("preserve");
    expect(classifyText("GPU").action).toBe("preserve");
  });

  it("skips URLs, emails, code-like snippets, and fragments without enough English", () => {
    expect(classifyText("https://example.com/docs").action).toBe("skip");
    expect(classifyText("support@example.com").action).toBe("skip");
    expect(classifyText("const userId = getUserId();").action).toBe("skip");
    expect(classifyText("OK").action).toBe("skip");
  });

  it("accepts meaningful English sentences for translation", () => {
    const text = "The model improves contextual translation for technical documents.";

    expect(shouldTranslateText(text)).toBe(true);
    expect(classifyText(text)).toMatchObject({ action: "translate" });
  });

  it("does not treat normal prose with a semicolon as code", () => {
    const text = "The page loads more recommendations; each item should still be translated.";

    expect(shouldTranslateText(text)).toBe(true);
    expect(classifyText(text)).toMatchObject({ action: "translate" });
  });
});

describe("page context", () => {
  it("builds a compact context from title, headings, description, and paragraphs", () => {
    const context = buildPageContext({
      title: "AI Agents for Enterprise Search",
      headings: ["Enterprise Search Architecture", "Evaluation"],
      description: "A technical article about retrieval augmented generation.",
      paragraphs: [
        "The system retrieves documents, ranks evidence, and generates a grounded answer.",
        "API latency is reduced through streaming and caching.",
        "Short",
        "The benchmark indicates a significant improvement in latency."
      ]
    });

    expect(context.summary).toContain("AI Agents for Enterprise Search");
    expect(context.summary).toContain("retrieval augmented generation");
    expect(context.summary.length).toBeLessThanOrEqual(900);
    expect(context.domainHints).toEqual(
      expect.arrayContaining(["AI", "技术文档"])
    );
  });
});

describe("prompt construction and parsing", () => {
  it("builds a selection prompt with selected text and nearby context", () => {
    const prompt = buildSelectionPrompt({
      selectedText: "contextual translation",
      targetLanguage: "zh-CN",
      pageContext: {
        summary: "Title: AI translation docs",
        domainHints: ["AI"],
        sourceLanguage: "en"
      },
      nearbyText: "The new model improves contextual translation for technical documents."
    });

    expect(prompt.messages[0].role).toBe("system");
    expect(prompt.messages[1].content).toContain("contextual translation");
    expect(JSON.parse(prompt.messages[1].content)).toMatchObject({
      selectionRules: {
        english: "如果 selectedText 主要是英文，把它翻译成 targetLanguage。",
        chinese: "如果 selectedText 主要是中文，不要翻译，改为用通俗中文解释含义；必要时举例说明。"
      }
    });
    expect(prompt.responseFormat).toBe("json");
  });

  it("omits page context for short selected text to reduce first-token latency", () => {
    const prompt = buildSelectionPrompt({
      selectedText: "cache",
      targetLanguage: "zh-CN",
      pageContext: {
        summary: "Title: AI translation docs",
        domainHints: ["AI"],
        sourceLanguage: "en"
      },
      nearbyText: "The article discusses persistent browser cache."
    });
    const payload = JSON.parse(prompt.messages[1].content) as Record<
      string,
      unknown
    >;

    expect(payload).toMatchObject({
      task: "划词翻译",
      selectedText: "cache"
    });
    expect(payload).not.toHaveProperty("pageContext");
    expect(payload).not.toHaveProperty("nearbyText");
  });

  it("builds a page batch prompt that preserves segment ids", () => {
    const prompt = buildPageBatchPrompt({
      targetLanguage: "zh-CN",
      pageContext: {
        summary: "Title: Enterprise Search",
        domainHints: ["AI"],
        sourceLanguage: "en"
      },
      segments: [
        { id: "s1", text: "The system retrieves documents." },
        { id: "s2", text: "API" }
      ]
    });

    expect(prompt.messages[1].content).toContain('"id":"s1"');
    expect(prompt.messages[1].content).toContain('"id":"s2"');
    expect(prompt.messages[1].content).toContain("translations");
    expect(prompt.messages[1].content).not.toContain("action");
    expect(prompt.messages[1].content).not.toContain("note");
  });

  it("parses valid model JSON and rejects malformed or incomplete responses", () => {
    const parsed = parseTranslationResponse(
      '{"items":[{"id":"s1","action":"translate","translation":"系统会检索文档。"},{"id":"s2","action":"preserve","translation":"API"}]}',
      ["s1", "s2"]
    );

    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]).toMatchObject({
      id: "s1",
      action: "translate",
      translation: "系统会检索文档。"
    });

    expect(() => parseTranslationResponse("not json", ["s1"])).toThrow(
      /合法 JSON/
    );
    expect(() =>
      parseTranslationResponse(
        '{"items":[{"id":"missing","action":"translate","translation":"x"}]}',
        ["s1"]
      )
    ).toThrow(/未预期的段落 ID/);
  });

  it("parses compact page translation maps", () => {
    const parsed = parseTranslationResponse(
      '{"translations":{"s1":"系统会检索文档。","s2":"API"}}',
      ["s1", "s2"]
    );

    expect(parsed.items).toEqual([
      { id: "s1", action: "translate", translation: "系统会检索文档。" },
      { id: "s2", action: "translate", translation: "API" }
    ]);
  });
});

describe("batching", () => {
  it("creates conservative batches without splitting segment text", () => {
    const batches = createTranslationBatches(
      [
        {
          id: "a",
          text: "The first paragraph explains retrieval, ranking, and grounded generation in detail."
        },
        { id: "b", text: "API latency improves." },
        { id: "c", text: "Caching reduces repeated calls." }
      ],
      { maxCharacters: 75 }
    );

    expect(batches).toHaveLength(2);
    expect(batches[0].segments.map((segment) => segment.id)).toEqual(["a"]);
    expect(batches[1].segments.map((segment) => segment.id)).toEqual(["b", "c"]);
  });

  it("creates a smaller first batch for faster first page results", () => {
    const text = "A".repeat(500);
    const batches = createTranslationBatches(
      [
        { id: "a", text },
        { id: "b", text },
        { id: "c", text },
        { id: "d", text }
      ],
      { firstBatchMaxCharacters: 900, maxCharacters: 1600 }
    );

    expect(batches.map((batch) => batch.segments.map((segment) => segment.id))).toEqual([
      ["a"],
      ["b", "c", "d"]
    ]);
  });
});

describe("translation cache", () => {
  it("creates stable cache keys from provider, model, mode, language, context, and text", async () => {
    const input = {
      providerId: "openai",
      model: "gpt-4.1-mini",
      mode: "selection" as const,
      targetLanguage: "zh-CN",
      contextSummary: "Title: AI docs",
      sourceText: "contextual translation"
    };

    await expect(createCacheKey(input)).resolves.toBe(await createCacheKey(input));
    await expect(createCacheKey({ ...input, sourceText: "different" })).resolves.not.toBe(
      await createCacheKey(input)
    );
  });

  it("stores, reads, and clears local memory cache entries", async () => {
    const cache = new TranslationMemoryCache();
    const key = await createCacheKey({
      providerId: "openai",
      model: "gpt-4.1-mini",
      mode: "selection",
      targetLanguage: "zh-CN",
      contextSummary: "Title: AI docs",
      sourceText: "contextual translation"
    });

    cache.set(key, { translation: "上下文翻译" });

    expect(cache.get(key)).toEqual({ translation: "上下文翻译" });
    cache.clear();
    expect(cache.get(key)).toBeUndefined();
  });
});
