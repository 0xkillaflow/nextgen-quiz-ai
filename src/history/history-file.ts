import { App, TFile, normalizePath } from 'obsidian';
import type { Quiz } from '../core/model';
import type { QuizResult } from '../core/scoring';
import { hashString } from '../core/rng';
import { decodeYaml } from '../parser/yaml';
import { blockBody, renderDocument } from './journal-document';
import {
  appendAttempt,
  parseJournal,
  setAttemptChats,
  type Journal,
  type JournalAttempt,
  type JournalChats,
  type JournalReviews,
} from './journal';

/** Settings that govern the journal files. */
export interface HistorySettings {
  enabled: boolean;
  /** Vault-relative folder the journals live in. */
  folder: string;
  /** Attempts to keep per quiz; `0` means unlimited. */
  keepAttempts: number;
}

/** Everything needed to file one attempt away. */
export interface RecordRequest {
  readonly quiz: Quiz;
  /** The block's YAML verbatim, as handed to the code block processor. */
  readonly source: string;
  /** Fingerprint of the questions that were answered. */
  readonly version: string;
  readonly result: QuizResult;
  readonly given: Record<string, unknown>;
  /** Note the quiz lives in, linked from the journal. */
  readonly sourcePath: string;
  /** Journal path from a previous attempt, if one is known. */
  readonly existingPath?: string;
  /** Discussions held before the quiz was graded, keyed by question id. */
  readonly chats?: JournalChats;
  /** AI marking for this attempt, keyed by question id. */
  readonly reviews?: JournalReviews;
}

/**
 * Where an attempt ended up.
 *
 * The id is what lets a discussion that continues after grading be written
 * back into the entry it belongs to; see {@link HistoryStore.updateChats}.
 */
export interface RecordedAttempt {
  readonly path: string;
  readonly attemptId: string;
}

/**
 * Writes attempt journals as ordinary notes.
 *
 * The journal is an archive, not the source of truth: scheduling lives in the
 * plugin's `data.json`, so deleting a journal costs the reader a record and
 * nothing else. Everything outside the two regions this class manages — the
 * frontmatter keys, the summary table and the `quiz-history` block — is left
 * exactly as the user left it, so notes added to a journal survive.
 */
export class HistoryStore {
  constructor(
    private readonly app: App,
    private readonly settings: () => HistorySettings,
  ) {}

  /**
   * Appends an attempt to the quiz's journal, creating it if needed.
   *
   * @returns where it landed, for the caller to remember
   */
  async record(request: RecordRequest): Promise<RecordedAttempt> {
    const settings = this.settings();
    const path = await this.resolvePath(request, settings.folder);
    const file = await this.ensureFile(path);

    const attempt: JournalAttempt = {
      id: newAttemptId(),
      at: toMinuteIso(Date.now()),
      version: request.version,
      score: request.result.ratio,
      correct: request.result.correctCount,
      total: request.result.questionCount,
      given: request.given,
      ...(request.chats ? { chats: request.chats } : {}),
      ...(request.reviews && Object.keys(request.reviews).length > 0
        ? { reviews: request.reviews }
        : {}),
    };

    await this.app.vault.process(file, (data) =>
      renderDocument(data, appendAttempt(readJournal(data), { attempt, source: request.source }, settings.keepAttempts)),
    );

    // Frontmatter mirrors what actually landed in the file — read back rather
    // than derived from the in-memory journal, so trimming and any hand edits
    // are reflected instead of contradicted.
    const written = readJournal(await this.app.vault.read(file));
    await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
      frontmatter['ngq-id'] = request.quiz.id;
      frontmatter['ngq-source'] = `[[${request.sourcePath.replace(/\.md$/, '')}]]`;
      frontmatter['attempts'] = written.attempts.length;
      const last = written.attempts.at(-1);
      if (last) {
        frontmatter['last-score'] = Number(last.score.toFixed(2));
        frontmatter['last-attempt'] = last.at;
      }
    });

    return { path, attemptId: attempt.id };
  }

  /**
   * Rewrites one archived attempt's discussion.
   *
   * Called every time a chat turn lands after the attempt was graded, which is
   * the normal way a discussion happens: you read the verdict, then ask why.
   * A no-op when the attempt is no longer in the file — trimmed away, or the
   * journal deleted — rather than an error, since nothing the learner can act
   * on has gone wrong.
   */
  async updateChats(path: string, attemptId: string, chats: JournalChats): Promise<void> {
    const file = this.app.vault.getFileByPath(normalizePath(path));
    if (!file) return;
    await this.app.vault.process(file, (data) =>
      renderDocument(data, setAttemptChats(readJournal(data), attemptId, chats)),
    );
  }

  /** Reads a journal by path, for callers that only want to display it. */
  async read(path: string): Promise<Journal | null> {
    const file = this.app.vault.getFileByPath(normalizePath(path));
    if (!file) return null;
    return readJournal(await this.app.vault.read(file));
  }

  private async resolvePath(request: RecordRequest, folder: string): Promise<string> {
    if (request.existingPath && this.app.vault.getFileByPath(normalizePath(request.existingPath))) {
      return normalizePath(request.existingPath);
    }
    const name = journalFileName(request.quiz.title, request.quiz.id);
    return normalizePath(`${folder}/${name}.md`);
  }

  private async ensureFile(path: string): Promise<TFile> {
    const existing = this.app.vault.getFileByPath(path);
    if (existing) return existing;

    const folder = path.slice(0, path.lastIndexOf('/'));
    if (folder && !this.app.vault.getFolderByPath(folder)) {
      await this.app.vault.createFolder(folder).catch(() => {
        // A concurrent attempt may have created it first; that is fine.
      });
    }
    return this.app.vault.create(path, '');
  }
}

/** Extracts and parses the journal block from a note's text. */
function readJournal(document: string): Journal {
  const body = blockBody(document);
  if (body === null) return { versions: [], attempts: [] };
  const decoded = decodeYaml(body);
  return 'error' in decoded ? { versions: [], attempts: [] } : parseJournal(decoded.data);
}

/**
 * A readable, collision-free file name.
 *
 * The title alone is not unique — two notes may both hold a quiz called
 * "Basics" — so a short hash of the quiz id is appended. Characters Obsidian
 * treats specially in links are stripped rather than escaped.
 */
export function journalFileName(title: string, quizId: string): string {
  const base =
    title
      .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Quiz';
  return `${base} ${hashString(quizId).toString(36)}`;
}

/**
 * A short, collision-free handle for one attempt.
 *
 * Time-ordered prefix so a glance at the file still tells you which entry is
 * which, plus four random characters because the prefix alone repeats within
 * the same millisecond across two open notes.
 */
function newAttemptId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** `2026-08-19T11:42` — seconds are noise in an attempt log. */
function toMinuteIso(timestamp: number): string {
  const date = new Date(timestamp - new Date().getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}
