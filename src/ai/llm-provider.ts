import type { JsonSchema } from '../core/question-type';

/**
 * Which of the user's two configured models a request should run on.
 *
 * A provider maps this onto its own settings. The split is by *cost shape*
 * rather than by feature: `generation` is spent once per chunk of a note and
 * nobody is watching, `chat` is spent while the learner waits.
 */
export type ModelProfile = 'generation' | 'chat';

/** One structured-output request. */
export interface CompletionRequest {
  readonly system: string;
  readonly user: string;
  /** JSON Schema the response must conform to. */
  readonly schema: JsonSchema;
  /** Schema name sent to the provider; shows up in provider-side logs. */
  readonly schemaName: string;
  /** Defaults to `generation`. */
  readonly profile?: ModelProfile;
}

/** One turn in a free-text conversation. */
export interface ChatMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

/** One open-ended chat request — no schema, just a reply. */
export interface ChatRequest {
  readonly system: string;
  readonly messages: readonly ChatMessage[];
}

/** Raised for anything the user can act on: bad key, rate limit, bad response. */
export class LlmError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'LlmError';
  }
}

/**
 * A bring-your-own-key text model that can return schema-conforming JSON, hold
 * a free-text conversation, and list the models the account can use.
 *
 * Only OpenAI is implemented today; Anthropic and Gemini are UI placeholders
 * (see {@link ../stub-provider}). The interface exists because the *shape* of
 * the integration is the same for every provider worth adding later, and
 * pinning it now costs one file.
 */
export interface LlmProvider {
  readonly name: string;
  /** False when the user has not supplied credentials yet. */
  isConfigured(): boolean;
  /** Resolves to the parsed JSON object described by `request.schema`. */
  complete(request: CompletionRequest): Promise<unknown>;
  /** Resolves to the assistant's reply text. */
  chat(request: ChatRequest): Promise<string>;
  /** Resolves to the chat-capable model ids the account can use. */
  listModels(): Promise<string[]>;
}
