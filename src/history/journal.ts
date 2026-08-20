import { toYaml } from '../parser/serialize-quiz';

/**
 * One archived revision of a quiz.
 *
 * `source` is the block's YAML verbatim, which is why nothing in the plugin
 * needs to serialise a parsed {@link Quiz} back to YAML: the text that produced
 * an attempt is simply kept.
 */
export interface JournalVersion {
  readonly hash: string;
  /** ISO timestamp of the first attempt recorded against this revision. */
  readonly since: string;
  readonly source: string;
}

/**
 * One turn of a question's AI discussion, as archived.
 *
 * Structurally identical to {@link ChatMessage} but declared here on purpose:
 * the journal is the archive format, and it must not depend on which AI layer
 * happens to produce the conversation.
 */
export interface JournalChatTurn {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

/** Archived discussions, keyed by question id. */
export type JournalChats = Readonly<Record<string, readonly JournalChatTurn[]>>;

/**
 * One archived AI verdict.
 *
 * Declared here for the same reason {@link JournalChatTurn} is: the journal is
 * the archive format, and it must not change shape because the domain model
 * did. Structurally an {@link AiVerdict}.
 */
export interface JournalVerdict {
  readonly score: number;
  readonly feedback: string;
}

/** Archived AI marking, keyed by question id. */
export type JournalReviews = Readonly<Record<string, JournalVerdict>>;

/** One finished attempt. */
export interface JournalAttempt {
  /**
   * Stable handle for this attempt, so a discussion that continues *after* the
   * quiz was graded can be written back into the right entry. Two attempts of
   * one quiz can share a minute, which is why `at` is not used for this.
   */
  readonly id: string;
  /** ISO timestamp, to the minute. */
  readonly at: string;
  /** {@link JournalVersion.hash} of the questions that were answered. */
  readonly version: string;
  readonly score: number;
  readonly correct: number;
  readonly total: number;
  /** Raw answers keyed by question id, as produced by each question type. */
  readonly given: Readonly<Record<string, unknown>>;
  /**
   * What was discussed with the AI during this attempt. Absent when nothing
   * was asked, which is the common case — an empty map per attempt would be
   * pure noise in a file people are meant to be able to read.
   */
  readonly chats?: JournalChats;
  /**
   * How the AI marked each answer. Absent for a quiz without AI review, which
   * is most of them, and kept for the ones with it: an open task's score is
   * *only* recoverable from here, and replaying the attempt without it would
   * silently show every written answer as wrong.
   */
  readonly reviews?: JournalReviews;
}

/** The machine-readable half of a history note. */
export interface Journal {
  readonly versions: readonly JournalVersion[];
  /** Oldest first, matching the order they were appended. */
  readonly attempts: readonly JournalAttempt[];
}

export const EMPTY_JOURNAL: Journal = { versions: [], attempts: [] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Reads a journal from decoded YAML.
 *
 * Lenient by design: a journal is an ordinary note the user can open and edit,
 * and one mangled attempt must not cost them the other nine. Anything that does
 * not parse is dropped silently.
 */
export function parseJournal(data: unknown): Journal {
  if (!isRecord(data)) return EMPTY_JOURNAL;

  const versions: JournalVersion[] = [];
  for (const raw of Array.isArray(data.versions) ? data.versions : []) {
    if (!isRecord(raw)) continue;
    const { hash, since, source } = raw;
    if (typeof hash === 'string' && typeof source === 'string') {
      versions.push({ hash, since: typeof since === 'string' ? since : '', source });
    }
  }

  const known = new Set(versions.map((version) => version.hash));
  const attempts: JournalAttempt[] = [];
  for (const raw of Array.isArray(data.attempts) ? data.attempts : []) {
    if (!isRecord(raw)) continue;
    const { id, at, version, score, correct, total, given, chats, reviews } = raw;
    if (typeof at !== 'string' || typeof version !== 'string' || !known.has(version)) continue;
    const parsedChats = parseChats(chats);
    const parsedReviews = parseReviews(reviews);
    attempts.push({
      // Attempts written before ids existed fall back to their timestamp: it
      // is what the plugin used to identify them by, and it keeps a journal
      // written by an older release addressable instead of unpatchable.
      id: typeof id === 'string' && id !== '' ? id : at,
      at,
      version,
      score: typeof score === 'number' ? score : 0,
      correct: typeof correct === 'number' ? correct : 0,
      total: typeof total === 'number' ? total : 0,
      given: isRecord(given) ? given : {},
      ...(parsedChats ? { chats: parsedChats } : {}),
      ...(parsedReviews ? { reviews: parsedReviews } : {}),
    });
  }

  return { versions, attempts };
}

/**
 * Reads an archived discussion map, dropping anything malformed.
 *
 * @returns null when nothing survived, so the caller can leave the key out
 * entirely rather than writing an empty map back
 */
function parseChats(raw: unknown): JournalChats | null {
  if (!isRecord(raw)) return null;

  const chats: Record<string, JournalChatTurn[]> = {};
  for (const [questionId, value] of Object.entries(raw)) {
    const turns: JournalChatTurn[] = [];
    for (const turn of Array.isArray(value) ? value : []) {
      if (!isRecord(turn)) continue;
      const { role, content } = turn;
      if ((role === 'user' || role === 'assistant') && typeof content === 'string') {
        turns.push({ role, content });
      }
    }
    if (turns.length > 0) chats[questionId] = turns;
  }

  return Object.keys(chats).length > 0 ? chats : null;
}

/**
 * Reads archived marking, dropping anything malformed.
 *
 * @returns null when nothing survived, so the key can be left out entirely
 */
function parseReviews(raw: unknown): JournalReviews | null {
  if (!isRecord(raw)) return null;

  const reviews: Record<string, JournalVerdict> = {};
  for (const [questionId, value] of Object.entries(raw)) {
    if (!isRecord(value)) continue;
    const { score, feedback } = value;
    if (typeof score !== 'number' || !Number.isFinite(score)) continue;
    reviews[questionId] = {
      score: Math.max(0, Math.min(1, score)),
      feedback: typeof feedback === 'string' ? feedback : '',
    };
  }

  return Object.keys(reviews).length > 0 ? reviews : null;
}

/** Drops empty conversations, so an untouched question adds nothing to the file. */
export function pruneChats(chats: JournalChats): JournalChats | undefined {
  const kept = Object.entries(chats).filter(([, turns]) => turns.length > 0);
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
}

/**
 * Replaces one attempt's archived discussion.
 *
 * Separate from {@link appendAttempt} because a discussion outlives the moment
 * the quiz is graded: the learner reads the verdict, *then* asks about it, and
 * those turns belong to the attempt that is already on file.
 *
 * @returns the journal unchanged when the attempt is not in it — it may have
 * been trimmed away, or the file edited by hand
 */
export function setAttemptChats(journal: Journal, attemptId: string, chats: JournalChats): Journal {
  if (!journal.attempts.some((attempt) => attempt.id === attemptId)) return journal;

  const pruned = pruneChats(chats);
  return {
    versions: journal.versions,
    attempts: journal.attempts.map((attempt) => {
      if (attempt.id !== attemptId) return attempt;
      const { chats: _previous, ...rest } = attempt;
      return pruned ? { ...rest, chats: pruned } : rest;
    }),
  };
}

/** Serialises a journal to the YAML that goes inside a `quiz-history` block. */
export function serializeJournal(journal: Journal): string {
  return toYaml({
    versions: journal.versions.map((version) => ({
      hash: version.hash,
      since: version.since,
      source: version.source,
    })),
    attempts: journal.attempts.map((attempt) => ({
      id: attempt.id,
      at: attempt.at,
      version: attempt.version,
      score: Number(attempt.score.toFixed(4)),
      correct: attempt.correct,
      total: attempt.total,
      given: attempt.given,
      // `undefined` is skipped by the emitter, which is how an attempt with no
      // discussion stays a six-line entry.
      chats: attempt.chats ? pruneChats(attempt.chats) : undefined,
      reviews: attempt.reviews,
    })),
  });
}

/** A new attempt plus the revision it was answered against. */
export interface AttemptInput {
  readonly attempt: JournalAttempt;
  /** Verbatim source, used only if this revision is not already on file. */
  readonly source: string;
}

/**
 * Appends an attempt, registering its revision if it is new and trimming the
 * archive to `keep` attempts.
 *
 * Revisions left without a single attempt pointing at them are dropped too —
 * otherwise trimming would leave the file carrying the full text of quizzes
 * nobody can reach any more, which is exactly the bloat the format exists to
 * avoid.
 *
 * @param keep - maximum attempts to retain; `0` or less means unlimited
 */
export function appendAttempt(journal: Journal, input: AttemptInput, keep: number): Journal {
  const { attempt, source } = input;

  const versions = journal.versions.some((version) => version.hash === attempt.version)
    ? journal.versions.slice()
    : [...journal.versions, { hash: attempt.version, since: attempt.at, source }];

  const all = [...journal.attempts, attempt];
  const attempts = keep > 0 ? all.slice(-keep) : all;
  const reachable = new Set(attempts.map((entry) => entry.version));

  return { versions: versions.filter((version) => reachable.has(version.hash)), attempts };
}

/** Newest first — the order a reader wants. */
export function attemptsNewestFirst(journal: Journal): JournalAttempt[] {
  return journal.attempts.slice().reverse();
}

/** `2026-08-19T11:42` → `2026-08-19 11:42`. */
function displayDate(iso: string): string {
  return iso.replace('T', ' ').slice(0, 16);
}

/**
 * The human-readable half of a history note: a plain Markdown table.
 *
 * The journal block above is compact but unreadable without the plugin, so the
 * same data is restated here in a form that survives being opened anywhere —
 * another editor, a diff, a plain-text backup.
 *
 * Nothing marks it out as generated. It used to sit between a pair of HTML
 * comments, which is the obvious way to find it again — but Obsidian's Live
 * Preview shows an HTML comment as raw source and stops rendering the table
 * under it, so the one region of the note meant to be readable at a glance was
 * the one that looked like markup. It is found by its own header row instead;
 * see `SUMMARY_PATTERN` in `history-file.ts`.
 */
export function summaryTable(journal: Journal): string {
  const rows = attemptsNewestFirst(journal).map((attempt) => {
    const percent = `${Math.round(attempt.score * 100)}%`;
    return `| ${displayDate(attempt.at)} | ${percent} | ${attempt.correct}/${attempt.total} |`;
  });

  return [SUMMARY_HEADER, '| --- | --- | --- |', ...rows].join('\n');
}

/**
 * The table's first line, and the handle the next write finds it by.
 *
 * Exported so that the pattern which matches it and the code which writes it
 * cannot drift apart: change this and both ends move together.
 */
export const SUMMARY_HEADER = '| Date | Score | Correct |';
