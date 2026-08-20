/**
 * What the plugin knows about OpenAI model ids.
 *
 * Kept apart from {@link OpenAiProvider} because it is pure string knowledge —
 * no transport, no Obsidian — and because every one of these rules exists to
 * stop a request that would come back as a 400. Model families differ in
 * which roles they accept and which parameters they understand, and the only
 * hint available before sending is the id.
 */

/** How hard a reasoning model should think before answering. */
export type ReasoningEffort = 'default' | 'minimal' | 'low' | 'medium' | 'high';

/** In menu order. `default` sends no parameter and leaves it to the provider. */
export const REASONING_EFFORTS: readonly ReasoningEffort[] = [
  'default',
  'minimal',
  'low',
  'medium',
  'high',
];

/**
 * Chat-capable model id prefixes.
 *
 * OpenAI's `/models` endpoint also lists embedding, transcription, TTS and
 * image models, which this plugin has no use for and which would silently
 * fail generation or chat if picked from an unfiltered list.
 */
const CHAT_MODEL_PREFIXES = ['gpt-', 'o1', 'o3', 'o4', 'chatgpt-'];

export function isChatModel(id: string): boolean {
  return CHAT_MODEL_PREFIXES.some((prefix) => id.startsWith(prefix));
}

/**
 * True for models that think before answering.
 *
 * The o-series does, and so does GPT-5 — except its `-chat` variants, which
 * are the plain conversational build of the same family and reject the
 * reasoning parameter.
 */
export function isReasoningModel(id: string): boolean {
  if (id.startsWith('gpt-5')) return !id.includes('-chat');
  return /^o[1-9](-|$)/.test(id);
}

/**
 * True when `reasoning_effort` may be sent.
 *
 * The first o-series models reason but predate the parameter, and sending it
 * to them is an error rather than a no-op.
 */
export function supportsEffort(id: string): boolean {
  return isReasoningModel(id) && !id.startsWith('o1-mini') && !id.startsWith('o1-preview');
}

/** `minimal` is a GPT-5 addition; the o-series stops at `low`. */
export function supportsMinimalEffort(id: string): boolean {
  return id.startsWith('gpt-5');
}

/**
 * Which role carries the standing instructions.
 *
 * Reasoning models renamed the system turn to `developer`. The two earliest
 * o-series models take neither, which is what the `null` case means: the
 * caller has to fold the instructions into the first user turn instead.
 */
export function systemRoleFor(id: string): 'system' | 'developer' | null {
  if (id.startsWith('o1-mini') || id.startsWith('o1-preview')) return null;
  return isReasoningModel(id) ? 'developer' : 'system';
}

/**
 * The reasoning parameter for one request, or nothing at all.
 *
 * Returns a spreadable object so the call site stays a single line and no
 * request body ever carries an explicit `undefined`.
 */
export function effortParams(id: string, effort: ReasoningEffort): Record<string, string> {
  if (effort === 'default' || !supportsEffort(id)) return {};
  if (effort === 'minimal' && !supportsMinimalEffort(id)) return { reasoning_effort: 'low' };
  return { reasoning_effort: effort };
}
