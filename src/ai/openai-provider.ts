import { requestUrl } from 'obsidian';
import type { OpenAiSettings } from '../settings/settings';
import { effortParams, isChatModel, systemRoleFor } from './models';
import { LlmError, type ChatMessage, type ChatRequest, type CompletionRequest, type LlmProvider } from './llm-provider';

/** The one message shape both `/chat/completions` callers unwrap. */
interface ChatCompletionMessage {
  content?: string;
  refusal?: string;
}

/** One turn as the API takes it — the role widens to `developer` for the o-series. */
interface OutgoingMessage {
  role: string;
  content: string;
}

/**
 * Puts the standing instructions in whichever role the model accepts.
 *
 * The two earliest o-series models take no instruction turn at all, so theirs
 * is folded into the first user message: losing the instructions entirely
 * would quietly produce worse questions, which is harder to notice than an
 * error would have been.
 */
function withInstructions(
  model: string,
  system: string,
  turns: readonly ChatMessage[],
): OutgoingMessage[] {
  const role = systemRoleFor(model);
  if (role) return [{ role, content: system }, ...turns];

  const [first, ...rest] = turns;
  if (!first) return [{ role: 'user', content: system }];
  return [{ role: 'user', content: `${system}\n\n${first.content}` }, ...rest];
}

/**
 * OpenAI Chat Completions: structured outputs for generation, free-text for
 * the per-question chat, plus a filtered model listing for the settings tab.
 *
 * Which roles and parameters a given model accepts is decided in `models.ts`,
 * from the id alone — the API offers no way to ask beforehand, and getting it
 * wrong is a 400 rather than a graceful degradation.
 *
 * Uses Obsidian's {@link requestUrl} rather than `fetch`: it is not subject to
 * the renderer's CORS policy and works identically on desktop and mobile,
 * which plain `fetch` does not.
 *
 * The trade-off is that `requestUrl` exposes no abort signal, so a request in
 * flight cannot be cancelled — {@link generateQuiz} therefore checks for
 * cancellation between chunks instead of mid-request.
 */
export class OpenAiProvider implements LlmProvider {
  readonly name = 'OpenAI';

  constructor(private readonly settings: OpenAiSettings) {}

  isConfigured(): boolean {
    return this.settings.apiKey.trim() !== '';
  }

  async complete(request: CompletionRequest): Promise<unknown> {
    const chat = request.profile === 'chat';
    const model = chat ? this.settings.chatModel : this.settings.generationModel;
    const message = await this.chatCompletion({
      model,
      messages: withInstructions(model, request.system, [{ role: 'user', content: request.user }]),
      response_format: {
        type: 'json_schema',
        json_schema: { name: request.schemaName, strict: true, schema: request.schema },
      },
      ...effortParams(model, chat ? this.settings.chatReasoning : this.settings.generationReasoning),
    });

    const content = message.content;
    if (!content) throw new LlmError('The model returned an empty response.');
    try {
      return JSON.parse(content);
    } catch {
      throw new LlmError('The model returned malformed JSON.');
    }
  }

  async chat(request: ChatRequest): Promise<string> {
    const model = this.settings.chatModel;
    const message = await this.chatCompletion({
      model,
      messages: withInstructions(model, request.system, request.messages),
      ...effortParams(model, this.settings.chatReasoning),
    });
    if (!message.content) throw new LlmError('The model returned an empty response.');
    return message.content;
  }

  async listModels(): Promise<string[]> {
    const payload = await this.request<{ data?: { id?: string }[] }>('/models', { method: 'GET' });
    const ids = (payload.data ?? [])
      .map((entry) => entry.id)
      .filter((id): id is string => typeof id === 'string');
    return ids.filter(isChatModel).sort();
  }

  /** Posts to `/chat/completions` and unwraps the first choice's message. */
  private async chatCompletion(body: Record<string, unknown>): Promise<ChatCompletionMessage> {
    const payload = await this.request<{ choices?: { message?: ChatCompletionMessage }[] }>(
      '/chat/completions',
      { method: 'POST', body: JSON.stringify(body) },
    );
    const message = payload.choices?.[0]?.message;
    if (message?.refusal) throw new LlmError(`The model declined: ${message.refusal}`);
    return message ?? {};
  }

  /** Shared request plumbing: auth header, error extraction, JSON parsing. */
  private async request<T>(path: string, init: { method: string; body?: string }): Promise<T> {
    if (!this.isConfigured()) throw new LlmError('No API key configured.');

    const response = await requestUrl({
      url: `${this.settings.baseUrl.replace(/\/+$/, '')}${path}`,
      method: init.method,
      contentType: 'application/json',
      headers: { Authorization: `Bearer ${this.settings.apiKey.trim()}` },
      // Errors carry a useful message in the body, so let them through rather
      // than having requestUrl reject with a bare status.
      throw: false,
      body: init.body,
    });

    if (response.status >= 400) {
      throw new LlmError(extractErrorMessage(response.text, response.status), response.status);
    }
    return response.json as T;
  }
}

/** Pulls `error.message` out of an OpenAI error body, with a sane fallback. */
function extractErrorMessage(body: string, status: number): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } };
    if (parsed.error?.message) return parsed.error.message;
  } catch {
    // Not JSON — fall through to the generic message.
  }
  return `Request failed with status ${status}.`;
}
