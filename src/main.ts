import { EditorView, type ViewUpdate } from "@codemirror/view";
import { editorInfoField, getFrontMatterInfo, MarkdownView, Notice, Plugin, PluginSettingTab, TFile, type Editor, type SettingDefinitionItem } from "obsidian";
import { findTitleRemoval, type RemovalRange } from "./heading-removal.ts";

type Trigger = "new" | "open" | "edit";
type RemovalResult = "editor" | "disk" | "no-match" | "no-title" | "deferred";
interface ManualRemoval {
  file: TFile;
  source: string;
  range: RemovalRange;
}

const triggerPriority: Record<Trigger, number> = { new: 0, open: 1, edit: 2 };
const settleTime = 750;
const newNoteWindow = 30_000;

function contentStart(source: string): number {
  const bom = source.startsWith("\uFEFF") ? 1 : 0;
  return getFrontMatterInfo(source.slice(bom)).contentStart + bom;
}

function inlineTitle(view: MarkdownView): string {
  const root = view.getMode() === "preview"
    ? view.previewMode.containerEl
    : view.contentEl.querySelector(".markdown-source-view");
  const title = root?.querySelector<HTMLElement>(".inline-title");
  if (!title?.getClientRects().length ||
      title.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) === false) return "";
  return title.textContent ?? "";
}

export default class RemovePageTitle extends Plugin {
  private readonly pending = new Map<TFile, { timer: number; trigger: Trigger }>();
  private newNotes = new WeakMap<TFile, number>();
  private readonly removedFromEditor = new WeakMap<TFile, string>();
  private readonly restored = new WeakSet<TFile>();
  private readonly manuallyRestored = new WeakMap<TFile, string>();
  private waitingForCaret = new WeakSet<TFile>();
  private readonly applying = new WeakSet<TFile>();
  private lastManualRemoval: ManualRemoval | undefined;
  private manualBusy = false;
  private activeFile: TFile | null = null;
  private unloaded = false;
  private autoGeneration = 0;
  private saveSettings = Promise.resolve();
  automaticRemoval = true;

  async onload(): Promise<void> {
    const stored: unknown = await this.loadData();
    if (typeof stored === "object" && stored !== null && "automaticRemoval" in stored &&
        typeof stored.automaticRemoval === "boolean") {
      this.automaticRemoval = stored.automaticRemoval;
    }

    const remove = () => void this.runManualAction(() => this.runCommand());
    const undo = () => void this.runManualAction(() => this.undoLastManualRemoval());
    this.addRibbonIcon("heading-1", "Remove Page Title: Remove matching H1", remove);
    this.addRibbonIcon("undo-2", "Remove Page Title: Undo last manual removal", undo);
    this.addSettingTab(new RemovePageTitleSettings(this));

    this.addCommand({
      id: "remove-matching-h1",
      name: "Remove matching H1",
      callback: remove,
    });
    this.addCommand({
      id: "undo-last-manual-removal",
      name: "Undo last manual removal",
      callback: undo,
    });

    this.registerEditorExtension(EditorView.updateListener.of((update) => this.onEditorUpdate(update)));
    this.app.workspace.onLayoutReady(() => {
      if (this.unloaded) return;
      this.activeFile = this.app.workspace.getActiveFile();
      this.registerEvent(this.app.workspace.on("file-open", (file) => {
        if (file === this.activeFile) return;
        this.activeFile = file;
        if (file?.extension !== "md") return;
        this.restored.delete(file);
        this.schedule(file, "open");
      }));
      this.registerEvent(this.app.vault.on("create", (file) => {
        if (!this.automaticRemoval || !(file instanceof TFile) || file.extension !== "md") return;
        this.newNotes.set(file, Date.now() + newNoteWindow);
        this.schedule(file, "new");
      }));
      this.registerEvent(this.app.vault.on("modify", (file) => {
        if (!(file instanceof TFile)) return;
        const expires = this.newNotes.get(file);
        if (expires && Date.now() < expires) this.schedule(file, "new");
      }));
    });

    this.register(() => {
      this.unloaded = true;
      this.clearPending();
    });
  }

  async setAutomaticRemoval(enabled: boolean): Promise<void> {
    this.automaticRemoval = enabled;
    if (!enabled) {
      this.autoGeneration++;
      this.clearPending();
      this.newNotes = new WeakMap();
      this.waitingForCaret = new WeakSet();
    }

    this.saveSettings = this.saveSettings
      .then(() => this.saveData({ automaticRemoval: enabled }))
      .catch((error: unknown) => {
        console.error("Remove Page Title", error);
        new Notice("Remove Page Title could not save the automatic removal setting.");
      });
    await this.saveSettings;
  }

  private clearPending(): void {
    for (const { timer } of this.pending.values()) window.clearTimeout(timer);
    this.pending.clear();
  }

  private onEditorUpdate(update: ViewUpdate): void {
    if (!update.docChanged && !update.selectionSet) return;
    const view = update.state.field(editorInfoField, false);
    const file = view?.file;
    if (!file || this.app.workspace.getActiveViewOfType(MarkdownView) !== view || this.applying.has(file)) {
      return;
    }

    if (update.transactions.some((transaction) => transaction.isUserEvent("undo"))) {
      const removedPrefix = this.removedFromEditor.get(file);
      if (removedPrefix && update.state.sliceDoc(0, removedPrefix.length) === removedPrefix) {
        this.restored.add(file);
        this.newNotes.delete(file);
      }
      return;
    }

    const edited = update.docChanged && update.transactions.some((transaction) => transaction.isUserEvent("input") ||
      transaction.isUserEvent("delete") || transaction.isUserEvent("move") ||
      transaction.isUserEvent("redo"));
    if (edited || this.waitingForCaret.has(file)) this.schedule(file, "edit");
  }

  private schedule(file: TFile, trigger: Trigger): void {
    if (this.unloaded || !this.automaticRemoval || this.restored.has(file)) return;
    const previous = this.pending.get(file);
    if (previous) {
      window.clearTimeout(previous.timer);
      if (triggerPriority[previous.trigger] > triggerPriority[trigger]) trigger = previous.trigger;
    }
    const timer = window.setTimeout(() => {
      this.pending.delete(file);
      void this.remove(file, trigger).catch((error: unknown) => this.reportError(error));
    }, settleTime);
    this.pending.set(file, { timer, trigger });
  }

  private cancelPending(file: TFile): void {
    const pending = this.pending.get(file);
    if (!pending) return;
    window.clearTimeout(pending.timer);
    this.pending.delete(file);
  }

  private async runManualAction(action: () => Promise<void>): Promise<void> {
    if (this.manualBusy) {
      new Notice("A Remove Page Title command is already running.");
      return;
    }
    this.manualBusy = true;
    try {
      await action();
    } catch (error: unknown) {
      this.reportError(error);
    } finally {
      this.manualBusy = false;
    }
  }

  private async runCommand(): Promise<void> {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const file = view?.file;
    if (!file) {
      new Notice("Open a Markdown note to remove its matching H1.");
      return;
    }
    this.cancelPending(file);

    const result = await this.remove(file, "manual");
    if (result === "editor" || result === "disk") {
      this.restored.delete(file);
      this.manuallyRestored.delete(file);
    }
    const notices: Record<RemovalResult, string> = {
      editor: "Matching H1 removed. Use Undo last manual removal to restore it.",
      disk: "Matching H1 removed. Use Undo last manual removal to restore it.",
      "no-match": "The note has no matching H1 at the top.",
      "no-title": "Show the inline title before removing a matching H1.",
      deferred: "The note changed during the check. Run the command again.",
    };
    new Notice(notices[result]);
  }

  private async undoLastManualRemoval(): Promise<void> {
    const removal = this.lastManualRemoval;
    if (!removal) {
      new Notice("There is no manual removal to undo in this session.");
      return;
    }
    const { file, source, range } = removal;
    if (this.app.vault.getAbstractFileByPath(file.path) !== file) {
      new Notice("The note from the last manual removal is unavailable.");
      return;
    }

    this.cancelPending(file);
    const removed = source.slice(range.from, range.to);
    const expected = source.slice(0, range.from) + source.slice(range.to);
    const editor = this.openEditor(file);
    let restored = false;
    let alreadyRestored = false;

    if (editor) {
      const current = editor.getValue();
      alreadyRestored = current === source;
      if (current === expected) {
        this.replaceRange(file, editor, removed, range.from, range.from);
        restored = true;
      }
    } else {
      const current = await this.app.vault.read(file);
      alreadyRestored = current === source;
      if (current === expected) {
        await this.app.vault.process(file, (latest) => {
          if (this.unloaded || latest !== expected || this.openEditor(file)) return latest;
          restored = true;
          return source;
        });
      }
    }

    if (restored || alreadyRestored) {
      this.newNotes.delete(file);
      this.manuallyRestored.set(file, removed);
      this.lastManualRemoval = undefined;
      new Notice(restored ? "Matching H1 and spacing restored." : "The heading is already restored.");
    } else {
      new Notice("The note has changed since removal. Undo was skipped.");
    }
  }

  private findRemoval(file: TFile, source: string, title: string, manual: boolean): RemovalRange | null {
    const start = contentStart(source);
    const restored = this.manuallyRestored.get(file);
    if (!manual && restored) {
      if (source.startsWith(restored, start)) return null;
      this.manuallyRestored.delete(file);
    }
    return findTitleRemoval(source, start, title);
  }

  private async remove(file: TFile, trigger: Trigger | "manual"): Promise<RemovalResult> {
    const manual = trigger === "manual";
    const generation = this.autoGeneration;
    const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
    const view = activeView?.file === file ? activeView : null;
    if (this.unloaded || (!manual && (!this.automaticRemoval || this.restored.has(file)))) return "deferred";
    if (!view && trigger !== "new") return "deferred";

    const showInlineTitle = this.app.workspace.containerEl.ownerDocument.body.classList.contains("show-inline-title");
    const title = view ? inlineTitle(view) : (showInlineTitle ? file.basename : "");
    // A view can briefly retain the previous note's title while Obsidian opens a file.
    if (!title || title !== file.basename) return "no-title";

    if (view?.getMode() === "source") {
      return this.removeInEditor(file, view.editor, title, trigger);
    }
    if (this.openEditor(file)) return "deferred";

    const path = file.path;
    const source = await this.app.vault.read(file);
    const range = this.findRemoval(file, source, title, manual);
    if (!range) return "no-match";

    let removed = false;
    await this.app.vault.process(file, (current) => {
      const canWrite = !this.unloaded && current === source && file.path === path && !this.openEditor(file)
        && (manual || (this.automaticRemoval && generation === this.autoGeneration && !this.restored.has(file)));
      if (!canWrite) return current;
      if (view && (view.file !== file || inlineTitle(view) !== title)) return current;

      this.newNotes.delete(file);
      removed = true;
      return current.slice(0, range.from) + current.slice(range.to);
    });
    if (removed && manual) this.lastManualRemoval = { file, source, range };
    return removed ? "disk" : "deferred";
  }

  private removeInEditor(file: TFile, editor: Editor, title: string, trigger: Trigger | "manual"): RemovalResult {
    const source = editor.getValue();
    const range = this.findRemoval(file, source, title, trigger === "manual");
    this.waitingForCaret.delete(file);
    if (!range) return "no-match";

    if (trigger === "edit" && editor.listSelections().some(({ anchor, head }) => {
      const from = editor.posToOffset(anchor);
      const to = editor.posToOffset(head);
      return Math.min(from, to) <= range.headingTo && Math.max(from, to) >= range.headingFrom;
    })) {
      this.waitingForCaret.add(file);
      return "deferred";
    }

    this.newNotes.delete(file);
    this.replaceRange(file, editor, "", range.from, range.to);
    this.removedFromEditor.set(file, source.slice(0, range.to));
    if (trigger === "manual") this.lastManualRemoval = { file, source, range };
    return "editor";
  }

  private replaceRange(file: TFile, editor: Editor, text: string, from: number, to: number): void {
    this.applying.add(file);
    try {
      editor.replaceRange(text, editor.offsetToPos(from), editor.offsetToPos(to));
    } finally {
      this.applying.delete(file);
    }
  }

  private openEditor(file: TFile): Editor | undefined {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active?.file === file && active.getMode() === "source") return active.editor;
    const leaf = this.app.workspace.getLeavesOfType("markdown").find(({ view }) =>
      view instanceof MarkdownView && view.file === file && view.getMode() === "source");
    return leaf?.view instanceof MarkdownView ? leaf.view.editor : undefined;
  }

  private reportError(error: unknown): void {
    console.error("Remove Page Title", error);
    new Notice("Remove Page Title could not check the note.");
  }
}

class RemovePageTitleSettings extends PluginSettingTab {
  constructor(private readonly plugin: RemovePageTitle) {
    super(plugin.app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [{
      name: "Automatic removal",
      desc: "Remove matching headings when notes are opened, edited, or saved as new notes. The manual commands and ribbon buttons are always available.",
      render: (setting) => {
        setting.addToggle((toggle) => toggle
          .setValue(this.plugin.automaticRemoval)
          .onChange(async (enabled) => this.plugin.setAutomaticRemoval(enabled)));
      },
    }];
  }
}
