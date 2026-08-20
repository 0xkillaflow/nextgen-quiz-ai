import { setIcon } from 'obsidian';
import type { QuestionTypeRegistry } from '../core/registry';
import { formatPercent } from '../core/scoring';
import { parseQuiz, type QuizDefaults } from '../parser/parse-quiz';
import { decodeYaml } from '../parser/yaml';
import { attemptsNewestFirst, type Journal, type JournalAttempt } from '../history/journal';
import { t } from '../i18n/strings';
import { formatDateTime, type MarkdownContext } from './dom';
import { renderParseIssues } from './error-view';
import { QuizView } from './quiz-view';

export interface HistoryViewDeps {
  readonly markdown: MarkdownContext;
  readonly registry: QuestionTypeRegistry;
  readonly defaults: QuizDefaults;
}

/**
 * Renders a `quiz-history` block: one archived attempt at a time, with a
 * stepper to move between them.
 *
 * Showing a single attempt is the whole reason the journal format keeps
 * questions once and answers per attempt. A note with ten attempts of a
 * thirty-question quiz would otherwise render three hundred question cards on
 * open; here it renders thirty, whichever attempt you are looking at.
 */
export class HistoryView {
  private readonly attempts: JournalAttempt[];
  private index = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly journal: Journal,
    private readonly deps: HistoryViewDeps,
  ) {
    this.attempts = attemptsNewestFirst(journal);
  }

  render(): void {
    this.root.empty();
    this.root.addClass('ngq-history');

    if (this.attempts.length === 0) {
      this.root.createDiv({ cls: 'ngq-history-empty', text: t('noAttempts') });
      return;
    }

    const attempt = this.attempts[this.index] as JournalAttempt;
    this.renderStepper(attempt);
    this.renderAttempt(this.root.createDiv({ cls: 'ngq-history-body' }), attempt);
  }

  private renderStepper(attempt: JournalAttempt): void {
    const bar = this.root.createDiv({ cls: 'ngq-history-bar' });

    // Newest attempt is index 0, so "previous" walks forward through the array.
    this.stepButton(bar, 'chevron-left', t('newerAttempt'), -1);
    bar.createSpan({
      cls: 'ngq-history-position',
      text: `${this.index + 1} / ${this.attempts.length}`,
    });
    this.stepButton(bar, 'chevron-right', t('olderAttempt'), 1);

    bar.createSpan({ cls: 'ngq-history-date', text: formatDateTime(attempt.at) });

    const score = bar.createSpan({ cls: 'ngq-history-score', text: formatPercent(attempt.score) });
    score.addClass(attempt.score >= 0.8 ? 'is-good' : attempt.score >= 0.5 ? 'is-mixed' : 'is-poor');
    bar.createSpan({
      cls: 'ngq-history-tally',
      text: `${attempt.correct}/${attempt.total} ${t('correctCount')}`,
    });
  }

  private stepButton(parent: HTMLElement, icon: string, label: string, delta: number): void {
    const button = parent.createEl('button', { cls: 'ngq-history-step', attr: { 'aria-label': label } });
    setIcon(button, icon);
    button.disabled = this.index + delta < 0 || this.index + delta >= this.attempts.length;
    button.addEventListener('click', () => {
      this.index += delta;
      this.render();
    });
  }

  /**
   * Rebuilds the quiz the learner actually saw, by parsing the archived source
   * for this attempt's revision and injecting the recorded answers.
   */
  private renderAttempt(parent: HTMLElement, attempt: JournalAttempt): void {
    const version = this.journal.versions.find((entry) => entry.hash === attempt.version);
    if (!version) {
      renderParseIssues(parent, [{ path: `attempt ${attempt.at}`, message: t('missingVersion') }], true);
      return;
    }

    const decoded = decodeYaml(version.source);
    if ('error' in decoded) {
      renderParseIssues(parent, [{ path: `versions.${version.hash}`, message: decoded.error }], true);
      return;
    }

    // The archived source is the block verbatim, so it already carries the
    // quiz's own `id:` and `title:`; only the snapshot keys are layered on.
    const base = { ...(decoded.data as Record<string, unknown>) };

    const { quiz, issues } = parseQuiz(
      { ...base, readonly: true, given: attempt.given, reviews: attempt.reviews ?? {} },
      this.deps.registry,
      this.deps.defaults,
    );

    if (issues.length > 0) renderParseIssues(parent, issues, quiz === null);
    if (!quiz) return;

    // No `onFinished`: an archived attempt is never recorded again. No
    // summary panel either: the stepper bar above already states this
    // attempt's score and correct count. And no `chat` callback: the
    // discussions are replayed as they happened, but this block lives *inside*
    // the journal it would have to write to, so a new turn here would rewrite
    // the note being read and snap the stepper back to the newest attempt
    // mid-sentence. Asking belongs on the quiz itself.
    new QuizView(parent.createDiv(), quiz, {
      markdown: this.deps.markdown,
      registry: this.deps.registry,
      showSummary: false,
      chats: attempt.chats ?? {},
    }).render();
  }
}
