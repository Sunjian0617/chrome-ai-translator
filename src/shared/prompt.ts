import type {
  PageContext,
  PromptPayload,
  TranslationItem,
  TranslationResponse,
  TranslationSegment
} from "./types";

type SelectionPromptInput = {
  segmentId?: string;
  selectedText: string;
  targetLanguage: string;
  pageContext: PageContext;
  nearbyText: string;
};

type PageBatchPromptInput = {
  targetLanguage: string;
  pageContext: PageContext;
  segments: TranslationSegment[];
};

const pageSystemMessage =
  "把英文网页文本翻译成目标语言，保留品牌、代码、命令、URL、单位和常见技术缩略词。只返回合法 JSON。";

const selectionSystemMessage =
  "英文划词翻译成目标语言；中文划词用通俗中文解释，必要时举例。保留品牌、代码、命令、URL、单位和常见技术缩略词。只返回合法 JSON。";

const shouldIncludeSelectionContext = (text: string): boolean => {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length >= 18 || /\s/.test(normalized);
};

export const buildSelectionPrompt = (
  input: SelectionPromptInput
): PromptPayload => {
  const includeContext = shouldIncludeSelectionContext(input.selectedText);
  return {
    responseFormat: "json",
    messages: [
      {
        role: "system",
        content: selectionSystemMessage
      },
      {
        role: "user",
        content: JSON.stringify({
          task: "划词翻译",
          targetLanguage: input.targetLanguage,
          selectedText: input.selectedText,
          ...(includeContext
            ? {
                pageContext: input.pageContext,
                nearbyText: input.nearbyText
              }
            : {}),
          selectionRules: {
            english: "如果 selectedText 主要是英文，把它翻译成 targetLanguage。",
            chinese:
              "如果 selectedText 主要是中文，不要翻译，改为用通俗中文解释含义；必要时举例说明。"
          },
          outputSchema: {
            items: [
              {
                id: input.segmentId ?? "selection",
                action: "translate | preserve | skip",
                translation: "英文译文或中文解释",
                note: "可选简短说明"
              }
            ]
          }
        })
      }
    ]
  };
};

export const buildPageBatchPrompt = (
  input: PageBatchPromptInput
): PromptPayload => ({
  responseFormat: "json",
  messages: [
    {
      role: "system",
      content: pageSystemMessage
    },
    {
      role: "user",
      content: JSON.stringify({
        task: "整页分批翻译",
        targetLanguage: input.targetLanguage,
        pageContext: input.pageContext,
        segments: input.segments,
        outputSchema: {
          translations: {
            "段落 ID": "译文或需要保留的原文"
          }
        }
      })
    }
  ]
});

const cleanJson = (raw: string): string =>
  raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "");

const isTranslationAction = (
  value: unknown
): value is TranslationItem["action"] =>
  value === "translate" || value === "preserve" || value === "skip";

export const parseTranslationResponse = (
  raw: string,
  expectedIds: string[]
): TranslationResponse => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanJson(raw));
  } catch {
    throw new Error("模型返回内容必须是合法 JSON。");
  }

  const expected = new Set(expectedIds);

  if (
    typeof parsed === "object" &&
    parsed !== null &&
    typeof (parsed as { translations?: unknown }).translations === "object" &&
    (parsed as { translations?: unknown }).translations !== null &&
    !Array.isArray((parsed as { translations?: unknown }).translations)
  ) {
    const translations = (parsed as { translations: Record<string, unknown> })
      .translations;
    const actualIds = Object.keys(translations);
    for (const id of actualIds) {
      if (!expected.has(id)) {
        throw new Error(`出现未预期的段落 ID：${id}`);
      }
      if (typeof translations[id] !== "string") {
        throw new Error(`段落 ${id} 缺少译文。`);
      }
    }
    for (const id of expected) {
      if (!Object.prototype.hasOwnProperty.call(translations, id)) {
        throw new Error(`缺少段落 ${id} 的翻译条目。`);
      }
    }
    return {
      items: expectedIds.map((id) => ({
        id,
        action: "translate",
        translation: translations[id] as string
      }))
    };
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !Array.isArray((parsed as { items?: unknown }).items)
  ) {
    throw new Error("模型返回内容必须包含 items 数组。");
  }

  const seen = new Set<string>();
  const items = (parsed as { items: unknown[] }).items.map((item) => {
    if (typeof item !== "object" || item === null) {
      throw new Error("每个翻译条目都必须是对象。");
    }
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.id !== "string" || !expected.has(candidate.id)) {
      throw new Error(`出现未预期的段落 ID：${String(candidate.id)}`);
    }
    if (!isTranslationAction(candidate.action)) {
      throw new Error(`段落 ${candidate.id} 的 action 无效。`);
    }
    if (
      candidate.action === "translate" &&
      typeof candidate.translation !== "string"
    ) {
      throw new Error(`段落 ${candidate.id} 缺少译文。`);
    }
    seen.add(candidate.id);

    return {
      id: candidate.id,
      action: candidate.action,
      translation:
        typeof candidate.translation === "string" ? candidate.translation : "",
      note: typeof candidate.note === "string" ? candidate.note : undefined
    };
  });

  for (const id of expected) {
    if (!seen.has(id)) {
      throw new Error(`缺少段落 ${id} 的翻译条目。`);
    }
  }

  return { items };
};
