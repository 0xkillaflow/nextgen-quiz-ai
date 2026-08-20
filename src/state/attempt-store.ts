import type { QuizResult } from '../core/scoring';
import type { Quiz } from '../core/model';
import { initialState, schedule, type SrsState } from '../srs/scheduler';

/** A single finished attempt, kept for the history sparkline and stats. */
export interface Attempt {
  readonly at: number;
  readonly score: number;
  readonly correct: number;
  readonly total: number;
}

/** Everything remembered about one quiz across sessions. */
export interface QuizRecord {
  /** The quiz's stable id — the store's key. */
  readonly id: string;
  title: string;
  /** Last known location, so the review panel can open the note. */
  filePath: string;
  /** Journal note this quiz's attempts are archived in, once one exists. */
  historyPath?: string;
  srs: SrsState;
  attempts: Attempt[];
}

/** How many attempts to keep per quiz before dropping the oldest. */
const HISTORY_LIMIT = 20;

/**
 * Persistent attempt history and review scheduling.
 *
 * Records live in the plugin's `data.json`, never in the user's notes: a quiz
 * block is authored content, and rewriting it on every attempt would churn the
 * vault, break sync merges and pollute file history.
 */
export class AttemptStore {
  constructor(
    private readonly records: Record<string, QuizRecord>,
    /** Debounced write-through supplied by the plugin. */
    private readonly requestSave: () => void,
  ) {}

  get(quizId: string): QuizRecord | undefined {
    return this.records[quizId];
  }

  /** Every tracked quiz, newest due date first. */
  all(): QuizRecord[] {
    return Object.values(this.records);
  }

  /** Quizzes due at or before `now`, most overdue first. */
  due(now: number): QuizRecord[] {
    return this.all()
      .filter((record) => record.srs.dueAt <= now)
      .sort((a, b) => a.srs.dueAt - b.srs.dueAt);
  }

  /** Quizzes scheduled for later, soonest first. */
  upcoming(now: number): QuizRecord[] {
    return this.all()
      .filter((record) => record.srs.dueAt > now)
      .sort((a, b) => a.srs.dueAt - b.srs.dueAt);
  }

  /**
   * Records a finished attempt and advances the schedule.
   *
   * @returns the updated record, so the caller can tell the learner when the
   * quiz comes back
   */
  recordAttempt(quiz: Quiz, filePath: string, result: QuizResult, now = Date.now()): QuizRecord {
    const existing = this.records[quiz.id];
    const record: QuizRecord = existing ?? {
      id: quiz.id,
      title: quiz.title,
      filePath,
      srs: initialState(now),
      attempts: [],
    };

    record.title = quiz.title;
    record.filePath = filePath;
    record.srs = schedule(existing ? existing.srs : null, result.ratio, now);
    record.attempts = [
      ...record.attempts,
      { at: now, score: result.ratio, correct: result.correctCount, total: result.questionCount },
    ].slice(-HISTORY_LIMIT);

    this.records[quiz.id] = record;
    this.requestSave();
    return record;
  }

  /** Drops a record — used when the learner resets a quiz's progress. */
  forget(quizId: string): void {
    delete this.records[quizId];
    this.requestSave();
  }

  /** Drops records whose note no longer exists. */
  prune(fileExists: (path: string) => boolean): number {
    let removed = 0;
    for (const record of this.all()) {
      if (!fileExists(record.filePath)) {
        delete this.records[record.id];
        removed++;
      }
    }
    if (removed > 0) this.requestSave();
    return removed;
  }
}
