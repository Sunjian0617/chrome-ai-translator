/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyPageTranslations,
  extractPageSegments,
  handleContentMessage,
  installSelectionAutoTranslate,
  renderSelectionCard,
  renderPageStatus,
  restorePageTranslations,
  translateSelectedText
} from "../../src/content/content-script";

const setWindowHeight = (height: number) => {
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: height
  });
};

const setElementRect = (
  element: Element,
  rect: Partial<DOMRect>
) => {
  const fullRect = {
    x: rect.left ?? 0,
    y: rect.top ?? 0,
    width: rect.width ?? 320,
    height:
      rect.height ??
      Math.max(0, (rect.bottom ?? 0) - (rect.top ?? 0)),
    top: rect.top ?? 0,
    right: rect.right ?? 320,
    bottom: rect.bottom ?? 0,
    left: rect.left ?? 0,
    toJSON: () => ({})
  } as DOMRect;
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue(fullRect);
};

describe("content script page extraction", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    setWindowHeight(768);
    vi.restoreAllMocks();
  });

  it("skips navigation and button UI text while extracting meaningful page content", () => {
    document.body.innerHTML = `
      <nav><a href="/docs">Product documentation</a></nav>
      <button>Start free trial</button>
      <input value="The input value should not be translated" />
      <script>const message = "skip";</script>
      <style>.hidden { display: none; }</style>
      <pre><code>const value = getValue();</code></pre>
      <p style="display:none">The hidden paragraph should not be translated.</p>
      <main>
        <h1>AI Agents for Enterprise Search</h1>
        <p>The system retrieves documents, ranks evidence, and generates a grounded answer.</p>
        <p>API</p>
      </main>
    `;

    const segments = extractPageSegments(document);

    expect(segments.map((segment) => segment.text)).toEqual([
      "AI Agents for Enterprise Search",
      "The system retrieves documents, ranks evidence, and generates a grounded answer."
    ]);
  });

  it("extracts visible article text from div, span, and link-heavy layouts", () => {
    document.body.innerHTML = `
      <main>
        <div class="hero">Large language models can summarize long reports with citations.</div>
        <div>
          <span>Retrieval augmented generation improves answer accuracy.</span>
          <span style="display:none">This hidden text must not be translated.</span>
        </div>
        <div class="cards">
          <a href="/guide">Read the implementation guide before deploying the workflow.</a>
        </div>
      </main>
    `;

    const segments = extractPageSegments(document);

    expect(segments.map((segment) => segment.text)).toEqual([
      "Large language models can summarize long reports with citations.",
      "Retrieval augmented generation improves answer accuracy.",
      "Read the implementation guide before deploying the workflow."
    ]);
  });

  it("skips social author metadata while translating the post body", () => {
    document.body.innerHTML = `
      <main>
        <article>
          <div>Scott Kupor @skupor · 13h</div>
          <p>Last year, Elon Musk brought national attention to the paper-based retirement process.</p>
        </article>
      </main>
    `;

    const segments = extractPageSegments(document);

    expect(segments.map((segment) => segment.text)).toEqual([
      "Last year, Elon Musk brought national attention to the paper-based retirement process."
    ]);
  });

  it("inserts bilingual translations under source elements without duplicates", () => {
    document.body.innerHTML = `
      <main>
        <p>The system retrieves documents, ranks evidence, and generates a grounded answer.</p>
      </main>
    `;
    const segments = extractPageSegments(document);

    applyPageTranslations(segments, [
      {
        id: segments[0].id,
        action: "translate",
        translation: "系统会检索文档、排序证据，并生成有依据的答案。"
      }
    ]);
    applyPageTranslations(segments, [
      {
        id: segments[0].id,
        action: "translate",
        translation: "系统会检索文档、排序证据，并生成有依据的答案。"
      }
    ]);

    const translations = document.querySelectorAll(
      "[data-ai-translator-translation]"
    );
    expect(translations).toHaveLength(1);
    expect(translations[0].textContent).toContain("系统会检索文档");
  });

  it("restores the page by removing inserted translations only", () => {
    document.body.innerHTML = `
      <main>
        <p>The system retrieves documents, ranks evidence, and generates a grounded answer.</p>
      </main>
    `;
    const segments = extractPageSegments(document);
    applyPageTranslations(segments, [
      {
        id: segments[0].id,
        action: "translate",
        translation: "系统会检索文档、排序证据，并生成有依据的答案。"
      }
    ]);

    restorePageTranslations(document);

    expect(document.querySelector("[data-ai-translator-translation]")).toBeNull();
    expect(document.body.textContent).toContain("The system retrieves documents");
  });

  it("starts page translation immediately, shows progress, and inserts results asynchronously", async () => {
    document.body.innerHTML = `
      <main>
        <p>The system retrieves documents, ranks evidence, and generates a grounded answer.</p>
      </main>
    `;
    let resolveTranslation: (value: {
      ok: boolean;
      items: Array<{ id: string; action: "translate"; translation: string }>;
    }) => void = () => {};
    const sendRuntimeMessage = vi.fn(
      (message) =>
        new Promise<{
          ok: boolean;
          items: Array<{ id: string; action: "translate"; translation: string }>;
        }>((resolve) => {
          resolveTranslation = resolve;
          return message;
        })
    );

    const result = await handleContentMessage(
      { type: "translatePage" },
      { sendRuntimeMessage }
    );

    expect(result).toEqual({ ok: true, started: true });
    expect(document.body.textContent).toContain("正在翻译");
    expect(sendRuntimeMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "translateSegments",
        mode: "page"
      })
    );
    const message = sendRuntimeMessage.mock.calls[0][0];
    resolveTranslation({
      ok: true,
      items: [
        {
          id: message.segments[0].id,
          action: "translate",
          translation: "系统会检索文档、排序证据，并生成有依据的答案。"
        }
      ]
    });
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("系统会检索文档")
    );
  });

  it("continues translating newly visible content after the page changes or scrolls", async () => {
    document.body.innerHTML = `
      <main>
        <p>The first visible paragraph explains retrieval and ranking.</p>
      </main>
    `;
    const sendRuntimeMessage = vi.fn(async (message) => ({
      ok: true,
      items: message.segments.map((segment: { id: string; text: string }) => ({
        id: segment.id,
        action: "translate" as const,
        translation: `译文：${segment.text}`
      }))
    }));

    await handleContentMessage(
      { type: "translatePage" },
      { sendRuntimeMessage, followupDebounceMs: 0 }
    );
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "译文：The first visible paragraph"
      )
    );

    document.querySelector("main")!.insertAdjacentHTML(
      "beforeend",
      "<p>The newly loaded paragraph appears after the user scrolls.</p>"
    );
    window.dispatchEvent(new Event("scroll"));

    await vi.waitFor(() => expect(sendRuntimeMessage).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "译文：The newly loaded paragraph"
      )
    );
  });

  it("catches content that appeared while the first page translation was still running", async () => {
    document.body.innerHTML = `
      <main>
        <p>The first visible paragraph explains retrieval and ranking.</p>
      </main>
    `;
    let resolveFirstTranslation: (value: {
      ok: boolean;
      items: Array<{ id: string; action: "translate"; translation: string }>;
    }) => void = () => {};
    const sendRuntimeMessage = vi.fn((message) => {
      if (sendRuntimeMessage.mock.calls.length === 1) {
        return new Promise<{
          ok: boolean;
          items: Array<{ id: string; action: "translate"; translation: string }>;
        }>((resolve) => {
          resolveFirstTranslation = resolve;
        });
      }
      return Promise.resolve({
        ok: true,
        items: message.segments.map((segment: { id: string; text: string }) => ({
          id: segment.id,
          action: "translate" as const,
          translation: `译文：${segment.text}`
        }))
      });
    });

    await handleContentMessage(
      { type: "translatePage" },
      { sendRuntimeMessage, followupDebounceMs: 0 }
    );

    document.querySelector("main")!.insertAdjacentHTML(
      "beforeend",
      "<p>The paragraph loaded before the first request finished.</p>"
    );
    window.dispatchEvent(new Event("scroll"));

    const firstMessage = sendRuntimeMessage.mock.calls[0]?.[0] as
      | { segments: Array<{ id: string; text: string }> }
      | undefined;
    if (!firstMessage) throw new Error("缺少初始整页翻译请求。");
    resolveFirstTranslation({
      ok: true,
      items: [
        {
          id: firstMessage.segments[0].id,
          action: "translate",
          translation: "译文：The first visible paragraph explains retrieval and ranking."
        }
      ]
    });

    await vi.waitFor(() => expect(sendRuntimeMessage).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "译文：The paragraph loaded before the first request finished."
      )
    );
  });

  it("uses a short default follow-up delay after scrolling", async () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = `
        <main>
          <p>The first visible paragraph explains retrieval and ranking.</p>
        </main>
      `;
      const sendRuntimeMessage = vi.fn(async (message) => ({
        ok: true,
        items: message.segments.map((segment: { id: string; text: string }) => ({
          id: segment.id,
          action: "translate" as const,
          translation: `译文：${segment.text}`
        }))
      }));

      await handleContentMessage({ type: "translatePage" }, { sendRuntimeMessage });
      await vi.runOnlyPendingTimersAsync();
      document.querySelector("main")!.insertAdjacentHTML(
        "beforeend",
        "<p>The fast follow-up paragraph appears while scrolling.</p>"
      );
      window.dispatchEvent(new Event("scroll"));

      await vi.advanceTimersByTimeAsync(120);

      expect(sendRuntimeMessage).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rechecks after scrolling when delayed content appears without mutation events", async () => {
    vi.useFakeTimers();
    const originalMutationObserver = globalThis.MutationObserver;
    Reflect.deleteProperty(globalThis, "MutationObserver");

    try {
      document.body.innerHTML = `
        <main>
          <p>The first visible paragraph explains retrieval and ranking.</p>
        </main>
      `;
      const sendRuntimeMessage = vi.fn(async (message) => ({
        ok: true,
        items: message.segments.map((segment: { id: string; text: string }) => ({
          id: segment.id,
          action: "translate" as const,
          translation: `译文：${segment.text}`
        }))
      }));

      await handleContentMessage({ type: "translatePage" }, { sendRuntimeMessage });
      await vi.runOnlyPendingTimersAsync();

      window.dispatchEvent(new Event("scroll"));
      await vi.advanceTimersByTimeAsync(200);
      document.querySelector("main")!.insertAdjacentHTML(
        "beforeend",
        "<p>The delayed paragraph appears after the first scroll scan.</p>"
      );

      await vi.advanceTimersByTimeAsync(400);

      expect(sendRuntimeMessage).toHaveBeenCalledTimes(2);
      expect(document.body.textContent).toContain(
        "译文：The delayed paragraph appears after the first scroll scan."
      );
    } finally {
      globalThis.MutationObserver = originalMutationObserver;
      vi.useRealTimers();
    }
  });

  it("submits only visible content-flow text when page translation starts", async () => {
    document.body.innerHTML = `
      <nav><a id="home" href="/">Home</a></nav>
      <main>
        <article>
          <p id="visible">Last year, the archive brought national attention to the paper-based retirement process.</p>
          <p id="below">The lower paragraph should wait until the user scrolls down.</p>
        </article>
      </main>
      <aside>
        <h2 id="aside-title">Subscribe to Premium</h2>
        <p id="aside-copy">Get rid of ads, see your analytics, and unlock more features.</p>
      </aside>
      <button id="post">Post</button>
    `;
    setWindowHeight(600);
    setElementRect(document.querySelector("#home")!, { top: 20, bottom: 48 });
    setElementRect(document.querySelector("#visible")!, { top: 100, bottom: 160 });
    setElementRect(document.querySelector("#below")!, { top: 1400, bottom: 1460 });
    setElementRect(document.querySelector("#aside-title")!, { top: 90, bottom: 124 });
    setElementRect(document.querySelector("#aside-copy")!, { top: 130, bottom: 190 });
    setElementRect(document.querySelector("#post")!, { top: 20, bottom: 60 });

    const sendRuntimeMessage = vi.fn(async (message) => ({
      ok: true,
      items: message.segments.map((segment: { id: string; text: string }) => ({
        id: segment.id,
        action: "translate" as const,
        translation: `译文：${segment.text}`
      }))
    }));

    await handleContentMessage({ type: "translatePage" }, { sendRuntimeMessage });

    expect(sendRuntimeMessage).toHaveBeenCalledTimes(1);
    expect(sendRuntimeMessage.mock.calls[0][0].segments).toEqual([
      expect.objectContaining({
        text: "Last year, the archive brought national attention to the paper-based retirement process."
      })
    ]);
  });

  it("pretranslates near next-screen content without collecting far below-the-fold text", async () => {
    document.body.innerHTML = `
      <main>
        <article>
          <p id="visible">Last year, the archive brought national attention to the paper-based retirement process.</p>
          <p id="next">The next-screen paragraph should be ready before the user scrolls to it.</p>
          <p id="far">The far paragraph should still wait until the user approaches it.</p>
        </article>
      </main>
    `;
    setWindowHeight(600);
    setElementRect(document.querySelector("#visible")!, { top: 100, bottom: 160 });
    setElementRect(document.querySelector("#next")!, { top: 980, bottom: 1040 });
    setElementRect(document.querySelector("#far")!, { top: 1800, bottom: 1860 });
    const sendRuntimeMessage = vi.fn(async (message) => ({
      ok: true,
      items: message.segments.map((segment: { id: string; text: string }) => ({
        id: segment.id,
        action: "translate" as const,
        translation: `译文：${segment.text}`
      }))
    }));

    await handleContentMessage({ type: "translatePage" }, { sendRuntimeMessage });

    expect(sendRuntimeMessage.mock.calls[0][0].segments).toEqual([
      expect.objectContaining({
        text: "Last year, the archive brought national attention to the paper-based retirement process."
      }),
      expect.objectContaining({
        text: "The next-screen paragraph should be ready before the user scrolls to it."
      })
    ]);
    expect(sendRuntimeMessage.mock.calls[0][0].segments).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          text: "The far paragraph should still wait until the user approaches it."
        })
      ])
    );
  });

  it("keeps translated content and sends only newly visible content after scrolling", async () => {
    document.body.innerHTML = `
      <main>
        <article>
          <p id="first">Last year, the archive brought national attention to the paper-based retirement process.</p>
          <p id="second">The last day of paper forms is a milestone for government modernization.</p>
        </article>
      </main>
    `;
    setWindowHeight(600);
    const first = document.querySelector("#first")!;
    const second = document.querySelector("#second")!;
    setElementRect(first, { top: 100, bottom: 160 });
    setElementRect(second, { top: 1400, bottom: 1460 });
    const sendRuntimeMessage = vi.fn(async (message) => ({
      ok: true,
      items: message.segments.map((segment: { id: string; text: string }) => ({
        id: segment.id,
        action: "translate" as const,
        translation: `译文：${segment.text}`
      }))
    }));

    await handleContentMessage(
      { type: "translatePage" },
      { sendRuntimeMessage, followupDebounceMs: 0 }
    );
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "译文：Last year, the archive brought national attention"
      )
    );

    setElementRect(first, { top: -800, bottom: -740 });
    setElementRect(second, { top: 120, bottom: 180 });
    window.dispatchEvent(new Event("scroll"));

    await vi.waitFor(() => expect(sendRuntimeMessage).toHaveBeenCalledTimes(2));
    expect(sendRuntimeMessage.mock.calls[1][0].segments).toEqual([
      expect.objectContaining({
        text: "The last day of paper forms is a milestone for government modernization."
      })
    ]);
    expect(document.body.textContent).toContain(
      "译文：Last year, the archive brought national attention"
    );
  });

  it("restores cached translations when virtualized content is recreated", async () => {
    document.body.innerHTML = `
      <main>
        <article id="feed">
          <p id="first">Last year, the archive brought national attention to the paper-based retirement process.</p>
        </article>
      </main>
    `;
    setWindowHeight(600);
    setElementRect(document.querySelector("#first")!, { top: 100, bottom: 160 });
    const sendRuntimeMessage = vi.fn(async (message) => ({
      ok: true,
      items: message.segments.map((segment: { id: string; text: string }) => ({
        id: segment.id,
        action: "translate" as const,
        translation: `译文：${segment.text}`
      }))
    }));

    await handleContentMessage(
      { type: "translatePage" },
      { sendRuntimeMessage, followupDebounceMs: 0 }
    );
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "译文：Last year, the archive brought national attention"
      )
    );

    document.querySelector("#feed")!.innerHTML = "";
    expect(document.body.textContent).not.toContain(
      "译文：Last year, the archive brought national attention"
    );

    document.querySelector("#feed")!.innerHTML = `
      <p id="first-recreated">Last year, the archive brought national attention to the paper-based retirement process.</p>
    `;
    setElementRect(document.querySelector("#first-recreated")!, {
      top: 120,
      bottom: 180
    });
    window.dispatchEvent(new Event("scroll"));

    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "译文：Last year, the archive brought national attention"
      )
    );
    expect(sendRuntimeMessage).toHaveBeenCalledTimes(1);
  });

  it("restores cached translations immediately after scroll without waiting for follow-up debounce", async () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = `
        <main>
          <article id="feed">
            <p id="first">Last year, the archive brought national attention to the paper-based retirement process.</p>
          </article>
        </main>
      `;
      setWindowHeight(600);
      setElementRect(document.querySelector("#first")!, { top: 100, bottom: 160 });
      const sendRuntimeMessage = vi.fn(async (message) => ({
        ok: true,
        items: message.segments.map((segment: { id: string; text: string }) => ({
          id: segment.id,
          action: "translate" as const,
          translation: `译文：${segment.text}`
        }))
      }));

      await handleContentMessage(
        { type: "translatePage" },
        { sendRuntimeMessage, followupDebounceMs: 500 }
      );
      await vi.runOnlyPendingTimersAsync();
      await vi.waitFor(() =>
        expect(document.body.textContent).toContain(
          "译文：Last year, the archive brought national attention"
        )
      );

      document.querySelector("#feed")!.innerHTML = "";
      expect(document.body.textContent).not.toContain(
        "译文：Last year, the archive brought national attention"
      );

      document.querySelector("#feed")!.innerHTML = `
        <p id="first-recreated">Last year, the archive brought national attention to the paper-based retirement process.</p>
      `;
      setElementRect(document.querySelector("#first-recreated")!, {
        top: 120,
        bottom: 180
      });
      window.dispatchEvent(new Event("scroll"));

      expect(document.body.textContent).toContain(
        "译文：Last year, the archive brought national attention"
      );
      expect(sendRuntimeMessage).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("restores cached translations while the initial page request is still running", async () => {
    document.body.innerHTML = `
      <main>
        <article id="feed">
          <p id="first">Last year, the archive brought national attention to the paper-based retirement process.</p>
        </article>
      </main>
    `;
    setWindowHeight(600);
    setElementRect(document.querySelector("#first")!, { top: 100, bottom: 160 });
    let resolveInitialRequest: (value: {
      ok: boolean;
      items: Array<{ id: string; action: "translate"; translation: string }>;
    }) => void = () => {};
    let firstMessage:
      | { segments: Array<{ id: string; text: string }> }
      | undefined;
    const sendRuntimeMessage = vi.fn(
      (message: Record<string, unknown>) => {
        firstMessage = message as { segments: Array<{ id: string; text: string }> };
        return new Promise<{
          ok: boolean;
          items: Array<{ id: string; action: "translate"; translation: string }>;
        }>((resolve) => {
          resolveInitialRequest = resolve;
        });
      }
    );

    await handleContentMessage(
      { type: "translatePage" },
      { sendRuntimeMessage, followupDebounceMs: 0 }
    );
    await vi.waitFor(() => expect(sendRuntimeMessage).toHaveBeenCalledTimes(1));

    if (!firstMessage) throw new Error("缺少初始整页翻译请求。");
    await handleContentMessage({
      type: "applyPageTranslations",
      items: [
        {
          id: firstMessage.segments[0].id,
          action: "translate",
          translation:
            "译文：Last year, the archive brought national attention to the paper-based retirement process."
        }
      ]
    });
    expect(document.body.textContent).toContain(
      "译文：Last year, the archive brought national attention"
    );

    document.querySelector("#feed")!.innerHTML = "";
    expect(document.body.textContent).not.toContain(
      "译文：Last year, the archive brought national attention"
    );

    document.querySelector("#feed")!.innerHTML = `
      <p id="first-recreated">Last year, the archive brought national attention to the paper-based retirement process.</p>
    `;
    setElementRect(document.querySelector("#first-recreated")!, {
      top: 120,
      bottom: 180
    });
    window.dispatchEvent(new Event("scroll"));

    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(
        "译文：Last year, the archive brought national attention"
      )
    );
    expect(sendRuntimeMessage).toHaveBeenCalledTimes(1);

    resolveInitialRequest({
      ok: true,
      items: [
        {
          id: firstMessage.segments[0].id,
          action: "translate",
          translation:
            "译文：Last year, the archive brought national attention to the paper-based retirement process."
        }
      ]
    });
  });
});

describe("selection card", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("renders translation, explanation, copy result, copy source, and close controls", () => {
    const onCopy = vi.fn();
    const card = renderSelectionCard({
      sourceText: "contextual translation",
      translation: "上下文翻译",
      note: "在技术文档语境中指结合上下文的翻译。",
      onCopy
    });

    expect(card.textContent).toContain("上下文翻译");
    expect(card.textContent).toContain("技术文档");
    expect(card.getAttribute("aria-label")).toBe("选中文本翻译");
    expect(card.querySelector('[data-action="copy"]')?.textContent).toBe(
      "复制结果"
    );
    expect(card.querySelector('[data-action="copy-source"]')?.textContent).toBe(
      "复制原文"
    );
    expect(card.querySelector('[data-action="retry"]')).toBeNull();

    card.querySelector<HTMLButtonElement>('[data-action="copy"]')?.click();
    card.querySelector<HTMLButtonElement>('[data-action="copy-source"]')?.click();

    expect(onCopy).toHaveBeenCalledWith("上下文翻译");
    expect(onCopy).toHaveBeenCalledWith("contextual translation");
    expect(card.querySelector('[data-action="copy"]')?.textContent).toBe(
      "已复制"
    );
    expect(card.querySelector('[data-action="copy-source"]')?.textContent).toBe(
      "已复制"
    );
    expect(document.body.contains(card)).toBe(true);

    card.querySelector<HTMLButtonElement>('[data-action="close"]')?.click();

    expect(document.body.contains(card)).toBe(false);
  });

  it("uses explanation labels without a re-explain action for selected Chinese text", () => {
    const card = renderSelectionCard({
      sourceText: "上下文翻译",
      translation: "指结合前后文理解并说明内容。"
    });

    expect(card.getAttribute("aria-label")).toBe("选中文本解释");
    expect(card.querySelector('[data-action="copy-source"]')?.textContent).toBe(
      "复制原文"
    );
    expect(card.querySelector('[data-action="retry"]')).toBeNull();
  });

  it("shows explaining status for selected Chinese text", async () => {
    let resolveRequest: (value: {
      ok?: boolean;
      items?: Array<{
        id: string;
        action: "translate";
        translation: string;
      }>;
    }) => void = () => {};
    const sendRuntimeMessage = vi.fn(
      () =>
        new Promise<{
          ok?: boolean;
          items?: Array<{
            id: string;
            action: "translate";
            translation: string;
          }>;
        }>((resolve) => {
          resolveRequest = resolve;
        })
    );

    const result = translateSelectedText("上下文翻译", { sendRuntimeMessage });

    expect(document.body.textContent).toContain("正在解释选中文本...");
    resolveRequest({
      ok: true,
      items: [
        {
          id: "selection",
          action: "translate" as const,
          translation: "指结合前后文理解并说明内容。"
        }
      ]
    });
    await result;
  });

  it("positions the card below the selected text and dismisses it when clicking elsewhere", () => {
    const card = renderSelectionCard({
      sourceText: "contextual translation",
      translation: "上下文翻译",
      anchor: { x: 160, y: 96 }
    });

    expect(card.style.left).toBe("160px");
    expect(card.style.top).toBe("96px");
    expect(card.style.right).toBe("");

    document.body.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, clientX: 8, clientY: 8 })
    );

    expect(document.body.contains(card)).toBe(false);
  });

  it("translates selected English text when the configured trigger key is pressed", async () => {
    const sendRuntimeMessage = vi.fn(async () => ({
      ok: true,
      items: [
        {
          id: "selection",
          action: "translate" as const,
          translation: "上下文翻译",
          note: "在技术文档语境中指结合上下文的翻译。"
        }
      ]
    }));
    vi.spyOn(document, "getSelection").mockReturnValue({
      toString: () => "contextual translation"
    } as Selection);

    const cleanup = installSelectionAutoTranslate(document, {
      getSettings: async () => ({
        selectionAutoTranslate: true,
        selectionTriggerKey: "Alt"
      }),
      sendRuntimeMessage,
      debounceMs: 0
    });

    document.dispatchEvent(
      new MouseEvent("mouseup", { clientX: 120, clientY: 80 })
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sendRuntimeMessage).not.toHaveBeenCalled();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt" }));

    await vi.waitFor(() =>
      expect(sendRuntimeMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "translateSegments",
          mode: "selection",
          segments: [{ id: "selection", text: "contextual translation" }]
        })
      )
    );
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("上下文翻译")
    );

    cleanup();
  });

  it("starts selected-text translation without the old default trigger delay", async () => {
    vi.useFakeTimers();
    try {
      const sendRuntimeMessage = vi.fn(async () => ({
        ok: true,
        items: [
          {
            id: "selection",
            action: "translate" as const,
            translation: "上下文翻译"
          }
        ]
      }));
      vi.spyOn(document, "getSelection").mockReturnValue({
        toString: () => "contextual translation"
      } as Selection);

      const cleanup = installSelectionAutoTranslate(document, {
        getSettings: async () => ({
          selectionAutoTranslate: true,
          selectionTriggerKey: "Alt"
        }),
        sendRuntimeMessage
      });

      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt" }));
      await vi.advanceTimersByTimeAsync(0);

      expect(sendRuntimeMessage).toHaveBeenCalledTimes(1);
      cleanup();
    } finally {
      vi.useRealTimers();
    }
  });

  it("caches selected-text trigger settings between key presses", async () => {
    const sendRuntimeMessage = vi.fn(async () => ({
      ok: true,
      items: [
        {
          id: "selection",
          action: "translate" as const,
          translation: "上下文翻译"
        }
      ]
    }));
    const getSettings = vi.fn(async () => ({
      selectionAutoTranslate: true,
      selectionTriggerKey: "Alt"
    }));
    let selectedText = "contextual translation";
    vi.spyOn(document, "getSelection").mockImplementation(
      () =>
        ({
          toString: () => selectedText
        }) as Selection
    );

    const cleanup = installSelectionAutoTranslate(document, {
      getSettings,
      sendRuntimeMessage,
      debounceMs: 0
    });

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt" }));
    await vi.waitFor(() => expect(sendRuntimeMessage).toHaveBeenCalledTimes(1));

    selectedText = "translation cache";
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt" }));
    await vi.waitFor(() => expect(sendRuntimeMessage).toHaveBeenCalledTimes(2));

    expect(getSettings).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("ignores keys that do not match the configured selection trigger", async () => {
    const sendRuntimeMessage = vi.fn(async () => ({
      ok: true,
      items: [
        {
          id: "selection",
          action: "translate" as const,
          translation: "上下文翻译"
        }
      ]
    }));
    vi.spyOn(document, "getSelection").mockReturnValue({
      toString: () => "contextual translation"
    } as Selection);

    const cleanup = installSelectionAutoTranslate(document, {
      getSettings: async () => ({
        selectionAutoTranslate: true,
        selectionTriggerKey: "x"
      }),
      sendRuntimeMessage,
      debounceMs: 0
    });

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt" }));
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(sendRuntimeMessage).not.toHaveBeenCalled();
    cleanup();
  });

  it("handles the trigger key before page keyboard handlers can block it", async () => {
    document.body.innerHTML = `<p id="article">contextual translation</p>`;
    const target = document.querySelector("#article")!;
    const sendRuntimeMessage = vi.fn(async () => ({
      ok: true,
      items: [
        {
          id: "selection",
          action: "translate" as const,
          translation: "上下文翻译"
        }
      ]
    }));
    vi.spyOn(document, "getSelection").mockReturnValue({
      toString: () => "contextual translation"
    } as Selection);
    document.body.addEventListener("keydown", (event) => {
      event.stopPropagation();
    });

    const cleanup = installSelectionAutoTranslate(document, {
      getSettings: async () => ({
        selectionAutoTranslate: true,
        selectionTriggerKey: "Control"
      }),
      sendRuntimeMessage,
      debounceMs: 0
    });

    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Control", bubbles: true })
    );

    await vi.waitFor(() => expect(sendRuntimeMessage).toHaveBeenCalledTimes(1));
    cleanup();
  });

  it("translates the current page when the configured page shortcut is pressed", async () => {
    document.body.innerHTML = `
      <main>
        <p>The system retrieves documents, ranks evidence, and generates a grounded answer.</p>
      </main>
    `;
    const sendRuntimeMessage = vi.fn(async (message: Record<string, unknown>) => {
      if (message.mode === "page") {
        return {
          ok: true,
          items: [
            {
              id: "ai-translator-segment-1",
              action: "translate" as const,
              translation: "系统会检索文档、排序证据并生成有依据的答案。"
            }
          ]
        };
      }
      return { ok: true };
    });
    vi.spyOn(document, "getSelection").mockReturnValue({
      toString: () => ""
    } as Selection);

    const cleanup = installSelectionAutoTranslate(document, {
      getSettings: async () => ({
        selectionAutoTranslate: true,
        selectionTriggerKey: "Control",
        pageTranslateShortcut: "Ctrl+Shift+L"
      }),
      sendRuntimeMessage,
      debounceMs: 0
    });

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "l",
        ctrlKey: true,
        shiftKey: true
      })
    );

    await vi.waitFor(() =>
      expect(sendRuntimeMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "translateSegments",
          mode: "page"
        })
      )
    );
    cleanup();
  });

  it("does not translate the same retained selection again after dismissing the card", async () => {
    const sendRuntimeMessage = vi.fn(async () => ({
      ok: true,
      items: [
        {
          id: "selection",
          action: "translate" as const,
          translation: "上下文翻译"
        }
      ]
    }));
    vi.spyOn(document, "getSelection").mockReturnValue({
      toString: () => "contextual translation"
    } as Selection);

    const cleanup = installSelectionAutoTranslate(document, {
      getSettings: async () => ({
        selectionAutoTranslate: true,
        selectionTriggerKey: "Control"
      }),
      sendRuntimeMessage,
      debounceMs: 0
    });

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control" }));
    await vi.waitFor(() => expect(sendRuntimeMessage).toHaveBeenCalledTimes(1));

    document.body.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, clientX: 8, clientY: 8 })
    );
    expect(document.querySelector(".ai-translator-selection-card")).toBeNull();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control" }));
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(sendRuntimeMessage).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("does not translate a retained selection again after a transient empty selection event", async () => {
    const sendRuntimeMessage = vi.fn(async () => ({
      ok: true,
      items: [
        {
          id: "selection",
          action: "translate" as const,
          translation: "上下文翻译"
        }
      ]
    }));
    let selectedText = "contextual translation";
    vi.spyOn(document, "getSelection").mockImplementation(
      () =>
        ({
          toString: () => selectedText
        }) as Selection
    );

    const cleanup = installSelectionAutoTranslate(document, {
      getSettings: async () => ({
        selectionAutoTranslate: true,
        selectionTriggerKey: "Control"
      }),
      sendRuntimeMessage,
      debounceMs: 0
    });

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control" }));
    await vi.waitFor(() => expect(sendRuntimeMessage).toHaveBeenCalledTimes(1));

    selectedText = "";
    document.dispatchEvent(new Event("selectionchange"));
    selectedText = "contextual translation";
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Control" }));
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(sendRuntimeMessage).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("sends selected Chinese text so the model can explain it", async () => {
    const sendRuntimeMessage = vi.fn(async () => ({
      ok: true,
      items: [
        {
          id: "selection",
          action: "translate" as const,
          translation: "指翻译时结合前后文判断真实含义。",
          note: "例如 technical context 里会优先按术语解释。"
        }
      ]
    }));

    await translateSelectedText("上下文翻译", { sendRuntimeMessage });

    expect(sendRuntimeMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "translateSegments",
        mode: "selection",
        segments: [{ id: "selection", text: "上下文翻译" }]
      })
    );
    expect(document.body.textContent).toContain(
      "指翻译时结合前后文判断真实含义。"
    );
  });
});

describe("page status", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("renders a reusable fixed progress surface", () => {
    const status = renderPageStatus({
      state: "translating",
      message: "正在翻译第 1/3 批...",
      current: 1,
      total: 3
    });

    expect(status.dataset.state).toBe("translating");
    expect(status.textContent).toContain("正在翻译第 1/3 批");
    expect(status.textContent).toContain("1/3");
    expect(status.className).toContain("ai-translator-page-status");
  });
});
