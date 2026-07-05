import type { PageContext } from "./types";

type PageContextInput = {
  title?: string;
  headings?: string[];
  description?: string;
  paragraphs?: string[];
};

const compact = (value: string): string => value.replace(/\s+/g, " ").trim();

const meaningful = (value: string): boolean => compact(value).length >= 24;

export const detectDomainHints = (summary: string): string[] => {
  const lower = summary.toLowerCase();
  const hints = new Set<string>();

  if (
    /\b(ai|model|llm|agent|retrieval|generation|embedding|prompt)\b/.test(lower)
  ) {
    hints.add("AI");
  }
  if (/\b(api|sdk|architecture|documentation|latency|cache|code)\b/.test(lower)) {
    hints.add("技术文档");
  }
  if (/\b(finance|market|stock|revenue|earnings)\b/.test(lower)) {
    hints.add("金融");
  }
  if (/\b(medical|clinical|patient|diagnosis|therapy)\b/.test(lower)) {
    hints.add("医学");
  }
  if (/\b(legal|court|contract|policy|regulation)\b/.test(lower)) {
    hints.add("法律");
  }

  return [...hints];
};

export const buildPageContext = (input: PageContextInput): PageContext => {
  const parts = [
    input.title ? `标题：${compact(input.title)}` : "",
    input.description ? `描述：${compact(input.description)}` : "",
    ...(input.headings ?? [])
      .map(compact)
      .filter(Boolean)
      .slice(0, 4)
      .map((heading) => `标题层级：${heading}`),
    ...(input.paragraphs ?? [])
      .map(compact)
      .filter(meaningful)
      .slice(0, 4)
      .map((paragraph) => `正文段落：${paragraph}`)
  ].filter(Boolean);

  const summary = parts.join("\n").slice(0, 900);

  return {
    summary,
    domainHints: detectDomainHints(summary),
    sourceLanguage: "en"
  };
};
