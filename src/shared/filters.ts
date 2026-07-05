import type { TranslationAction } from "./types";

export const COMMON_ABBREVIATIONS = [
  "AI",
  "API",
  "SDK",
  "HTML",
  "CSS",
  "CPU",
  "GPU",
  "JSON",
  "XML",
  "URL",
  "HTTP",
  "HTTPS",
  "SQL",
  "UI",
  "UX",
  "LLM"
];

export type TextClassification = {
  action: TranslationAction;
  reason: string;
};

const URL_RE = /^(https?:\/\/|www\.)\S+$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VERSION_OR_ID_RE = /^v?\d+(\.\d+){1,4}(-[a-z0-9.]+)?$/i;
const CODE_LIKE_RE =
  /(^\s*(const|let|var|function|class|import|export)\s+|[{}]|\w+\([^)]*\)|=>|<\/?[a-z][\s\S]*>)/i;

export const normalizeText = (text: string): string =>
  text.replace(/\s+/g, " ").trim();

export const isMostlyEnglish = (text: string): boolean => {
  const normalized = normalizeText(text);
  if (!normalized) return false;
  const englishLetters = normalized.match(/[A-Za-z]/g)?.length ?? 0;
  return englishLetters / normalized.length >= 0.45;
};

export const classifyText = (text: string): TextClassification => {
  const normalized = normalizeText(text);

  if (!normalized) return { action: "skip", reason: "empty" };
  if (URL_RE.test(normalized)) return { action: "skip", reason: "url" };
  if (EMAIL_RE.test(normalized)) return { action: "skip", reason: "email" };
  if (VERSION_OR_ID_RE.test(normalized)) {
    return { action: "skip", reason: "version-or-id" };
  }
  if (COMMON_ABBREVIATIONS.includes(normalized)) {
    return { action: "preserve", reason: "common-abbreviation" };
  }
  if (/^[A-Z]{2,5}$/.test(normalized)) {
    return { action: "skip", reason: "short-uppercase-fragment" };
  }
  if (CODE_LIKE_RE.test(normalized)) {
    return { action: "skip", reason: "code-like" };
  }
  if (normalized.length < 4 || !isMostlyEnglish(normalized)) {
    return { action: "skip", reason: "not-enough-english" };
  }

  return { action: "translate", reason: "meaningful-english" };
};

export const shouldTranslateText = (text: string): boolean =>
  classifyText(text).action === "translate";
