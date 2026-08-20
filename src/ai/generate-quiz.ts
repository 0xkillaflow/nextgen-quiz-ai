import type { Question } from '../core/model';
import type { QuestionTypeRegistry } from '../core/registry';
import { parseQuiz, type ParseIssue } from '../parser/parse-quiz';
import { allocateQuota, chunkMarkdown, packChunks, type SourceChunk } from './chunker';
import { buildQuizSchema, buildSystemPrompt, buildUserPrompt, type GenerationOptions } from './schema';
import { LlmError, type LlmProvider } from './llm-provider';

/** A note (or a fragment of one) to build questions from. */
export interface GenerationSource {
  readonly path: string;
  readonly content: string;
}

/** One generated question, kept alongside the raw object that will be written. */
export interface GeneratedItem {
  /** The model's object, ready to be serialised back into YAML. */
  readonly raw: Record<string, unknown>;
  /** The same object after validation, for previewing it interactively. */
  readonly question: Question;
}

export interface GenerationResult {
  readonly items: readonly GeneratedItem[];
  /** Questions the model returned that failed validation and were dropped. */
  readonly discarded: readonly ParseIssue[];
}

/** Progress and cancellation hooks for the dialog. */
export interface GenerationHooks {
  onProgress?(completed: number, total: number): void;
  /** Polled between chunks — `requestUrl` cannot abort a request in flight. */
  isCancelled?(): boolean;
}

/**
 * Turns notes into validated quiz questions.
 *
 * The model's output is not trusted: every returned object goes back through
 * the same {@link parseQuiz} the note parser uses, so anything malformed is
 * dropped before it can reach the vault. That also means a generated block is
 * guaranteed to render — if it parsed here, it parses in the note.
 */
export async function generateQuiz(
  deps: {
    readonly provider: LlmProvider;
    readonly registry: QuestionTypeRegistry;
    /** The user's own standing instructions; blank uses the built-in ones. */
    readonly systemPrompt?: string;
  },
  sources: readonly GenerationSource[],
  options: GenerationOptions,
  hooks: GenerationHooks = {},
): Promise<GenerationResult> {
  const enabledTypes = deps.registry
    .all()
    .filter((type) => options.types.includes(type.type))
    // A type nobody can grade without the model must not reach a quiz that
    // will never call it. The dialog hides these already; this is the
    // invariant, stated where it cannot be clicked past.
    .filter((type) => options.aiReview || !type.needsAiReview);
  if (enabledTypes.length === 0) throw new LlmError('No question types are enabled.');

  const chunkSize = Math.max(2000, Math.floor(120_000 / Math.max(1, options.count)));
  const perNote: SourceChunk[] = sources.flatMap((source) =>
    chunkMarkdown(source.path, source.content, chunkSize),
  );
  // Notes are cut up one at a time but sent together: see `packChunks`. Ten
  // notes of a paragraph each are one request, not ten.
  const chunks = packChunks(perNote, chunkSize);
  if (chunks.length === 0) throw new LlmError('There is no text to build a quiz from.');

  const schema = buildQuizSchema(enabledTypes);
  const system = buildSystemPrompt(enabledTypes, deps.systemPrompt);
  const quota = allocateQuota(chunks, options.count);

  const raws: Record<string, unknown>[] = [];
  for (const [index, chunk] of chunks.entries()) {
    if (hooks.isCancelled?.()) break;
    hooks.onProgress?.(index, chunks.length);

    const response = await deps.provider.complete({
      system,
      user: buildUserPrompt(chunk.text, options, quota[index] ?? 1),
      schema,
      schemaName: 'quiz',
    });

    const returned = (response as { questions?: unknown }).questions;
    if (Array.isArray(returned)) {
      raws.push(...returned.filter(isRecord));
    }
  }
  hooks.onProgress?.(chunks.length, chunks.length);

  return validate(raws, deps.registry);
}

/**
 * Validates raw model output by round-tripping it through the note parser.
 *
 * Synthetic ids are injected first so that each surviving question can be
 * matched back to the raw object it came from — the parser drops invalid
 * entries, which would otherwise leave the two lists misaligned.
 */
function validate(raws: readonly Record<string, unknown>[], registry: QuestionTypeRegistry): GenerationResult {
  const tagged = raws.map((raw, index) => ({ ...raw, id: `g${index}` }));

  // The id and title are placeholders: this parse exists only to validate the
  // questions. The real ones are chosen in the dialog and written by the
  // caller when the block is inserted.
  const { quiz, issues } = parseQuiz(
    { id: 'generated', title: 'Generated', questions: tagged },
    registry,
    { checkMode: 'end', partialCredit: true, shuffleQuestions: false, shuffleOptions: false },
  );

  const items: GeneratedItem[] = [];
  for (const question of quiz?.questions ?? []) {
    const index = Number(question.id.slice(1));
    const raw = raws[index];
    if (raw) items.push({ raw, question });
  }

  return { items, discarded: issues.filter((issue) => issue.path.startsWith('questions[')) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
