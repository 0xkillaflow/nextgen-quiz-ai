import {
  Editor,
  MarkdownRenderChild,
  MarkdownView,
  Notice,
  Plugin,
  TFile,
  WorkspaceLeaf,
  debounce,
} from 'obsidian';

import { QuestionTypeRegistry } from './core/registry';
import { registerBuiltinQuestionTypes } from './questions';
import { decodeYaml } from './parser/yaml';
import { parseQuiz, type QuizDefaults } from './parser/parse-quiz';
import { fingerprintQuestions } from './history/fingerprint';
import { parseJournal, pruneChats } from './history/journal';
import { HistoryStore, type RecordedAttempt } from './history/history-file';
import { HISTORY_BLOCK } from './history/journal-document';
import { HistoryView } from './ui/history-view';
import { toQuizBlock } from './parser/serialize-quiz';
import { AttemptStore, type QuizRecord } from './state/attempt-store';
import type { QuizResult } from './core/scoring';
import type { AiVerdict, Question, Quiz } from './core/model';
import { QuizView } from './ui/quiz-view';
import { renderParseIssues } from './ui/error-view';
import { REVIEW_VIEW_TYPE, ReviewView } from './ui/review-view';
import { GenerateModal } from './ui/modals/generate-modal';
import { ReviewGeneratedModal } from './ui/modals/review-modal';
import { OpenAiProvider } from './ai/openai-provider';
import { StubProvider } from './ai/stub-provider';
import type { ChatMessage, LlmProvider } from './ai/llm-provider';
import { buildChatSystemPrompt } from './ai/question-chat';
import { generateQuiz } from './ai/generate-quiz';
import { reviewAnswers } from './ai/review-answers';
import type { GenerationOptions } from './ai/schema';
import { expandPicks, filePick, selectionPick, type SourcePick } from './ai/sources';
import { SourceSuggest } from './ui/source-suggest';
import { QuizSettingTab } from './settings/settings-tab';
import {
  DEFAULT_SETTINGS,
  DEFAULT_SHUFFLE,
  mergeData,
  type PluginData,
  type QuizSettings,
} from './settings/settings';
import { initLocale, t } from './i18n/strings';

/** How long to coalesce writes to `data.json` after an attempt. */
const SAVE_DEBOUNCE_MS = 800;

/**
 * Plugin entry point.
 *
 * Its job is composition and nothing else: build the registry, load persisted
 * data, wire the code block processor, the review panel and the commands, then
 * get out of the way. Every decision of substance lives in the module that
 * owns it.
 */
export default class QuizPlugin extends Plugin {
  override settings: QuizSettings = DEFAULT_SETTINGS;
  readonly registry: QuestionTypeRegistry = registerBuiltinQuestionTypes(new QuestionTypeRegistry());
  store!: AttemptStore;
  historyStore!: HistoryStore;

  private data: PluginData = { settings: DEFAULT_SETTINGS, records: {} };
  /**
   * The journal entry for each quiz's most recent attempt, keyed by quiz id,
   * as a promise because the write may still be in flight.
   *
   * The footer offers a "History →" link the moment an attempt finishes, which
   * can be a beat before the file exists; the link awaits this rather than
   * telling the user there is nothing to see. Discussions held after grading
   * await it for the same reason, and to learn which entry to patch.
   */
  private readonly pendingHistory = new Map<string, Promise<RecordedAttempt | null>>();
  /**
   * Chat writes, chained per quiz.
   *
   * A turn is filed as soon as it lands, so two messages in quick succession
   * would otherwise have their read-modify-write passes over the same journal
   * interleave, and the first message would be lost.
   */
  private readonly chatWrites = new Map<string, Promise<void>>();
  private readonly saveSoon = debounce(() => void this.saveData(this.data), SAVE_DEBOUNCE_MS, true);

  override async onload(): Promise<void> {
    initLocale();

    this.data = mergeData(await this.loadData());
    this.settings = this.data.settings;
    this.store = new AttemptStore(this.data.records, () => this.saveSoon());
    this.historyStore = new HistoryStore(this.app, () => this.settings.history);

    this.registerMarkdownCodeBlockProcessor('quiz', (source, el, ctx) => {
      this.renderQuizBlock(source, el, ctx.sourcePath, (child) => ctx.addChild(child));
    });

    this.registerMarkdownCodeBlockProcessor(HISTORY_BLOCK, (source, el, ctx) => {
      this.renderHistoryBlock(source, el, ctx.sourcePath, (child) => ctx.addChild(child));
    });

    this.registerView(REVIEW_VIEW_TYPE, (leaf) => this.createReviewView(leaf));
    this.addRibbonIcon('list-checks', t('openReviewPanel'), () => void this.openReviewPanel());

    this.addSettingTab(new QuizSettingTab(this.app, this));
    this.registerCommands();
  }

  override onunload(): void {
    // Obsidian does not await `onunload`, so flushing the debouncer is the only
    // way to be sure a just-finished attempt is not lost on a quick quit.
    this.saveSoon.run();
  }

  async saveSettings(): Promise<void> {
    this.data.settings = this.settings;
    await this.saveData(this.data);
  }

  /** Defaults handed to the parser for blocks that do not override them. */
  private quizDefaults(): QuizDefaults {
    return {
      checkMode: this.settings.checkMode,
      partialCredit: this.settings.partialCredit,
      // Not the generator's remembered choice: that one is written into the
      // block it generated. This is what a hand-written block gets when it
      // says nothing.
      shuffleQuestions: DEFAULT_SHUFFLE.questions,
      shuffleOptions: DEFAULT_SHUFFLE.options,
    };
  }

  // --- Rendering -----------------------------------------------------------

  /**
   * Replaces a ```quiz block with the interactive widget.
   *
   * A block that does not declare `id:` and `title:` renders as an error
   * instead: everything the plugin remembers about a quiz hangs off its id, so
   * there is nothing sensible to do with a block that has not named itself.
   */
  private renderQuizBlock(
    source: string,
    el: HTMLElement,
    sourcePath: string,
    addChild: (child: MarkdownRenderChild) => void,
  ): void {
    const decoded = decodeYaml(source);
    if ('error' in decoded) {
      renderParseIssues(el, [{ path: '', message: decoded.error }], true);
      return;
    }

    const { quiz, issues } = parseQuiz(decoded.data, this.registry, this.quizDefaults());

    if (issues.length > 0) renderParseIssues(el, issues, quiz === null);
    if (!quiz) return;

    const child = new MarkdownRenderChild(el);
    addChild(child);

    const view = new QuizView(el.createDiv(), quiz, {
      markdown: { app: this.app, component: child, sourcePath },
      registry: this.registry,
      onFinished: (result, given, chats, reviews) =>
        this.onAttemptFinished(quiz, source, sourcePath, result, given, chats, reviews),
      openHistory: this.settings.history.enabled ? () => void this.openHistory(quiz.id) : undefined,
      chat: (question, history) => this.askQuestionChat(quiz, question, history),
      review: (items) =>
        reviewAnswers(this.activeProvider(), items, { language: this.settings.ai.outputLanguage }),
      onChatChanged: (chats) => this.onChatChanged(quiz.id, chats),
    });
    view.render();
  }

  /** Renders a `quiz-history` block: the archived attempts of one quiz. */
  private renderHistoryBlock(
    source: string,
    el: HTMLElement,
    sourcePath: string,
    addChild: (child: MarkdownRenderChild) => void,
  ): void {
    const decoded = decodeYaml(source);
    if ('error' in decoded) {
      renderParseIssues(el, [{ path: '', message: decoded.error }], true);
      return;
    }

    const child = new MarkdownRenderChild(el);
    addChild(child);

    new HistoryView(el.createDiv(), parseJournal(decoded.data), {
      markdown: { app: this.app, component: child, sourcePath },
      registry: this.registry,
      defaults: this.quizDefaults(),
    }).render();
  }

  /** Answers one turn of a question's "discuss with AI" chat. */
  private askQuestionChat(quiz: Quiz, question: Question, history: readonly ChatMessage[]): Promise<string> {
    const provider = this.activeProvider();
    const system = buildChatSystemPrompt(quiz, question, this.settings.ai.outputLanguage);
    return provider.chat({ system, messages: history });
  }

  // --- Attempts ------------------------------------------------------------

  /**
   * Files a finished attempt: schedule first, journal second.
   *
   * The schedule is updated synchronously because the footer needs it to say
   * when the quiz comes back. The journal is a vault write, so it runs in the
   * background — a slow disk must not stall the answer reveal.
   */
  private onAttemptFinished(
    quiz: Quiz,
    source: string,
    sourcePath: string,
    result: QuizResult,
    given: Record<string, unknown>,
    chats: Readonly<Record<string, readonly ChatMessage[]>>,
    reviews: Readonly<Record<string, AiVerdict>>,
  ): QuizRecord | null {
    const record = this.settings.trackProgress
      ? this.store.recordAttempt(quiz, sourcePath, result)
      : null;
    this.refreshReviewView();

    if (this.settings.history.enabled) {
      this.pendingHistory.set(
        quiz.id,
        this.historyStore
          .record({
            quiz,
            source,
            version: fingerprintQuestions(quiz.questions),
            result,
            given,
            sourcePath,
            existingPath: record?.historyPath,
            chats: pruneChats(chats),
            reviews,
          })
          .then((written) => {
            if (record) {
              record.historyPath = written.path;
              this.saveSoon();
            }
            this.refreshReviewView();
            return written;
          })
          .catch((error: unknown) => {
            new Notice(`Quiz history: ${error instanceof Error ? error.message : String(error)}`);
            return null;
          }),
      );
    }

    return record;
  }

  /**
   * Files a discussion held *after* the attempt was graded.
   *
   * The journal entry already exists by then, so this patches it in place
   * rather than writing a second one. Nothing to do when journals are off or
   * the attempt was never written — the conversation simply stays on screen
   * for as long as the note is open.
   */
  private onChatChanged(quizId: string, chats: Readonly<Record<string, readonly ChatMessage[]>>): void {
    if (!this.settings.history.enabled) return;
    const pending = this.pendingHistory.get(quizId);
    if (!pending) return;

    const previous = this.chatWrites.get(quizId) ?? Promise.resolve();
    this.chatWrites.set(
      quizId,
      previous
        .then(async () => {
          const written = await pending;
          if (written) await this.historyStore.updateChats(written.path, written.attemptId, chats);
        })
        .catch((error: unknown) => {
          new Notice(`Quiz history: ${error instanceof Error ? error.message : String(error)}`);
        }),
    );
  }

  /** Opens a quiz's journal, waiting for an in-flight write if there is one. */
  private async openHistory(quizId: string): Promise<void> {
    const path = (await this.pendingHistory.get(quizId))?.path ?? this.store.get(quizId)?.historyPath;
    const file = path ? this.app.vault.getFileByPath(path) : null;
    if (!(file instanceof TFile)) {
      new Notice(t('noAttempts'));
      return;
    }
    await this.app.workspace.getLeaf(false).openFile(file);
  }

  // --- Review panel --------------------------------------------------------

  private createReviewView(leaf: WorkspaceLeaf): ReviewView {
    return new ReviewView(leaf, {
      store: this.store,
      openQuiz: (record) => void this.openRecord(record),
      openHistory: (record) => void this.openHistory(record.id),
    });
  }

  /** Reveals the panel, creating it in the right sidebar if needed. */
  private async openReviewPanel(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(REVIEW_VIEW_TYPE);
    const leaf = existing[0] ?? this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    if (existing.length === 0) await leaf.setViewState({ type: REVIEW_VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  /** Re-draws the panel after an attempt changes the schedule. */
  refreshReviewView(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(REVIEW_VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof ReviewView) view.render();
    }
  }

  private async openRecord(record: QuizRecord): Promise<void> {
    const file = this.app.vault.getFileByPath(record.filePath);
    if (!(file instanceof TFile)) {
      new Notice(`Note not found: ${record.filePath}`);
      return;
    }
    await this.app.workspace.getLeaf(false).openFile(file);
  }

  // --- Commands ------------------------------------------------------------

  private registerCommands(): void {
    this.addCommand({
      id: 'open-review-panel',
      name: t('openReviewPanel'),
      callback: () => void this.openReviewPanel(),
    });

    this.addCommand({
      id: 'generate-from-note',
      name: t('generateFromNote'),
      editorCallback: (editor, view) => {
        if (!(view instanceof MarkdownView) || !view.file) return;
        // The current note is a starting point, not the whole answer — more
        // notes and folders can be added in the dialog.
        this.startGeneration(editor, [filePick(view.file)]);
      },
    });

    this.addCommand({
      id: 'generate-from-selection',
      name: t('generateFromSelection'),
      editorCheckCallback: (checking, editor, view) => {
        const selection = editor.getSelection().trim();
        if (checking) return selection.length > 0;
        if (!(view instanceof MarkdownView) || !view.file) return false;
        this.startGeneration(editor, [selectionPick(view.file.basename, selection)]);
        return true;
      },
    });
  }

  /**
   * Builds the provider for whichever backend is selected in settings.
   *
   * Public: the settings tab also needs it, to fetch the model list for the
   * "Refresh" button.
   */
  activeProvider(): LlmProvider {
    switch (this.settings.ai.provider) {
      case 'openai':
        return new OpenAiProvider(this.settings.ai.openai);
      case 'anthropic':
        return new StubProvider('Anthropic');
      case 'gemini':
        return new StubProvider('Gemini');
    }
  }

  /** Opens the generation dialog and inserts whatever survives review. */
  private startGeneration(editor: Editor, initialSources: SourcePick[]): void {
    const provider = this.activeProvider();
    if (!provider.isConfigured()) {
      new Notice(provider.name === 'OpenAI' ? t('missingApiKey') : `${provider.name}: ${t('providerComingSoon')}`);
      return;
    }

    new GenerateModal(this.app, {
      availableTypes: this.registry.all(),
      settings: this.settings.ai,
      defaultCheckMode: this.settings.checkMode,
      initialSources,
      attachSourceSearch: (input, taken, onPick) => {
        new SourceSuggest(this.app, input, taken, onPick);
      },
      // Reading is deferred to here rather than done when the dialog opens: a
      // folder of two hundred notes should cost nothing until Generate is
      // actually pressed.
      run: async (sources, options, hooks) => {
        const expanded = await expandPicks(this.app, sources);
        if (expanded.every((source) => source.content.trim() === '')) throw new Error(t('noContent'));
        return generateQuiz(
          { provider, registry: this.registry, systemPrompt: this.settings.ai.systemPrompt },
          expanded,
          options,
          hooks,
        );
      },
      onDone: (result, options) => {
        // The dialog is where the count, the types and the shuffling are
        // decided, so it is also where they are remembered: reopening it
        // offers last time's answers rather than a factory default.
        this.settings.ai.defaultCount = options.count;
        this.settings.ai.enabledTypes = [...options.types];
        this.settings.ai.shuffleQuestions = options.shuffleQuestions;
        this.settings.ai.shuffleOptions = options.shuffleOptions;
        this.settings.ai.aiReview = options.aiReview;
        this.settings.ai.extraPrompt = options.extraPrompt;
        void this.saveSettings();

        if (result.items.length === 0) {
          new Notice(t('generateFailed'));
          return;
        }
        new ReviewGeneratedModal(this.app, result.items, result.discarded.length, (raws) =>
          this.insertQuizBlock(editor, raws, options),
        ).open();
      },
    }).open();
  }

  /**
   * Writes a quiz block after the cursor.
   *
   * The synthetic ids used to line generated questions up with their source
   * objects are stripped: they mean nothing in a note, and leaving them in
   * would make two generated blocks collide on question ids. `id`, `title`,
   * `checkMode` and both shuffle flags are always written explicitly — chosen
   * per generation in the dialog, they should travel with the quiz rather than
   * depend on whatever the plugin's fallback default happens to be later.
   */
  private insertQuizBlock(
    editor: Editor,
    raws: Record<string, unknown>[],
    options: GenerationOptions,
  ): void {
    if (raws.length === 0) {
      new Notice(t('insertedNothing'));
      return;
    }
    const questions = raws.map(({ id: _id, ...rest }) => rest);
    const block = `\n${toQuizBlock({
      id: newQuizId(options.title),
      title: options.title.trim(),
      checkMode: options.checkMode,
      shuffleQuestions: options.shuffleQuestions,
      shuffleOptions: options.shuffleOptions,
      // Written only when on: `aiReview: false` on every generated block would
      // be noise in the common case, and false is already the default.
      ...(options.aiReview ? { aiReview: true } : {}),
      questions,
    })}`;
    editor.replaceRange(block, editor.getCursor('to'));
  }
}

/**
 * A readable, unique id for a generated quiz.
 *
 * Derived from the title so that the id in the block says what the quiz is,
 * with a short time suffix because two notes on the same topic would otherwise
 * collide — and a collision means two quizzes sharing one review schedule.
 * Letters of any script are kept: an id is a YAML string, not a URL.
 */
function newQuizId(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${slug || 'quiz'}-${Date.now().toString(36).slice(-4)}`;
}
