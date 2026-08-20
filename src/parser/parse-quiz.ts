import type { CheckMode, Question, Quiz } from '../core/model';
import type { QuestionTypeRegistry } from '../core/registry';
import { QuizParseError, asRecord, optBoolean, optNumber, optString } from '../core/validate';

/** A recoverable problem found while parsing. */
export interface ParseIssue {
  /** Dotted path into the block, e.g. `questions[2].options`. */
  readonly path: string;
  readonly message: string;
}

/**
 * The result of parsing a block.
 *
 * A malformed question is dropped and reported rather than aborting the whole
 * block: a note with six questions and one typo should still be answerable,
 * with the typo shown where the author can act on it.
 */
export interface ParseOutcome {
  readonly quiz: Quiz | null;
  readonly issues: readonly ParseIssue[];
}

/** Quiz-level defaults, supplied by plugin settings. */
export interface QuizDefaults {
  readonly checkMode: CheckMode;
  readonly partialCredit: boolean;
  readonly shuffleQuestions: boolean;
  readonly shuffleOptions: boolean;
}

function isCheckMode(value: string | undefined): value is CheckMode {
  return value === 'immediate' || value === 'end';
}

/** Reads a mapping of arbitrary values, or `undefined` for anything else. */
function optMap(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Turns decoded YAML into a {@link Quiz}.
 *
 * The document is always a mapping, and `id:` and `title:` are always required:
 *
 * ```yaml
 * id: ts-basics
 * title: TypeScript basics
 * questions:
 *   - type: single
 *     text: …
 * ```
 *
 * The id is the quiz's whole identity — its review schedule, its journal note
 * and its record in `data.json` are all keyed by it — so it is written down
 * rather than derived from the block's text. A block that leaves it out does
 * not render at all: silently inventing one would mean every edit to the quiz
 * quietly starts a new history and abandons the old schedule.
 *
 * @param data - decoded YAML, straight from {@link decodeYaml}
 * @param registry - supplies the handler for each `type:`
 */
export function parseQuiz(
  data: unknown,
  registry: QuestionTypeRegistry,
  defaults: QuizDefaults,
): ParseOutcome {
  const issues: ParseIssue[] = [];

  if (data === null || data === undefined || data === '') {
    return { quiz: null, issues: [{ path: '', message: 'the quiz block is empty' }] };
  }

  let header: Record<string, unknown>;
  try {
    header = asRecord(data, '');
  } catch (error) {
    return { quiz: null, issues: [toIssue(error, '')] };
  }

  // Identity is checked before anything else: with no id there is nothing to
  // attach answers, history or a schedule to, so listing what else is wrong
  // with the questions would only bury the one problem worth fixing.
  const identity = readIdentity(header);
  if ('issues' in identity) return { quiz: null, issues: identity.issues };

  if (!Array.isArray(header.questions)) {
    return {
      quiz: null,
      issues: [{ path: 'questions', message: 'expected a list of questions' }],
    };
  }

  // `shuffle: true` is the shorthand nearly everyone reaches for; the two
  // granular flags override it when present.
  const shuffleAll = header.shuffle === undefined ? undefined : optBoolean(header, 'shuffle', '', false);
  const questionDefaults = { points: optNumber(header, 'points', '', 1) };

  const questions: Question[] = [];
  const seenIds = new Set<string>();
  let forcesAiReview = false;

  header.questions.forEach((raw, index) => {
    const path = `questions[${index}]`;
    try {
      const record = asRecord(raw, path);
      const type = optString(record, 'type', path) ?? 'single';
      const handler = registry.get(type);
      if (!handler) {
        throw new QuizParseError(
          `unknown question type "${type}" (known types: ${registry.keys().join(', ')})`,
          `${path}.type`,
        );
      }
      if (optString(record, 'text', path) === undefined) {
        throw new QuizParseError('expected a non-empty question text', `${path}.text`);
      }

      const id = optString(record, 'id', path) ?? `q${index + 1}`;
      if (seenIds.has(id)) {
        throw new QuizParseError(`duplicate question id "${id}"`, `${path}.id`);
      }
      seenIds.add(id);

      questions.push(handler.parse(record, { index, id, path, defaults: questionDefaults }));
      if (handler.needsAiReview) forcesAiReview = true;
    } catch (error) {
      issues.push(toIssue(error, path));
    }
  });

  if (questions.length === 0) {
    issues.push({ path: 'questions', message: 'no valid questions in this block' });
    return { quiz: null, issues };
  }

  const checkMode = optString(header, 'checkMode', '');
  if (checkMode !== undefined && !isCheckMode(checkMode)) {
    issues.push({ path: 'checkMode', message: 'expected "immediate" or "end"' });
  }

  // A snapshot is a record of one past attempt, so shuffling is forced off no
  // matter what the archived source says: the order the learner saw is gone,
  // and reshuffling it on every render would make the same attempt look
  // different each time it is opened.
  const locked = optBoolean(header, 'readonly', '', false);

  const quiz: Quiz = {
    id: identity.id,
    title: identity.title,
    checkMode: isCheckMode(checkMode) ? checkMode : defaults.checkMode,
    partialCredit: optBoolean(header, 'partialCredit', '', defaults.partialCredit),
    shuffleQuestions: locked
      ? false
      : optBoolean(header, 'shuffleQuestions', '', shuffleAll ?? defaults.shuffleQuestions),
    shuffleOptions: locked
      ? false
      : optBoolean(header, 'shuffleOptions', '', shuffleAll ?? defaults.shuffleOptions),
    questions,
    // Forced on by a question that cannot be graded any other way, rather than
    // reported as a contradiction: `aiReview: false` next to an open task is a
    // block the author has already told us how to grade.
    aiReview: forcesAiReview || optBoolean(header, 'aiReview', '', false),
    locked,
    given: optMap(header.given),
    reviews: optMap(header.reviews),
  };

  return { quiz, issues };
}

/**
 * Reads the two required header fields, reporting both at once.
 *
 * Both together rather than one at a time: an author who forgot one has almost
 * always forgotten the other, and fixing them in two edit-and-re-render rounds
 * is twice the work for no extra information.
 */
function readIdentity(
  header: Record<string, unknown>,
): { id: string; title: string } | { issues: ParseIssue[] } {
  const issues: ParseIssue[] = [];
  let id = '';
  let title = '';

  id = optString(header, 'id', '')?.trim() ?? '';
  if (id === '') {
    issues.push({
      path: 'id',
      message: 'expected `id:` — a stable name for this quiz, which its review history is filed under',
    });
  }

  title = optString(header, 'title', '')?.trim() ?? '';
  if (title === '') {
    issues.push({ path: 'title', message: 'expected `title:` — the name shown above the quiz' });
  }

  return issues.length > 0 ? { issues } : { id, title };
}

function toIssue(error: unknown, fallbackPath: string): ParseIssue {
  if (error instanceof QuizParseError) {
    return { path: error.path || fallbackPath, message: error.message };
  }
  return { path: fallbackPath, message: error instanceof Error ? error.message : String(error) };
}
