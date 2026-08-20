import { ItemView, WorkspaceLeaf, setIcon } from 'obsidian';
import type { AttemptStore, QuizRecord } from '../state/attempt-store';
import { formatPercent } from '../core/scoring';
import { t } from '../i18n/strings';
import { dayKey, formatDay, formatTime } from './dom';

export const REVIEW_VIEW_TYPE = 'nextgen-quiz-ai-review';

/** How often the panel re-renders itself so "due now" stays honest. */
const REFRESH_INTERVAL_MS = 60_000;

/**
 * The spaced-repetition panel: what is due now, and what is coming, grouped by
 * day with the exact time each quiz comes back.
 *
 * It is a reader, not an owner — all scheduling lives in {@link AttemptStore}
 * and `srs/scheduler`, and the panel only projects that state onto a list.
 */
export class ReviewView extends ItemView {
  constructor(
    leaf: WorkspaceLeaf,
    private readonly deps: {
      readonly store: AttemptStore;
      readonly openQuiz: (record: QuizRecord) => void;
      readonly openHistory: (record: QuizRecord) => void;
    },
  ) {
    super(leaf);
  }

  override getViewType(): string {
    return REVIEW_VIEW_TYPE;
  }

  override getDisplayText(): string {
    return t('reviewPanel');
  }

  override getIcon(): string {
    return 'list-checks';
  }

  override async onOpen(): Promise<void> {
    this.render();
    this.registerInterval(window.setInterval(() => this.render(), REFRESH_INTERVAL_MS));
  }

  /** Re-draws the list. Called on open, on a timer, and after every attempt. */
  render(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass('ngq-review');

    const now = Date.now();
    const due = this.deps.store.due(now);
    const upcoming = this.deps.store.upcoming(now);

    if (due.length === 0 && upcoming.length === 0) {
      container.createDiv({ cls: 'ngq-review-empty', text: t('noRecords') });
      return;
    }

    if (due.length > 0) {
      this.renderGroup(container, t('dueNow'), due, { urgent: true });
    } else {
      container.createDiv({ cls: 'ngq-review-empty', text: t('nothingDue') });
    }

    for (const [label, records] of this.groupByDay(upcoming, now)) {
      this.renderGroup(container, label, records, { urgent: false });
    }
  }

  /**
   * Buckets upcoming reviews into calendar days, labelling the next two
   * relatively — a date is precise but "Tomorrow" is what people actually read.
   */
  private groupByDay(records: readonly QuizRecord[], now: number): Map<string, QuizRecord[]> {
    const groups = new Map<string, QuizRecord[]>();
    const todayKey = dayKey(now);
    const tomorrowKey = dayKey(now + 24 * 60 * 60_000);

    for (const record of records) {
      const key = dayKey(record.srs.dueAt);
      const label =
        key === todayKey ? t('today') : key === tomorrowKey ? t('tomorrow') : formatDay(record.srs.dueAt);
      const bucket = groups.get(label);
      if (bucket) bucket.push(record);
      else groups.set(label, [record]);
    }
    return groups;
  }

  private renderGroup(
    parent: HTMLElement,
    label: string,
    records: readonly QuizRecord[],
    options: { urgent: boolean },
  ): void {
    const group = parent.createDiv({ cls: 'ngq-review-group' });
    const heading = group.createDiv({ cls: 'ngq-review-heading' });
    heading.createSpan({ text: label });
    heading.createSpan({ cls: 'ngq-review-count', text: String(records.length) });

    for (const record of records) {
      const row = group.createDiv({ cls: 'ngq-review-row' });
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', '0');

      const main = row.createDiv({ cls: 'ngq-review-main' });
      main.createDiv({ cls: 'ngq-review-title', text: record.title });
      main.createDiv({ cls: 'ngq-review-path', text: record.filePath });

      if (record.historyPath) {
        const history = row.createEl('button', {
          cls: 'ngq-review-history',
          attr: { 'aria-label': t('openHistory') },
        });
        setIcon(history, 'history');
        history.addEventListener('click', (event) => {
          // The row itself opens the quiz; this button must not do both.
          event.stopPropagation();
          this.deps.openHistory(record);
        });
      }

      const meta = row.createDiv({ cls: 'ngq-review-meta' });
      // A single dot in the corner is the whole of "this one is due": the
      // panel is a list of quizzes, not an alarm, and tinting the row, its
      // border and its heading made three lines shout the same thing.
      if (options.urgent) {
        meta.createSpan({ cls: 'ngq-review-dot', attr: { 'aria-label': t('dueNow') } });
      }
      meta.createSpan({ cls: 'ngq-review-time', text: formatTime(record.srs.dueAt) });
      const last = record.attempts.at(-1);
      if (last) {
        const badge = meta.createSpan({ cls: 'ngq-review-score', text: formatPercent(last.score) });
        badge.addClass(last.score >= 0.8 ? 'is-good' : last.score >= 0.5 ? 'is-mixed' : 'is-poor');
        badge.setAttribute('aria-label', `${t('lastScore')}: ${formatPercent(last.score)}`);
      }

      const open = () => this.deps.openQuiz(record);
      row.addEventListener('click', open);
      row.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          open();
        }
      });
    }
  }
}
