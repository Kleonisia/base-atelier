"use strict";

const { Keymap, Modal, TFile } = require("obsidian");
const { AtelierError, reportError } = require("./notices");

const maxNoteSize = 1000000;
const imageExtensions = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "apng"]);

function isCurrentFile(app, file) {
  return app.vault.getAbstractFileByPath(file.path) === file;
}

function localImageURL(app, file) {
  if (!isCurrentFile(app, file)) return;
  const resource = app.vault.getResourcePath(file);
  let url;
  try {
    url = new URL(resource);
  } catch {
    return;
  }
  const path = url.pathname;
  if (/^\/(?:[\\/]|%5c|%2f){2}/i.test(path)) return;
  if (url.protocol === "app:" || url.protocol === "capacitor:"
      || url.protocol === "content:" || (url.protocol === "file:" && !url.hostname)) return resource;
  // Capacitor's Android WebView serves vault files through its own local URL handler.
  if ((url.protocol === "http:" || url.protocol === "https:") && url.hostname === "localhost"
      && url.origin === globalThis.location?.origin && /^\/_capacitor_(?:file|content)_\//.test(path)) return resource;
}

class NoteEditor extends Modal {
  constructor(app, file, original) {
    super(app);
    this.file = file;
    this.original = original;
  }

  onOpen() {
    this.setTitle(this.file.basename);
    this.modalEl?.classList.add("atelier-note-editor");
    const win = this.contentEl.ownerDocument.defaultView;
    const viewport = win?.visualViewport;
    if (viewport && this.modalEl) {
      const update = () => {
        this.modalEl.style.setProperty("--atelier-editor-viewport", viewport.height + "px");
        const shift = viewport.offsetTop - (win.innerHeight - viewport.height) / 2;
        this.modalEl.style.setProperty("--atelier-editor-shift", shift + "px");
      };
      viewport.addEventListener("resize", update);
      viewport.addEventListener("scroll", update);
      this.releaseViewport = () => {
        viewport.removeEventListener("resize", update);
        viewport.removeEventListener("scroll", update);
      };
      update();
    }
    const area = this.contentEl.createEl("textarea", { cls: "atelier-editor",
      attr: { "aria-label": "Текст заметки", spellcheck: "false" } });
    area.value = this.original;
    const actions = this.contentEl.createDiv({ cls: "atelier-editor-actions" });
    const cancel = actions.createEl("button", { text: "Закрыть", attr: { type: "button" } });
    const save = actions.createEl("button", { cls: "mod-cta", text: "Сохранить", attr: { type: "button" } });
    cancel.addEventListener("click", () => this.close());
    save.addEventListener("click", async () => {
      if (area.value === this.original) { this.close(); return; }
      save.disabled = true;
      try {
        if (!isCurrentFile(this.app, this.file)) throw new AtelierError("Заметка недоступна.");
        const eol = this.original.includes("\r\n") ? "\r\n" : "\n";
        const draft = area.value.replace(/\r?\n/g, eol);
        await this.app.vault.process(this.file, current => {
          if (current !== this.original) throw new AtelierError("Файл изменился после открытия. Скопируй черновик и открой заметку заново.");
          return draft;
        });
        this.close();
      } catch (error) {
        reportError(error, "Не удалось сохранить заметку.");
        save.disabled = false;
      }
    });
    area.focus();
  }

  onClose() {
    this.releaseViewport?.();
    this.contentEl.empty();
  }
}

function editNote(app, file) {
  if (!isCurrentFile(app, file) || file.extension.toLowerCase() !== "md") return;
  if (file.stat.size > maxNoteSize) {
    reportError(new AtelierError("Редактор Atelier поддерживает заметки до 1 МБ."));
    return;
  }
  void app.vault.read(file).then(content => new NoteEditor(app, file, content).open()).catch(error => reportError(error, "Не удалось прочитать заметку."));
}

function resolveWikiLink(app, source, link) {
  const hash = link.indexOf("#");
  const path = (hash < 0 ? link : link.slice(0, hash)).trim();
  if (/^(?:[a-z][a-z\d+.-]*:|[\\/]{2})/i.test(path)) return null;
  const file = path ? app.metadataCache.getFirstLinkpathDest(path, source.path) : source;
  return file instanceof TFile && isCurrentFile(app, file)
    ? { file, fragment: hash < 0 ? "" : link.slice(hash) }
    : null;
}

function openWikiLink(app, source, link, event) {
  const target = resolveWikiLink(app, source, link);
  if (!target) {
    reportError(new AtelierError("Ссылка не найдена в хранилище."));
    return;
  }
  openNote(app, target.file, event, target.fragment);
}

function openNote(app, file, event, subpath) {
  if (!isCurrentFile(app, file)) {
    reportError(new AtelierError("Файл недоступен."));
    return;
  }
  const leaf = app.workspace.getLeaf(Keymap.isModEvent(event));
  const state = subpath ? { eState: { subpath } } : undefined;
  void leaf.openFile(file, state).catch(error => reportError(error, "Не удалось открыть файл."));
}

module.exports = { imageExtensions, isCurrentFile, localImageURL, openNote, openWikiLink, editNote };
