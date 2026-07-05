import { describe, expect, it, vi } from "vitest";
import { callModelProvider, ProviderRequestError } from "../../src/background/providers";
import type { ProviderConfig, PromptPayload } from "../../src/shared/types";

const prompt: PromptPayload = {
  responseFormat: "json",
  messages: [
    { role: "system", content: "Return JSON." },
    { role: "user", content: "Translate segment s1." }
  ]
};

const openAiProvider: ProviderConfig = {
  id: "openai",
  label: "OpenAI",
  transport: "openai-compatible",
  apiKey: "test-openai-api-key",
  baseUrl: "https://api.example.com/v1/",
  model: "gpt-test"
};

const geminiProvider: ProviderConfig = {
  id: "gemini",
  label: "Gemini",
  transport: "gemini",
  apiKey: "test-gemini-api-key",
  baseUrl: "https://generativelanguage.googleapis.com/v1beta",
  model: "gemini-test"
};

const responseFromText = (text: string, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: vi.fn(async () => text),
    json: vi.fn(async () => JSON.parse(text))
  }) as unknown as Response;

describe("provider adapters", () => {
  it("posts OpenAI-compatible requests to chat completions with API key in headers", async () => {
    const fetchImpl = vi.fn(async () =>
      responseFromText(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '{"items":[{"id":"s1","action":"translate","translation":"系统会检索文档。"}]}'
              }
            }
          ]
        })
      )
    );

    const result = await callModelProvider({
      provider: openAiProvider,
      prompt,
      expectedSegmentIds: ["s1"],
      fetchImpl
    });

    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.example.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer test-openai-api-key",
          "Content-Type": "application/json"
        })
      })
    );
    const openAiCalls = fetchImpl.mock.calls as unknown as Array<
      [string, RequestInit]
    >;
    const body = JSON.parse(openAiCalls[0][1].body as string);
    expect(body.model).toBe("gpt-test");
    expect(JSON.stringify(result)).not.toContain("test-openai-api-key");
    expect(result.items[0].translation).toBe("系统会检索文档。");
  });

  it("posts Gemini requests to generateContent with provider-required key query", async () => {
    const fetchImpl = vi.fn(async () =>
      responseFromText(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text:
                      '{"items":[{"id":"s1","action":"translate","translation":"系统会检索文档。"}]}'
                  }
                ]
              }
            }
          ]
        })
      )
    );

    await callModelProvider({
      provider: geminiProvider,
      prompt,
      expectedSegmentIds: ["s1"],
      fetchImpl
    });

    const geminiCalls = fetchImpl.mock.calls as unknown as Array<
      [string, RequestInit]
    >;
    expect(geminiCalls[0][0]).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent?key=test-gemini-api-key"
    );
    const body = JSON.parse(geminiCalls[0][1].body as string);
    expect(body.contents[0].parts[0].text).toContain("Return JSON.");
    expect(body.generationConfig.responseMimeType).toBe("application/json");
  });

  it("normalizes non-OK provider responses", async () => {
    const fetchImpl = vi.fn(async () =>
      responseFromText(
        JSON.stringify({ error: { message: "Invalid API key" } }),
        401
      )
    );

    await expect(
      callModelProvider({
        provider: openAiProvider,
        prompt,
        expectedSegmentIds: ["s1"],
        fetchImpl
      })
    ).rejects.toThrow(/Invalid API key/);
    await expect(
      callModelProvider({
        provider: openAiProvider,
        prompt,
        expectedSegmentIds: ["s1"],
        fetchImpl
      })
    ).rejects.toBeInstanceOf(ProviderRequestError);
  });

  it("rejects malformed model output before page insertion", async () => {
    const fetchImpl = vi.fn(async () =>
      responseFromText(
        JSON.stringify({
          choices: [{ message: { content: "not json" } }]
        })
      )
    );

    await expect(
      callModelProvider({
        provider: openAiProvider,
        prompt,
        expectedSegmentIds: ["s1"],
        fetchImpl
      })
    ).rejects.toThrow(/合法 JSON/);
  });
});
