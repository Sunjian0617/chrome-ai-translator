import { parseTranslationResponse } from "../shared/prompt";
import type {
  PromptPayload,
  ProviderConfig,
  TranslationResponse
} from "../shared/types";

export class ProviderRequestError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "ProviderRequestError";
    this.status = status;
  }
}

type FetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

type CallModelProviderInput = {
  provider: ProviderConfig;
  prompt: PromptPayload;
  expectedSegmentIds: string[];
  fetchImpl?: FetchLike;
};

const trimTrailingSlash = (value: string): string => value.replace(/\/+$/, "");

const extractProviderError = (raw: string, status: number): string => {
  try {
    const parsed = JSON.parse(raw) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === "string") {
      return parsed.error;
    }
    if (typeof parsed.error?.message === "string") {
      return parsed.error.message;
    }
    if (typeof parsed.message === "string") {
      return parsed.message;
    }
  } catch {
    if (raw.trim()) return raw.trim().slice(0, 240);
  }
  return `模型服务请求失败，状态码：${status}。`;
};

const ensureOk = async (response: Response): Promise<void> => {
  if (response.ok) return;
  const body = await response.text();
  throw new ProviderRequestError(
    extractProviderError(body, response.status),
    response.status
  );
};

const extractOpenAiCompatibleText = (payload: unknown): string => {
  const content = (payload as { choices?: Array<{ message?: { content?: unknown } }> })
    .choices?.[0]?.message?.content;
  if (typeof content !== "string") {
    throw new ProviderRequestError("模型服务响应中没有可用文本。");
  }
  return content;
};

const extractGeminiText = (payload: unknown): string => {
  const text = (
    payload as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: unknown }> };
      }>;
    }
  ).candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof text !== "string") {
    throw new ProviderRequestError("Gemini 响应中没有可用文本。");
  }
  return text;
};

const createOpenAiCompatibleBody = (
  provider: ProviderConfig,
  prompt: PromptPayload
): string =>
  JSON.stringify({
    model: provider.model,
    messages: prompt.messages,
    temperature: 0.2,
    response_format: prompt.responseFormat === "json" ? { type: "json_object" } : undefined
  });

const createGeminiBody = (prompt: PromptPayload): string =>
  JSON.stringify({
    contents: [
      {
        role: "user",
        parts: [
          {
            text: prompt.messages
              .map((message) => `${message.role.toUpperCase()}:\n${message.content}`)
              .join("\n\n")
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json"
    }
  });

export const callModelProvider = async ({
  provider,
  prompt,
  expectedSegmentIds,
  fetchImpl = fetch
}: CallModelProviderInput): Promise<TranslationResponse> => {
  if (!provider.apiKey.trim()) {
    throw new ProviderRequestError("缺少 API 密钥，请打开设置配置模型供应商。");
  }
  if (!provider.model.trim()) {
    throw new ProviderRequestError("缺少模型名称，请打开设置配置模型。");
  }

  if (provider.transport === "gemini") {
    const url = `${trimTrailingSlash(provider.baseUrl)}/models/${encodeURIComponent(
      provider.model
    )}:generateContent?key=${encodeURIComponent(provider.apiKey)}`;
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: createGeminiBody(prompt)
    });
    await ensureOk(response);
    const payload = await response.json();
    return parseTranslationResponse(
      extractGeminiText(payload),
      expectedSegmentIds
    );
  }

  if (!provider.baseUrl.trim()) {
    throw new ProviderRequestError("缺少接口地址，请打开设置配置模型供应商。");
  }

  const response = await fetchImpl(
    `${trimTrailingSlash(provider.baseUrl)}/chat/completions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        "Content-Type": "application/json"
      },
      body: createOpenAiCompatibleBody(provider, prompt)
    }
  );
  await ensureOk(response);
  const payload = await response.json();
  return parseTranslationResponse(
    extractOpenAiCompatibleText(payload),
    expectedSegmentIds
  );
};
