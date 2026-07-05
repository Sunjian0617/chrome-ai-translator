import { classifyText, isMostlyEnglish, normalizeText } from "../shared/filters";
import { mergeSettings } from "../shared/defaults";
import {
  isKeyboardShortcutMatch,
  normalizeShortcutKey
} from "../shared/shortcuts";
import type {
  ExtensionSettings,
  TranslationItem,
  TranslationSegment
} from "../shared/types";

export type PageTextSegment = TranslationSegment & {
  element: Element;
};

type SelectionCardInput = {
  sourceText: string;
  translation: string;
  note?: string;
  anchor?: SelectionCardAnchor;
  onCopy?: (translation: string) => void;
};

const isChineseSelectionText = (text: string): boolean =>
  /[\u3400-\u9fff]/.test(normalizeText(text));

type SelectionCardAnchor = {
  x: number;
  y: number;
};

type PageStatusState = "collecting" | "translating" | "done" | "error";

type PageStatusInput = {
  state: PageStatusState;
  message: string;
  current?: number;
  total?: number;
};

type PageExtractionOptions = {
  viewportOnly?: boolean;
  viewportBufferPx?: number;
};

type CachedPageTranslation = {
  translation: string;
  note?: string;
};

const SOURCE_ATTR = "data-ai-translator-source-id";
const TRANSLATION_ATTR = "data-ai-translator-translation";
const CONTENT_BOOTSTRAP_KEY = "__aiTranslatorContentScriptBootstrapped";
const SETTINGS_KEY = "aiTranslatorSettings";
const DEFAULT_VIEWPORT_BUFFER_PX = 600;
const MIN_PAGE_CONTENT_WORDS = 4;
const MAX_PAGE_TRANSLATION_CACHE_SIZE = 500;
const SOCIAL_METADATA_RE =
  /^[A-Za-z0-9 .,'_-]{1,80}\s+@[A-Za-z0-9_]{1,30}\s*(?:[·•]\s*)?(?:\d+\s*[hmwd]|now)$/i;
let nextSourceId = 1;
const pageTranslationCache = new Map<string, CachedPageTranslation>();

const BLOCK_ANCHOR_SELECTOR = [
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "blockquote",
  "figcaption",
  "article",
  "section",
  "main",
  "summary",
  "caption",
  "legend",
  "dd",
  "dt",
  "td",
  "th",
  "div"
].join(",");

const SKIP_ANCESTOR_SELECTOR = [
  "nav",
  "aside",
  "footer",
  "button",
  "input",
  "textarea",
  "select",
  "option",
  "script",
  "style",
  "code",
  "pre",
  "form",
  "svg",
  "[role='button']",
  "[role='menuitem']",
  "[role='tab']",
  "[role='switch']",
  "[contenteditable='true']",
  `[${TRANSLATION_ATTR}]`,
  ".ai-translator-selection-card",
  ".ai-translator-page-status"
].join(",");

const isHidden = (element: Element): boolean => {
  if (!(element instanceof HTMLElement)) return false;
  if (element.hidden || element.getAttribute("aria-hidden") === "true") {
    return true;
  }
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  return style?.display === "none" || style?.visibility === "hidden";
};

const shouldSkipElement = (element: Element): boolean =>
  Boolean(element.closest(SKIP_ANCESTOR_SELECTOR)) || isHidden(element);

const getDocumentForRoot = (root: Document | Element): Document =>
  root.nodeType === 9 ? (root as Document) : (root as Element).ownerDocument;

const getTraversalRoot = (root: Document | Element): Element => {
  if (root.nodeType === 9) {
    const documentRef = root as Document;
    return documentRef.body ?? documentRef.documentElement;
  }
  return root as Element;
};

const findTranslationAnchor = (element: Element): Element | null => {
  const preferred = element.closest(BLOCK_ANCHOR_SELECTOR);
  if (preferred && preferred.tagName.toLowerCase() !== "body") {
    return preferred;
  }
  if (element.matches("a,span,strong,em,b,i")) {
    return element;
  }
  return element.tagName.toLowerCase() === "body" ? null : element;
};

const collectVisibleText = (element: Element): string => {
  const documentRef = element.ownerDocument;
  const walker = documentRef.createTreeWalker(element, 4, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || shouldSkipElement(parent)) return 2;
      return normalizeText(node.textContent ?? "") ? 1 : 2;
    }
  });
  const parts: string[] = [];
  while (walker.nextNode()) {
    parts.push(walker.currentNode.textContent ?? "");
  }
  return normalizeText(parts.join(" "));
};

const getOrCreateSourceId = (element: Element): string => {
  const existing = element.getAttribute(SOURCE_ATTR);
  if (existing) return existing;
  const id = `ai-translator-segment-${nextSourceId++}`;
  element.setAttribute(SOURCE_ATTR, id);
  return id;
};

const countEnglishWords = (text: string): number =>
  normalizeText(text).match(/[A-Za-z][A-Za-z'-]*/g)?.length ?? 0;

const isMeaningfulPageContent = (text: string): boolean =>
  classifyText(text).action === "translate" &&
  countEnglishWords(text) >= MIN_PAGE_CONTENT_WORDS &&
  !SOCIAL_METADATA_RE.test(normalizeText(text));

const isNearViewport = (
  element: Element,
  bufferPx = DEFAULT_VIEWPORT_BUFFER_PX
): boolean => {
  if (!(element instanceof HTMLElement)) return true;
  const rect = element.getBoundingClientRect();
  if (
    rect.top === 0 &&
    rect.bottom === 0 &&
    rect.width === 0 &&
    rect.height === 0
  ) {
    return true;
  }

  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 768;
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1024;
  return (
    rect.bottom >= -bufferPx &&
    rect.top <= viewportHeight + bufferPx &&
    rect.right >= -bufferPx &&
    rect.left <= viewportWidth + bufferPx
  );
};

export const extractPageSegments = (
  root: Document | Element = document,
  options: PageExtractionOptions = {}
): PageTextSegment[] => {
  const documentRef = getDocumentForRoot(root);
  const traversalRoot = getTraversalRoot(root);
  const walker = documentRef.createTreeWalker(traversalRoot, 4, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || shouldSkipElement(parent)) return 2;
      return normalizeText(node.textContent ?? "") ? 1 : 2;
    }
  });
  const anchors = new Map<Element, string>();
  const segments: PageTextSegment[] = [];

  while (walker.nextNode()) {
    const parent = walker.currentNode.parentElement;
    if (!parent) continue;
    const anchor = findTranslationAnchor(parent);
    if (!anchor || anchors.has(anchor) || shouldSkipElement(anchor)) continue;
    if (
      options.viewportOnly &&
      !isNearViewport(anchor, options.viewportBufferPx)
    ) {
      continue;
    }
    anchors.set(anchor, collectVisibleText(anchor));
  }

  for (const [element, text] of anchors.entries()) {
    if (!isMeaningfulPageContent(text)) continue;
    segments.push({
      id: getOrCreateSourceId(element),
      text,
      element
    });
  }

  return segments;
};

const findExistingTranslation = (
  root: ParentNode,
  sourceId: string
): HTMLElement | null =>
  root.querySelector<HTMLElement>(
    `[${TRANSLATION_ATTR}="true"][data-source-id="${sourceId}"]`
  );

const hasExistingTranslation = (segment: PageTextSegment): boolean =>
  Boolean(
    segment.element.parentNode &&
      findExistingTranslation(segment.element.parentNode, segment.id)
  );

const extractUntranslatedPageSegments = (
  options: PageExtractionOptions = {}
): PageTextSegment[] =>
  extractPageSegments(document, options).filter(
    (segment) => !hasExistingTranslation(segment)
  );

const getPageTranslationCacheKey = (text: string): string =>
  normalizeText(text);

const rememberPageTranslation = (
  sourceText: string,
  item: Pick<TranslationItem, "translation" | "note">
): void => {
  const key = getPageTranslationCacheKey(sourceText);
  if (!key || !item.translation.trim()) return;
  pageTranslationCache.set(key, {
    translation: item.translation,
    note: item.note
  });
  while (pageTranslationCache.size > MAX_PAGE_TRANSLATION_CACHE_SIZE) {
    const oldestKey = pageTranslationCache.keys().next().value;
    if (!oldestKey) return;
    pageTranslationCache.delete(oldestKey);
  }
};

const applyCachedPageTranslations = (
  segments: PageTextSegment[]
): { segmentsNeedingRequest: PageTextSegment[]; restoredCount: number } => {
  const cachedSegments: PageTextSegment[] = [];
  const cachedItems: TranslationItem[] = [];
  const segmentsNeedingRequest: PageTextSegment[] = [];

  for (const segment of segments) {
    const cached = pageTranslationCache.get(getPageTranslationCacheKey(segment.text));
    if (!cached?.translation.trim()) {
      segmentsNeedingRequest.push(segment);
      continue;
    }

    cachedSegments.push(segment);
    cachedItems.push({
      id: segment.id,
      action: "translate",
      translation: cached.translation,
      note: cached.note
    });
  }

  if (cachedSegments.length > 0) {
    applyPageTranslations(cachedSegments, cachedItems);
  }

  return {
    segmentsNeedingRequest,
    restoredCount: cachedSegments.length
  };
};

const restoreCachedVisibleTranslations = (
  options: PageExtractionOptions = {}
): { segmentsNeedingRequest: PageTextSegment[]; restoredCount: number } => {
  if (typeof document === "undefined") {
    return { segmentsNeedingRequest: [], restoredCount: 0 };
  }
  return applyCachedPageTranslations(
    extractUntranslatedPageSegments({
      viewportOnly: true,
      viewportBufferPx: options.viewportBufferPx
    })
  );
};

export const applyPageTranslations = (
  segments: PageTextSegment[],
  items: TranslationItem[]
): void => {
  const byId = new Map(segments.map((segment) => [segment.id, segment]));

  for (const item of items) {
    if (item.action !== "translate" || !item.translation.trim()) continue;
    const segment = byId.get(item.id);
    if (!segment) continue;
    rememberPageTranslation(segment.text, item);
    const parent = segment.element.parentNode;
    if (!parent) continue;

    const existing = findExistingTranslation(parent, item.id);
    if (existing) {
      existing.textContent = item.translation;
      continue;
    }

    const translation = segment.element.ownerDocument.createElement("div");
    translation.className = "ai-translator-page-translation";
    translation.setAttribute(TRANSLATION_ATTR, "true");
    translation.setAttribute("data-source-id", item.id);
    translation.textContent = item.translation;
    parent.insertBefore(translation, segment.element.nextSibling);
  }
};

export const restorePageTranslations = (
  root: Document | Element = document
): void => {
  pageTranslationCache.clear();
  root
    .querySelectorAll(`[${TRANSLATION_ATTR}="true"]`)
    .forEach((element) => element.remove());
};

const createButton = (
  documentRef: Document,
  action: string,
  label: string
): HTMLButtonElement => {
  const button = documentRef.createElement("button");
  button.type = "button";
  button.dataset.action = action;
  button.textContent = label;
  return button;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

const positionSelectionCard = (
  card: HTMLElement,
  anchor?: SelectionCardAnchor
): void => {
  if (!anchor) return;

  const viewportWidth = window.innerWidth || 1024;
  const viewportHeight = window.innerHeight || 768;
  const fallbackWidth = 360;
  const fallbackHeight = 180;
  const width = card.offsetWidth || fallbackWidth;
  const height = card.offsetHeight || fallbackHeight;
  const margin = 12;
  const left = clamp(anchor.x, margin, Math.max(margin, viewportWidth - width - margin));
  const top = clamp(anchor.y, margin, Math.max(margin, viewportHeight - height - margin));

  card.style.left = `${Math.round(left)}px`;
  card.style.top = `${Math.round(top)}px`;
  card.style.right = "";
};

const dismissSelectionCards = (): void => {
  document
    .querySelectorAll(".ai-translator-selection-card")
    .forEach((element) => element.remove());
};

const attachOutsideDismiss = (card: HTMLElement): void => {
  const handlePointerDown = (event: PointerEvent | MouseEvent) => {
    if (card.contains(event.target as Node | null)) return;
    card.remove();
    document.removeEventListener("pointerdown", handlePointerDown, true);
  };
  document.addEventListener("pointerdown", handlePointerDown, true);
};

export const renderSelectionCard = ({
  sourceText,
  translation,
  note,
  anchor,
  onCopy
}: SelectionCardInput): HTMLElement => {
  dismissSelectionCards();

  const card = document.createElement("section");
  card.className = "ai-translator-selection-card";
  card.setAttribute("role", "dialog");
  card.setAttribute(
    "aria-label",
    isChineseSelectionText(sourceText) ? "选中文本解释" : "选中文本翻译"
  );

  const title = document.createElement("div");
  title.className = "ai-translator-card-title";
  title.textContent = translation;

  const source = document.createElement("div");
  source.className = "ai-translator-card-source";
  source.textContent = sourceText;

  card.append(title, source);

  if (note) {
    const noteElement = document.createElement("p");
    noteElement.className = "ai-translator-card-note";
    noteElement.textContent = note;
    card.append(noteElement);
  }

  const actions = document.createElement("div");
  actions.className = "ai-translator-card-actions";
  const copy = createButton(document, "copy", "复制结果");
  const copySource = createButton(document, "copy-source", "复制原文");
  const close = createButton(document, "close", "关闭");
  actions.append(copy, copySource, close);
  card.append(actions);

  copy.addEventListener("click", () => {
    onCopy?.(translation);
    copy.textContent = "已复制";
    copy.setAttribute("aria-label", "已复制");
    void navigator.clipboard?.writeText?.(translation);
  });
  copySource.addEventListener("click", () => {
    onCopy?.(sourceText);
    copySource.textContent = "已复制";
    copySource.setAttribute("aria-label", "已复制");
    void navigator.clipboard?.writeText?.(sourceText);
  });
  close.addEventListener("click", () => card.remove());

  document.body.append(card);
  positionSelectionCard(card, anchor);
  attachOutsideDismiss(card);
  return card;
};

export const renderSelectionStatusCard = (
  sourceText: string,
  message: string,
  anchor?: SelectionCardAnchor
): HTMLElement => {
  dismissSelectionCards();

  const card = document.createElement("section");
  card.className = "ai-translator-selection-card";
  card.setAttribute("role", "status");
  card.setAttribute("aria-live", "polite");
  card.setAttribute(
    "aria-label",
    isChineseSelectionText(sourceText) ? "选中文本解释" : "选中文本翻译"
  );

  const title = document.createElement("div");
  title.className = "ai-translator-card-title";
  title.textContent = message;

  const source = document.createElement("div");
  source.className = "ai-translator-card-source";
  source.textContent = sourceText;

  card.append(title, source);
  document.body.append(card);
  positionSelectionCard(card, anchor);
  attachOutsideDismiss(card);
  return card;
};

export const renderPageStatus = ({
  state,
  message,
  current,
  total
}: PageStatusInput): HTMLElement => {
  let status = document.querySelector<HTMLElement>(".ai-translator-page-status");
  if (!status) {
    status = document.createElement("aside");
    status.className = "ai-translator-page-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    document.body.append(status);
  }

  status.dataset.state = state;
  status.textContent = "";

  const messageElement = document.createElement("div");
  messageElement.className = "ai-translator-page-status-message";
  messageElement.textContent = message;
  status.append(messageElement);

  if (typeof current === "number" && typeof total === "number" && total > 0) {
    const progress = document.createElement("div");
    progress.className = "ai-translator-page-status-progress";
    progress.textContent = `${Math.min(current, total)}/${total}`;
    status.append(progress);
  }

  return status;
};

type ContentRequest =
  | { type: "ping" }
  | { type: "extractPageSegments" }
  | { type: "applyPageTranslations"; items: TranslationItem[] }
  | PageStatusInput & { type: "pageTranslationStatus" }
  | { type: "restorePageTranslations" }
  | { type: "restorePage" }
  | { type: "translatePage" }
  | { type: "translateSelection" }
  | {
      type: "showSelectionTranslation";
      sourceText: string;
      translation: string;
      note?: string;
    };

type ContentMessageOptions = {
  sendRuntimeMessage?: (message: Record<string, unknown>) => Promise<{
    ok?: boolean;
    started?: boolean;
    items?: TranslationItem[];
    message?: string;
  }>;
  followupDebounceMs?: number;
  viewportBufferPx?: number;
  selectionAnchor?: SelectionCardAnchor;
};

type SelectionAutoTranslateOptions = ContentMessageOptions & {
  debounceMs?: number;
  getSettings?: () => Promise<SelectionAutoTranslateSettings>;
};

type SelectionAutoTranslateSettings = Pick<
  ExtensionSettings,
  "selectionAutoTranslate" | "selectionTriggerKey"
> &
  Partial<Pick<ExtensionSettings, "pageTranslateShortcut">>;

const getDefaultRuntimeMessenger =
  (): NonNullable<ContentMessageOptions["sendRuntimeMessage"]> =>
  (message: Record<string, unknown>) =>
    chrome.runtime.sendMessage(message) as Promise<{
      ok?: boolean;
      started?: boolean;
      items?: TranslationItem[];
      message?: string;
    }>;

const loadAutoTranslateSettings = async (): Promise<
  Pick<
    ExtensionSettings,
    "selectionAutoTranslate" | "selectionTriggerKey" | "pageTranslateShortcut"
  >
> => {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return {
      selectionAutoTranslate: false,
      selectionTriggerKey: "Control",
      pageTranslateShortcut: ""
    };
  }
  const result = await chrome.storage.local.get(SETTINGS_KEY);
  const settings = mergeSettings(
    result[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined
  );
  return {
    selectionAutoTranslate: settings.selectionAutoTranslate,
    selectionTriggerKey: settings.selectionTriggerKey,
    pageTranslateShortcut: settings.pageTranslateShortcut
  };
};

const shouldTranslateSelectionText = (text: string): boolean => {
  const normalized = normalizeText(text);
  if (!normalized) return false;
  if (/[\u3400-\u9fff]/.test(normalized)) return true;
  if (!/[A-Za-z]/.test(normalized)) return false;
  const classification = classifyText(normalized);
  if (classification.action === "translate") return true;
  return (
    classification.reason === "not-enough-english" &&
    normalized.length >= 2 &&
    isMostlyEnglish(normalized)
  );
};

const getSelectionAnchor = (
  root: Document,
  event?: MouseEvent | KeyboardEvent
): SelectionCardAnchor | undefined => {
  const selection = root.getSelection();
  if (selection && selection.rangeCount > 0) {
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      return {
        x: rect.left,
        y: rect.bottom + 8
      };
    }
  }

  if (event instanceof MouseEvent) {
    return {
      x: event.clientX,
      y: event.clientY + 12
    };
  }

  return undefined;
};

const isConfiguredSelectionTrigger = (
  event: KeyboardEvent,
  configuredKey: string
): boolean => {
  if (event.repeat) return false;
  return normalizeShortcutKey(event.key) === normalizeShortcutKey(configuredKey);
};

let pageFollowupCleanup: (() => void) | undefined;
let pageFollowupRun: ((delay?: number) => void) | undefined;
let pageFollowupInFlight = false;
let pageFollowupPending = false;

const stopPageFollowupTranslation = (): void => {
  pageFollowupCleanup?.();
  pageFollowupCleanup = undefined;
  pageFollowupRun = undefined;
  pageFollowupInFlight = false;
  pageFollowupPending = false;
};

const releasePageFollowupInFlight = (): void => {
  pageFollowupInFlight = false;
  if (pageFollowupPending) {
    pageFollowupPending = false;
    pageFollowupRun?.(0);
  }
};

const translatePageSegments = async (
  segments: PageTextSegment[],
  options: ContentMessageOptions,
  statusMessage?: string
): Promise<number> => {
  const sendRuntimeMessage =
    options.sendRuntimeMessage ?? getDefaultRuntimeMessenger();

  if (statusMessage) {
    renderPageStatus({
      state: "collecting",
      message: statusMessage
    });
  }

  const response = await sendRuntimeMessage({
    type: "translateSegments",
    mode: "page",
    segments: segments.map(({ id, text }) => ({ id, text }))
  });

  if (response.ok && response.items) {
    applyPageTranslations(segments, response.items);
    return response.items.length;
  }

  renderPageStatus({
    state: "error",
    message: response.message ?? "翻译失败，请稍后重试。"
  });
  return 0;
};

const installPageFollowupTranslation = (
  options: ContentMessageOptions = {}
): void => {
  stopPageFollowupTranslation();

  let timer: ReturnType<typeof setTimeout> | undefined;
  let lateTimers: Array<ReturnType<typeof setTimeout>> = [];
  const debounceMs = options.followupDebounceMs ?? 80;

  const clearLateTimers = () => {
    for (const lateTimer of lateTimers) {
      clearTimeout(lateTimer);
    }
    lateTimers = [];
  };

  const run = (delay = debounceMs) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      void (async () => {
        const { segmentsNeedingRequest, restoredCount } =
          restoreCachedVisibleTranslations(options);
        if (segmentsNeedingRequest.length === 0) {
          if (restoredCount > 0) {
            renderPageStatus({
              state: "done",
              message: `已恢复 ${restoredCount} 段已翻译内容。`
            });
          }
          return;
        }

        if (pageFollowupInFlight) {
          pageFollowupPending = true;
          return;
        }

        pageFollowupInFlight = true;
        try {
          const translatedCount = await translatePageSegments(
            segmentsNeedingRequest,
            options,
            `发现 ${segmentsNeedingRequest.length} 段可见正文，正在翻译...`
          );
          if (translatedCount > 0) {
            renderPageStatus({
              state: "done",
              message: `已翻译 ${translatedCount} 段可见内容。`
            });
          }
        } catch (error) {
          renderPageStatus({
            state: "error",
            message:
              error instanceof Error ? error.message : "翻译失败，请稍后重试。"
          });
        } finally {
          releasePageFollowupInFlight();
        }
      })();
    }, delay);
  };
  pageFollowupRun = run;

  const scheduleRun = () => {
    restoreCachedVisibleTranslations(options);
    run();
    clearLateTimers();
    lateTimers = [400, 1200].map((delay) =>
      setTimeout(() => run(0), delay)
    );
  };
  const observer =
    typeof MutationObserver !== "undefined"
      ? new MutationObserver(scheduleRun)
      : undefined;
  observer?.observe(document.body, {
    childList: true,
    characterData: true,
    subtree: true
  });
  window.addEventListener("scroll", scheduleRun, { passive: true });
  run(0);

  pageFollowupCleanup = () => {
    if (timer) clearTimeout(timer);
    clearLateTimers();
    observer?.disconnect();
    window.removeEventListener("scroll", scheduleRun);
    if (pageFollowupRun === run) pageFollowupRun = undefined;
  };
};

export const startPageTranslation = async (
  options: ContentMessageOptions = {}
): Promise<void> => {
  stopPageFollowupTranslation();
  pageTranslationCache.clear();
  const segments = extractUntranslatedPageSegments({
    viewportOnly: true,
    viewportBufferPx: options.viewportBufferPx
  });
  const { segmentsNeedingRequest, restoredCount } =
    applyCachedPageTranslations(segments);

  if (segmentsNeedingRequest.length === 0) {
    renderPageStatus({
      state: "done",
      message:
        restoredCount > 0
          ? `已恢复 ${restoredCount} 段已翻译内容。`
          : "当前可见区域未找到需要翻译的正文，滚动后会继续检测。"
    });
    installPageFollowupTranslation(options);
    return;
  }

  renderPageStatus({
    state: "collecting",
    message: `已找到 ${segmentsNeedingRequest.length} 段可见正文，正在翻译...`
  });

  installPageFollowupTranslation(options);
  pageFollowupInFlight = true;
  try {
    const translatedCount = await translatePageSegments(
      segmentsNeedingRequest,
      options
    );
    if (translatedCount > 0) {
      renderPageStatus({
        state: "done",
        message: `已翻译 ${translatedCount} 段可见内容。`
      });
      return;
    }
  } catch (error) {
    renderPageStatus({
      state: "error",
      message:
        error instanceof Error ? error.message : "翻译失败，请稍后重试。"
    });
  } finally {
    releasePageFollowupInFlight();
  }
};

export const translateSelectedText = async (
  sourceText: string,
  options: ContentMessageOptions = {}
): Promise<unknown> => {
  const normalized = normalizeText(sourceText);
  if (!shouldTranslateSelectionText(normalized)) {
    return { ok: false, message: "未找到可翻译或解释的内容。" };
  }
  const isChineseSelection = isChineseSelectionText(normalized);

  const sendRuntimeMessage =
    options.sendRuntimeMessage ?? getDefaultRuntimeMessenger();
  renderSelectionStatusCard(
    normalized,
    isChineseSelection ? "正在解释选中文本..." : "正在翻译选中文本...",
    options.selectionAnchor
  );

  try {
    const response = await sendRuntimeMessage({
      type: "translateSegments",
      mode: "selection",
      segments: [{ id: "selection", text: normalized }]
    });
    const item = response.items?.[0];

    if (response.ok && item?.translation) {
      renderSelectionCard({
        sourceText: normalized,
        translation: item.translation,
        note: item.note,
        anchor: options.selectionAnchor
      });
      return response;
    }

    renderSelectionCard({
      sourceText: normalized,
      translation: isChineseSelection ? "解释失败" : "翻译失败",
      note:
        response.message ??
        (isChineseSelection ? "解释失败，请稍后重试。" : "翻译失败，请稍后重试。"),
      anchor: options.selectionAnchor
    });
    return response;
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : isChineseSelection
          ? "解释失败，请稍后重试。"
          : "翻译失败，请稍后重试。";
    renderSelectionCard({
      sourceText: normalized,
      translation: isChineseSelection ? "解释失败" : "翻译失败",
      note: message,
      anchor: options.selectionAnchor
    });
    return { ok: false, message };
  }
};

export const installSelectionAutoTranslate = (
  root: Document = document,
  options: SelectionAutoTranslateOptions = {}
): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let clearSelectionTimer: ReturnType<typeof setTimeout> | undefined;
  let lastSelection = "";
  let cachedSettings: SelectionAutoTranslateSettings | undefined;
  let settingsPromise: Promise<SelectionAutoTranslateSettings> | undefined;
  let removeSettingsListener: (() => void) | undefined;
  const debounceMs = options.debounceMs ?? 0;
  const clearSelectionDelayMs = Math.max(50, debounceMs + 50);
  const getSettings = options.getSettings ?? loadAutoTranslateSettings;
  const getCachedSettings = async (): Promise<SelectionAutoTranslateSettings> => {
    if (cachedSettings) return cachedSettings;
    settingsPromise ??= getSettings().then((settings) => {
      cachedSettings = settings;
      return settings;
    });
    return settingsPromise;
  };
  const cancelPendingSelectionClear = () => {
    if (!clearSelectionTimer) return;
    clearTimeout(clearSelectionTimer);
    clearSelectionTimer = undefined;
  };

  if (
    !options.getSettings &&
    typeof chrome !== "undefined" &&
    chrome.storage?.onChanged
  ) {
    const handleSettingsChange = (
      changes: Record<string, { newValue?: unknown }>,
      areaName: string
    ) => {
      if (areaName !== "local" || !changes[SETTINGS_KEY]) return;
      const settings = mergeSettings(
        changes[SETTINGS_KEY].newValue as Partial<ExtensionSettings> | undefined
      );
      cachedSettings = {
        selectionAutoTranslate: settings.selectionAutoTranslate,
        selectionTriggerKey: settings.selectionTriggerKey,
        pageTranslateShortcut: settings.pageTranslateShortcut
      };
      settingsPromise = undefined;
    };
    chrome.storage.onChanged.addListener(handleSettingsChange);
    removeSettingsListener = () =>
      chrome.storage.onChanged.removeListener(handleSettingsChange);
  }

  const execute = async (event: KeyboardEvent): Promise<void> => {
    const settings = await getCachedSettings();
    if (
      settings.pageTranslateShortcut &&
      isKeyboardShortcutMatch(event, settings.pageTranslateShortcut)
    ) {
      event.preventDefault();
      await startPageTranslation(options);
      return;
    }
    if (!settings.selectionAutoTranslate) return;
    if (!isConfiguredSelectionTrigger(event, settings.selectionTriggerKey)) {
      return;
    }

    const sourceText = normalizeText(root.getSelection()?.toString() ?? "");
    if (sourceText) cancelPendingSelectionClear();
    if (!shouldTranslateSelectionText(sourceText)) {
      return;
    }
    if (sourceText === lastSelection) {
      return;
    }

    lastSelection = sourceText;
    await translateSelectedText(sourceText, {
      ...options,
      selectionAnchor: getSelectionAnchor(root, event)
    });
  };

  const run = (event: KeyboardEvent) => {
    if (timer) clearTimeout(timer);
    if (debounceMs <= 0) {
      void execute(event);
      return;
    }
    timer = setTimeout(() => {
      void execute(event);
    }, debounceMs);
  };
  const resetWhenSelectionClears = () => {
    const sourceText = normalizeText(root.getSelection()?.toString() ?? "");
    if (sourceText) {
      cancelPendingSelectionClear();
      return;
    }
    cancelPendingSelectionClear();
    clearSelectionTimer = setTimeout(() => {
      const currentSelection = normalizeText(root.getSelection()?.toString() ?? "");
      if (!currentSelection) lastSelection = "";
      clearSelectionTimer = undefined;
    }, clearSelectionDelayMs);
  };

  root.addEventListener("keydown", run, true);
  root.addEventListener("selectionchange", resetWhenSelectionClears);

  return () => {
    if (timer) clearTimeout(timer);
    cancelPendingSelectionClear();
    removeSettingsListener?.();
    root.removeEventListener("keydown", run, true);
    root.removeEventListener("selectionchange", resetWhenSelectionClears);
  };
};

export const handleContentMessage = async (
  request: ContentRequest,
  options: ContentMessageOptions = {}
): Promise<unknown> => {
  const sendRuntimeMessage =
    options.sendRuntimeMessage ?? getDefaultRuntimeMessenger();

  if (request.type === "ping") {
    return { ok: true };
  }

  if (request.type === "extractPageSegments") {
    return {
      ok: true,
      segments: extractPageSegments().map(({ id, text }) => ({ id, text }))
    };
  }

  if (request.type === "applyPageTranslations") {
    applyPageTranslations(extractPageSegments(), request.items);
    return { ok: true };
  }

  if (request.type === "pageTranslationStatus") {
    renderPageStatus(request);
    return { ok: true };
  }

  if (request.type === "restorePageTranslations" || request.type === "restorePage") {
    stopPageFollowupTranslation();
    restorePageTranslations();
    document.querySelector(".ai-translator-page-status")?.remove();
    return { ok: true };
  }

  if (request.type === "translatePage") {
    void startPageTranslation({ sendRuntimeMessage });
    return { ok: true, started: true };
  }

  if (request.type === "translateSelection") {
    const sourceText = normalizeText(document.getSelection()?.toString() ?? "");
    if (!sourceText) {
      return { ok: false, message: "未找到选中文本。" };
    }
    return translateSelectedText(sourceText, {
      sendRuntimeMessage,
      selectionAnchor: getSelectionAnchor(document)
    });
  }

  if (request.type === "showSelectionTranslation") {
    renderSelectionCard(request);
    return { ok: true };
  }

  return { ok: false, message: "不支持的内容请求。" };
};

const hasChromeRuntime = (): boolean =>
  typeof chrome !== "undefined" && Boolean(chrome.runtime?.onMessage);

if (hasChromeRuntime()) {
  const globalState = globalThis as Record<string, unknown>;
  if (!globalState[CONTENT_BOOTSTRAP_KEY]) {
    globalState[CONTENT_BOOTSTRAP_KEY] = true;
    installSelectionAutoTranslate();
    chrome.runtime.onMessage.addListener(
      (request: ContentRequest, _sender, sendResponse) => {
        handleContentMessage(request).then(sendResponse);
        return true;
      }
    );
  }
}
