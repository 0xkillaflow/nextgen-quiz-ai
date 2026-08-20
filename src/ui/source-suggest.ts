import { AbstractInputSuggest, TFile, TFolder, type App } from 'obsidian';
import { filePick, folderPick, markdownFilesIn, type SourcePick } from '../ai/sources';
import { t } from '../i18n/strings';

/** Notes and folders are offered in one list, so `TFile | TFolder` is the item. */
type Candidate = TFile | TFolder;

/**
 * Vault search attached to an ordinary text input.
 *
 * Deliberately not a `FuzzySuggestModal`: the input lives *inside* the
 * Generate dialog, and a second modal stacked on the first is both a worse
 * interaction — the list you are adding to disappears while you choose — and
 * an easy way to lose the pick if the host closes the dialog underneath.
 *
 * Notes and folders share one list rather than sitting behind a type switch:
 * you are looking for "the thing about closures", and whether that turns out
 * to be a note or the folder holding four of them is not a decision you should
 * have to make before typing.
 */
export class SourceSuggest extends AbstractInputSuggest<Candidate> {
  constructor(
    app: App,
    input: HTMLInputElement,
    /** Read on every keystroke: what is already listed changes as you add. */
    private readonly taken: () => ReadonlySet<string>,
    private readonly onPick: (pick: SourcePick) => void,
  ) {
    super(app, input);
    this.limit = 50;
  }

  protected override getSuggestions(query: string): Candidate[] {
    const taken = this.taken();
    const needle = query.trim().toLowerCase();

    // Folders first: they are the coarse choice, and a vault holds far more
    // notes than folders, so a folder would otherwise be buried under the very
    // notes it contains. Empty folders are left out — picking one would add a
    // row that contributes no text.
    const folders = this.app.vault.getAllFolders().filter((folder) => markdownFilesIn(folder).length > 0);
    const files = this.app.vault.getMarkdownFiles();

    return [...folders, ...files].filter(
      (item) => !taken.has(item.path) && (needle === '' || item.path.toLowerCase().includes(needle)),
    );
  }

  override renderSuggestion(item: Candidate, el: HTMLElement): void {
    el.addClass('ngq-source-suggestion');
    const folder = item instanceof TFolder;
    el.createSpan({ cls: 'ngq-source-suggestion-path', text: folder ? `${item.path}/` : item.path });
    el.createSpan({
      cls: 'ngq-source-suggestion-detail',
      text: folder ? `${t('notesCount')}: ${markdownFilesIn(item).length}` : '',
    });
  }

  /**
   * Adds the pick and clears the box, instead of the default "put the chosen
   * text in the input": the input is a way in, not a field with a value, and
   * leaving the last path sitting in it would suggest otherwise.
   */
  override selectSuggestion(item: Candidate): void {
    this.onPick(item instanceof TFolder ? folderPick(item) : filePick(item));
    this.setValue('');
    this.close();
  }
}
