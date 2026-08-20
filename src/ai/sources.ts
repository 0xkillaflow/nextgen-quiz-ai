import { TFile, TFolder, type App, type TAbstractFile } from 'obsidian';
import { t } from '../i18n/strings';
import type { GenerationSource } from './generate-quiz';

/**
 * One thing the user put in the source list.
 *
 * A pick is a *reference*, not the text: a folder holding a hundred notes is
 * one line in the dialog, and nothing is read until Generate is pressed. The
 * exception is a selection, which has no path to come back to later and so
 * carries its own text.
 */
export interface SourcePick {
  readonly kind: 'file' | 'folder' | 'selection';
  /** Vault path. Empty for a selection, which is not a file. */
  readonly path: string;
  /** What the dialog shows, decided when the pick is made. */
  readonly label: string;
  /** Secondary line, e.g. how many notes a folder holds. */
  readonly detail?: string;
  /** The selected text; only for `kind: 'selection'`. */
  readonly content?: string;
}

/** A note, as a source. */
export function filePick(file: TFile): SourcePick {
  return { kind: 'file', path: file.path, label: file.basename };
}

/**
 * A folder, as a source.
 *
 * The note count is shown because "Notes/CS" says nothing about whether this
 * is three notes or three hundred, and that is the difference between one
 * request and forty. Counted now rather than at generation time: it is a
 * label, and a stale count costs nothing — see {@link expandPicks}.
 *
 * `notes: 12` rather than `12 notes` so the count can be appended to a plain
 * noun in any language, without plural rules the dictionary cannot express.
 */
export function folderPick(folder: TFolder): SourcePick {
  return {
    kind: 'folder',
    path: folder.path,
    label: `${folder.path}/`,
    detail: `${t('notesCount')}: ${markdownFilesIn(folder).length}`,
  };
}

/**
 * The current editor selection, as a source.
 *
 * The text is captured here rather than referenced: a selection has no path
 * to read back from, and it stops being the selection the moment the user
 * clicks anywhere.
 */
export function selectionPick(noteName: string, content: string): SourcePick {
  return { kind: 'selection', path: '', label: noteName, detail: t('selectionSource'), content };
}

/** Every markdown note under a folder, including nested folders. */
export function markdownFilesIn(folder: TFolder): TFile[] {
  const files: TFile[] = [];
  const walk = (children: readonly TAbstractFile[]): void => {
    for (const child of children) {
      if (child instanceof TFolder) walk(child.children);
      else if (child instanceof TFile && child.extension === 'md') files.push(child);
    }
  };
  walk(folder.children);
  return files;
}

/**
 * Reads the picks into the text the generator actually sends.
 *
 * Deferred to this point on purpose: the dialog can be open for a while, and
 * what gets sent should be what the vault says now, not what it said when the
 * folder was added.
 *
 * Notes are de-duplicated by path, so adding a note that a picked folder
 * already contains costs nothing — the material is sent once, and picking
 * "this note plus its whole folder" stays a reasonable thing to do.
 */
export async function expandPicks(app: App, picks: readonly SourcePick[]): Promise<GenerationSource[]> {
  const sources: GenerationSource[] = [];
  const seen = new Set<string>();

  for (const pick of picks) {
    if (pick.kind === 'selection') {
      sources.push({ path: pick.label, content: pick.content ?? '' });
      continue;
    }
    for (const file of resolveFiles(app, pick)) {
      if (seen.has(file.path)) continue;
      seen.add(file.path);
      sources.push({ path: file.path, content: await app.vault.cachedRead(file) });
    }
  }

  return sources;
}

/** The notes one pick stands for. Silently empty if it has been deleted since. */
function resolveFiles(app: App, pick: SourcePick): TFile[] {
  if (pick.kind === 'folder') {
    const folder = app.vault.getFolderByPath(pick.path);
    return folder ? markdownFilesIn(folder) : [];
  }
  const file = app.vault.getFileByPath(pick.path);
  return file ? [file] : [];
}
