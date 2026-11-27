"use strict";

const { Menu, Modal, Notice, NullValue, TFile, getAllTags, getFrontMatterInfo, setIcon } = require("obsidian");

const { renderPreview } = require("./preview-links");
const { normalizeCardColor, applyCardColor, CardColorPicker } = require("./card-colors");

const { imageExtensions, isCurrentFile, localImageURL, openNote, openWikiLink, editNote } = require("./local-note");
const { AtelierError, reportError } = require("./notices");
const taskLine = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$/;

function propertyText(entry, property) {
  if (!property) return "";
  const value = entry.getValue(property);
  return value instanceof NullValue ? "" : value?.toString() ?? "";
}

function noteTitle(view, entry) {
  const property = view.config.getAsPropertyId("atelierTitle") ?? "note.title";
  return propertyText(entry, property).trim() || entry.file.basename || entry.file.name;
}

function localImage(app, entry, property) {
  const file = entry.file;
  const cache = app.metadataCache.getFileCache(file);
  const value = propertyText(entry, property).trim();
  const paths = value ? [value] : (cache?.embeds ?? []).map(embed => embed.link);
  for (let path of paths) {
    if (path.startsWith("![[") || path.startsWith("[[")) path = path.replace(/^!?\[\[|\]\]$/g, "").split("|")[0];
    if (!path || /^(?:[\w+.-]+:|[\\/]{2})/u.test(path)) continue;
    const target = app.metadataCache.getFirstLinkpathDest(path, file.path);
    if (target instanceof TFile && imageExtensions.has(target.extension.toLowerCase())) return target;
  }
  if (imageExtensions.has(file.extension.toLowerCase())) return file;
  return null;
}

function openButton(parent, view, entry, label = noteTitle(view, entry), cls = "atelier-card-title") {
  const button = parent.createEl("button", { cls, text: label, attr: { type: "button", title: entry.file.path } });
  button.addEventListener("click", event => openNote(view.app, entry.file, event));
  return button;
}

function enableCardOpen(card, view, file) {
  card.classList.add("atelier-card-openable");
  card.addEventListener("click", event => {
    if (event.defaultPrevented || event.target.closest?.("button, a, input, select, textarea, label, .atelier-preview-wiki-link, .atelier-preview-web-address")) return;
    const selection = card.ownerDocument.getSelection?.();
    if (selection && !selection.isCollapsed && card.contains(selection.anchorNode)) return;
    openNote(view.app, file, event);
  });
}

function updateProperties(app, file, edit) {
  if (!isCurrentFile(app, file)) return Promise.reject(new AtelierError("Заметка недоступна."));
  return app.fileManager.processFrontMatter(file, edit);
}

function markdownPreviewLine(line) {
  return line
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*(?:[-+*>]|\d+[.)])\s+/, "")
    .replace(/^\[([ xX])\]\s+/, (_, state) => state === " " ? "☐ " : "☑ ")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .trim();
}

const pendingReads = new WeakMap();

function readPreview(vault, file) {
  const { mtime, size } = file.stat;
  const previous = pendingReads.get(file);
  if (previous && previous.mtime === mtime && previous.size === size) return previous.promise;
  const promise = vault.cachedRead(file).finally(() => {
    if (pendingReads.get(file)?.promise === promise) pendingReads.delete(file);
  });
  pendingReads.set(file, { mtime, size, promise });
  return promise;
}

function summaryFromContent(content, count, hiddenTasks) {
  const offset = getFrontMatterInfo(content).contentStart;
  const breaks = /\r\n|[\r\n]/g;
  let lineNumber = 0;
  if (hiddenTasks.size) {
    while (breaks.exec(content) && breaks.lastIndex <= offset) lineNumber++;
  }
  let start = offset;
  breaks.lastIndex = offset;
  const preview = [];
  let fence = "";
  let size = count * 512;
  while (start <= content.length && preview.length < count && size > 0) {
    const eol = breaks.exec(content);
    const end = eol?.index ?? content.length;
    const line = content.slice(start, end);
    start = eol ? breaks.lastIndex : content.length + 1;
    const index = lineNumber++;
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker && (!fence || (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()))) {
      fence = fence ? "" : marker[1];
      continue;
    }
    if (hiddenTasks.has(index)) continue;
    if (!fence && /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) continue;

    const text = fence ? line.trimEnd() : markdownPreviewLine(line);
    if (!text.trim()) continue;
    preview.push({ text: text.length > size ? text.slice(0, size) + "…" : text, literal: !!fence });
    size -= text.length + 1;
  }
  return preview;
}

function taskAt(parts, lineIndex) {
  const match = taskLine.exec(parts[lineIndex * 2] ?? "");
  return match ? { parts, match, index: lineIndex * 2 } : null;
}

function writeTask(app, file, lineIndex, snapshot, checked) {
  if (!isCurrentFile(app, file)) return Promise.reject(new AtelierError("Заметка недоступна."));
  return app.vault.process(file, content => {
    const task = taskAt(content.split(/(\r\n|\n|\r)/), lineIndex);
    if (!task || content !== snapshot) {
      throw new AtelierError("Задача изменилась. Дождись обновления карточки и повтори.");
    }
    const [, prefix, , gap, text] = task.match;
    task.parts[task.index] = prefix + (checked ? "x" : " ") + gap + text;
    return task.parts.join("");
  });
}

const colorOverride = "atelier_color";
function colorPropertyKey(frontmatter) {
  return Object.hasOwn(frontmatter, colorOverride)
    ? colorOverride
    : Object.keys(frontmatter).find(key => key.toLowerCase() === colorOverride) ?? colorOverride;
}

function openCardColorPicker(app, entry, card, properties, configuredProperty) {
  const { file } = entry;
  const inherited = configuredProperty?.toLowerCase() !== "note.atelier_color"
    ? normalizeCardColor(propertyText(entry, configuredProperty))
    : undefined;
  const initial = normalizeCardColor(properties[colorPropertyKey(properties)]) ?? inherited;
  const resetLabel = inherited ? "Взять цвет из свойства вида" : "Очистить atelier_color";

  new CardColorPicker(app, initial, colorOverride, resetLabel, async color => {
    await updateProperties(app, file, fm => {
      const key = colorPropertyKey(fm);
      const current = fm[key];
      if (current != null && current !== "" && !normalizeCardColor(current)) {
        throw new AtelierError("Свойство atelier_color содержит неподдерживаемое значение. Исправь его в заметке.");
      }
      if (color === undefined) delete fm[key];
      else fm[key] = color;
    });
    applyCardColor(card, color ?? inherited);
  }).open();
}

class TrashNoteConfirmation extends Modal {
  constructor(app, file) {
    super(app);
    this.file = file;
    this.path = file.path;
  }

  onOpen() {
    this.setTitle("Переместить заметку в корзину?");
    this.contentEl.createEl("p", { text: "Файл будет перемещён в папку .trash этого хранилища." });
    this.contentEl.createEl("p").createEl("code", { cls: "atelier-trash-path", text: this.path });
    const actions = this.contentEl.createDiv({ cls: "atelier-editor-actions" });
    const cancel = actions.createEl("button", { text: "Отмена", attr: { type: "button" } });
    const confirm = actions.createEl("button", { cls: "mod-warning", text: "В корзину", attr: { type: "button" } });
    cancel.addEventListener("click", () => this.close());
    confirm.addEventListener("click", async () => {
      if (confirm.disabled) return;
      confirm.disabled = true;
      cancel.disabled = true;
      try {
        if (this.file.path !== this.path || !isCurrentFile(this.app, this.file)) {
          throw new AtelierError("Заметка перемещена или недоступна.");
        }
        await this.app.vault.trash(this.file, false);
        this.close();
        new Notice("Заметка перемещена в .trash.");
      } catch (error) {
        reportError(error);
        confirm.disabled = false;
        cancel.disabled = false;
      }
    });
    cancel.focus();
  }

  onClose() {
    this.contentEl.empty();
  }
}

function cardMenu(event, view, entry, card, settings) {
  const { app } = view;
  const { file } = entry;
  const properties = app.metadataCache.getFileCache(file)?.frontmatter;
  const pinned = properties?.atelier_pinned === true;
  const menu = new Menu();
  menu.addItem(item => item.setTitle(pinned ? "Открепить заметку" : "Закрепить заметку")
    .setIcon("pin").onClick(() => {
      void updateProperties(app, file, fm => {
        if (fm.atelier_pinned != null && typeof fm.atelier_pinned !== "boolean") {
          throw new AtelierError("Свойство atelier_pinned должно быть логическим. Исправь его в заметке.");
        }
        if (fm.atelier_pinned === true) delete fm.atelier_pinned;
        else fm.atelier_pinned = true;
      }).catch(reportError);
    }));
  menu.addItem(item => item.setTitle("Редактировать Markdown").setIcon("pencil").onClick(() => {
    editNote(app, file);
  }));
  menu.addSeparator();
  menu.addItem(item => item.setTitle("Цвет карточки…").setIcon("palette").onClick(() => {
    openCardColorPicker(app, entry, card, properties ?? {}, settings.colorProperty);
  }));
  if (view.layout === "notes") {
    menu.addSeparator();
    menu.addItem(item => item.setTitle("Переместить в корзину…").setIcon("trash-2").setWarning(true)
      .onClick(() => new TrashNoteConfirmation(app, file).open()));
  }
  menu.showAtMouseEvent(event);
}

function renderLocalPreview(view, file, card, target, settings, previewBatch) {
  if (file.extension !== "md" || (!settings.preview && !settings.checklist)) return;
  if (file.stat.size > 1000000) {
    target.createDiv({ cls: "atelier-empty", text: "Превью пропущено: заметка больше 1 МБ." });
    return;
  }
  const openWiki = (link, event) => openWikiLink(view.app, file, link, event);
  const load = async () => {
    try {
      if (!target.isConnected) return;
      const content = await readPreview(view.app.vault, file);
      if (!target.isConnected) return;
      const tasks = [];
      if (settings.checklist) {
        const cache = view.app.metadataCache.getFileCache(file);
        const taskItems = (cache?.listItems ?? []).filter(item => item.task != null);
        if (taskItems.length) {
          const lines = content.split(/(\r\n|\n|\r)/);
          for (const item of taskItems) {
            if (tasks.length >= settings.checklistLimit) break;
            const index = item.position.start.line;
            const match = taskAt(lines, index)?.match;
            if (match) tasks.push({ index, match });
          }
        }
      }
      if (settings.preview) {
        const hiddenTasks = new Set(tasks.map(task => task.index));
        const summary = summaryFromContent(content, settings.preview, hiddenTasks);
        if (summary.length) {
          const excerpt = target.createDiv({ cls: "atelier-excerpt" });
          renderPreview(excerpt, summary, openWiki);
          excerpt.style.setProperty("--atelier-preview-lines", String(settings.preview));
        }
      }
      if (!tasks.length) return;
      const list = target.createDiv({ cls: "atelier-tasks" });
      let snapshot = content;
      let updating = false;
      for (const { index, match } of tasks) {
        const row = list.createEl("label", { cls: "atelier-task" });
        const checkbox = row.createEl("input", { type: "checkbox" });
        checkbox.checked = match[2].toLowerCase() === "x";
        renderPreview(row.createSpan(), [{ text: match[4] }], openWiki);
        checkbox.addEventListener("change", async () => {
          const next = checkbox.checked;
          if (updating) { checkbox.checked = !next; return; }
          updating = true;
          checkbox.disabled = true;
          try {
            snapshot = await writeTask(view.app, file, index, snapshot, next);
          } catch (error) {
            checkbox.checked = !next;
            reportError(error);
          } finally {
            updating = false;
            checkbox.disabled = false;
          }
        });
      }
    } catch (error) {
      if (target.isConnected) target.createDiv({ cls: "atelier-empty", text: "Превью недоступно." });
    }
  };
  if (previewBatch) previewBatch.push(load);
  else view.queuePreview(card, load);
}

function renderCard(parent, view, entry, settings, previewBatch) {
  const { file } = entry;
  const properties = view.app.metadataCache.getFileCache(file)?.frontmatter;
  const card = parent.createEl("article", { cls: "atelier-card" });
  enableCardOpen(card, view, file);
  const color = normalizeCardColor(properties?.[colorPropertyKey(properties ?? {})])
    ?? normalizeCardColor(propertyText(entry, settings.colorProperty));
  applyCardColor(card, color);
  const image = settings.covers ? localImage(view.app, entry, settings.imageProperty) : null;
  const coverSrc = image && localImageURL(view.app, image);
  if (coverSrc) {
    const cover = card.createEl("img", { cls: "atelier-cover",
      attr: { src: coverSrc, alt: "", loading: "lazy", decoding: "async" } });
    if (settings.fit === "contain") cover.classList.add("atelier-cover-contain");
    cover.addEventListener("error", () => {
      if (previewBatch) cover.style.opacity = "0";
      else cover.remove();
    }, { once: true });
  }

  const body = card.createDiv({ cls: "atelier-card-body" });
  const head = body.createDiv({ cls: "atelier-card-head" });
  openButton(head, view, entry);
  if (properties?.atelier_pinned === true) {
    setIcon(head.createSpan({ cls: "atelier-pin", attr: { "aria-label": "Закреплено", title: "Закреплено" } }), "pin");
  }
  if (file.extension === "md") {
    const menu = head.createEl("button", { cls: "atelier-icon", attr: { type: "button", "aria-label": "Действия с заметкой" } });
    setIcon(menu, "ellipsis");
    menu.addEventListener("click", event => cardMenu(event, view, entry, card, settings));
  }
  const subtitle = propertyText(entry, settings.subtitleProperty);
  if (subtitle) body.createDiv({ cls: "atelier-subtitle", text: subtitle });
  if (settings.preview || settings.checklist) {
    renderLocalPreview(view, file, card, body.createDiv({ cls: "atelier-preview" }), settings, previewBatch);
  }

  for (const property of view.data.properties) {
    if (settings.hiddenProperties.has(property)) continue;
    const text = propertyText(entry, property);
    if (!text) continue;
    const detail = body.createDiv({ cls: "atelier-detail" });
    detail.createSpan({ cls: "atelier-detail-key", text: view.config.getDisplayName(property) });
    detail.createSpan({ text });
  }

  if (settings.tags) {
    const cache = view.app.metadataCache.getFileCache(file);
    const tags = cache ? getAllTags(cache) ?? [] : [];
    if (tags.length) {
      const footer = body.createDiv({ cls: "atelier-tags" });
      const unique = [...new Set(tags)];
      for (const tag of unique.slice(0, 5)) footer.createSpan({ text: tag });
      if (unique.length > 5) footer.createSpan({ text: "+" + (unique.length - 5) });
    }
  }
  return card;
}

module.exports = { noteTitle, propertyText, openButton, renderCard, updateProperties };
