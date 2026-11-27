"use strict";

const {
  MarkdownRenderChild, Modal, TFile, getAllTags, normalizePath, parseYaml, setIcon
} = require("obsidian");
const { AtelierError, reportError } = require("./notices");

const defaultFilterFields = {
  property: "filter_tags",
  modeProperty: "filter_tags_mode",
  titleProperty: "filter_tags_title"
};

let tagOrder;

function cleanTag(value) {
  return typeof value === "string" ? value.trim().replace(/^#/, "") : "";
}

function readTags(value) {
  const items = Array.isArray(value) ? value : [value];
  const tags = new Map();
  for (const item of items) {
    const tag = cleanTag(item);
    if (tag) tags.set(tag.toLowerCase(), tag);
  }
  return [...tags.values()];
}

const tailTag = /(^|\s)#([\p{L}\p{M}\p{N}_/-]*)$/u;

function parseQuery(raw, showTitle) {
  const tags = [];
  const title = raw.replace(/(?:^|\s)#([\p{L}\p{M}\p{N}_/-]+)(?=\s|$)/gu, (_, tag) => {
    tags.push(tag);
    return "";
  }).trim();
  if (!showTitle && !tags.length && /^[\p{L}\p{M}\p{N}_/-]+$/u.test(title)) tags.push(title);
  return { title: showTitle ? title : "", tags };
}

function readConfig(source) {
  const options = source.trim() ? parseYaml(source) ?? {} : {};
  if (typeof options !== "object" || Array.isArray(options)) {
    throw new AtelierError("Укажи настройки в формате YAML.");
  }
  const property = options.property ?? "filter_tags";
  const modeProperty = options.mode_property ?? property + "_mode";
  const titleProperty = options.title_property ?? property + "_title";
  const fields = [property, modeProperty, titleProperty];
  if (!fields.every(key =>
    typeof key === "string" && /^[a-z][a-z\d_]*$/i.test(key)
    && !["prototype", "constructor", "tags", "aliases", "cssclass", "cssclasses", "atelier_color", "atelier_pinned"].includes(key.toLowerCase())
  ) || new Set(fields.map(key => key.toLowerCase())).size !== fields.length) {
    throw new AtelierError("Задай разные имена свойств для тегов, названия и режима.");
  }
  if ((options.match != null && typeof options.match !== "boolean") ||
      (options.folder != null && typeof options.folder !== "string")) {
    throw new AtelierError("Укажи match: true или false, а в folder — путь к папке книг.");
  }
  return {
    property,
    modeProperty,
    titleProperty,
    match: options.match === true,
    folder: options.folder?.trim() ? normalizePath(options.folder.trim()).replace(/^\/+|\/+$/g, "") : ""
  };
}

function assertWritableFilterFields(frontmatter, config, fields) {
  const existingKeys = Object.keys(frontmatter);
  for (const field of fields) {
    const value = frontmatter[field];
    const compatible = field === config.property
      ? typeof value === "string" || (Array.isArray(value) && value.every(tag => typeof tag === "string"))
      : field === config.modeProperty
        ? value === "all" || value === "any" || value === ""
        : typeof value === "string";
    const caseConflict = existingKeys.some(key => key !== field && key.toLowerCase() === field.toLowerCase());
    if (caseConflict || (value != null && !compatible)) {
      throw new AtelierError("Фильтр не изменён. Проверь тип и написание свойства " + field + " или укажи отдельное имя для фильтра.");
    }
  }
}

class FilterFieldConflict extends Error {
  constructor(values, snapshot) {
    super("Подтверждение изменения свойств фильтра");
    this.values = values;
    this.snapshot = snapshot;
  }
}

class FilterFieldConfirmation extends Modal {
  constructor(app, fields, finish) {
    super(app);
    this.fields = fields;
    this.finish = finish;
  }

  onOpen() {
    this.setTitle("Изменить существующие свойства?");
    this.contentEl.createEl("p", { text: "Панель фильтра изменит или очистит эти свойства заметки:" });
    const list = this.contentEl.createEl("ul");
    for (const field of this.fields) list.createEl("li", { text: field });
    const actions = this.contentEl.createDiv({ cls: "atelier-editor-actions" });
    const cancel = actions.createEl("button", { text: "Отмена", attr: { type: "button" } });
    actions.createEl("button", { text: "Подтвердить", cls: "mod-warning", attr: { type: "button" } })
      .addEventListener("click", () => {
        this.confirmed = true;
        this.close();
      });
    cancel.addEventListener("click", () => this.close());
    cancel.focus();
  }

  onClose() {
    this.finish(this.confirmed === true);
    this.contentEl.empty();
  }
}

class SearchController {
  constructor(plugin) {
    this.app = plugin.app;
    this.preferences = plugin.preferences;
    this.writes = new WeakMap();
    this.filterValues = new WeakMap();
    this.pickers = new Set();
    this.tagIndexes = new Map();
    this.fileTags = new WeakMap();
    plugin.pickers = this.pickers;
    plugin.register(() => {
      for (const picker of this.pickers) picker.unload();
    });
    const invalidateFiles = () => {
      this.tagIndexes.clear();
      this.markdownFiles = undefined;
    };
    plugin.registerEvent(this.app.metadataCache.on("changed", (file, _data, cache) => this.refreshFileTags(file, cache)));
    plugin.registerEvent(this.app.metadataCache.on("deleted", file => {
      this.fileTags.delete(file);
      invalidateFiles();
    }));
    for (const event of ["create", "delete", "rename"]) plugin.registerEvent(this.app.vault.on(event, invalidateFiles));
  }

  mount(source, el, ctx) {
    try {
      const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
      if (!(file instanceof TFile) || file.extension !== "md") {
        throw new AtelierError("Панель должна находиться в Markdown-заметке.");
      }
      ctx.addChild(new TagPicker(el, this, file, readConfig(source)));
    } catch (error) {
      el.createDiv({ cls: "bases-tag-search-error", text: error instanceof AtelierError ? error.message : "Не удалось прочитать настройки панели поиска." });
    }
  }

  getFileTags(file, cache) {
    const tags = new Map();
    for (const rawTag of cache ? getAllTags(cache) ?? [] : []) {
      const parts = cleanTag(rawTag).split("/");
      let tag = "";
      for (const part of parts) {
        tag = tag ? tag + "/" + part : part;
        if (tag) tags.set(tag.toLowerCase(), tag);
      }
    }
    this.fileTags.set(file, tags);
    return tags;
  }

  refreshFileTags(file, cache) {
    if (file.extension !== "md") return;
    const previous = this.fileTags.get(file);
    if (!previous && ![...this.tagIndexes.keys()].some(folder =>
      !folder || file.path.startsWith(folder + "/")
    )) return;
    const next = this.getFileTags(file, cache);
    if (previous && previous.size === next.size && [...previous].every(([key, tag]) => next.get(key) === tag)) return;
    for (const folder of this.tagIndexes.keys()) {
      if (!folder || file.path.startsWith(folder + "/")) this.tagIndexes.delete(folder);
    }
  }

  getTagIndex(folder) {
    if (this.tagIndexes.has(folder)) return this.tagIndexes.get(folder);
    const counts = new Map();
    const prefix = folder ? folder + "/" : "";
    this.markdownFiles ??= this.app.vault.getMarkdownFiles();
    for (const file of this.markdownFiles) {
      if (prefix && !file.path.startsWith(prefix)) continue;
      const tags = this.fileTags.get(file) ?? this.getFileTags(file, this.app.metadataCache.getFileCache(file));
      for (const [key, tag] of tags) {
        const entry = counts.get(key) ?? { key, tag, count: 0 };
        entry.count++;
        counts.set(key, entry);
      }
    }
    tagOrder ??= new Intl.Collator(["ru", "en"], { sensitivity: "base", numeric: true });
    const tags = [...counts.values()].sort((a, b) =>
      b.count - a.count || tagOrder.compare(a.tag, b.tag)
    );
    this.tagIndexes.set(folder, tags);
    return tags;
  }

  updateNote(file, config, fields, change, approved) {
    const previous = this.writes.get(file) ?? Promise.resolve();
    const operation = previous.catch(() => {}).then(async () => {
      if (this.app.vault.getAbstractFileByPath(file.path) !== file) {
        throw new AtelierError("Заметка недоступна.");
      }
      const tracked = this.filterValues.get(file) ?? new Map();
      const changed = new Map();
      let result;
      await this.app.fileManager.processFrontMatter(file, frontmatter => {
        assertWritableFilterFields(frontmatter, config, fields);
        const draft = Object.assign(Object.create(null), frontmatter);
        change(draft);
        const conflicts = new Map();
        const snapshot = new Map();
        for (const field of fields) {
          const current = JSON.stringify(frontmatter[field]);
          snapshot.set(field, Object.hasOwn(frontmatter, field) ? current : undefined);
          const next = JSON.stringify(draft[field]);
          if (next === current && Object.hasOwn(draft, field) === Object.hasOwn(frontmatter, field)) continue;
          const isDefault = Object.keys(defaultFilterFields).some(role =>
            config[role] === field && defaultFilterFields[role] === field
          );
          if (!isDefault && Object.hasOwn(frontmatter, field)
              && (!tracked.has(field) || tracked.get(field) !== current)) {
            conflicts.set(field, current);
          }
          changed.set(field, next);
        }
        if (approved && [...snapshot].some(([field, value]) => approved.get(field) !== value)) {
          throw new AtelierError("Свойства изменились после подтверждения. Повтори действие.");
        }
        if (conflicts.size && !approved) throw new FilterFieldConflict(conflicts, snapshot);
        for (const field of changed.keys()) {
          if (Object.hasOwn(draft, field)) frontmatter[field] = draft[field];
          else delete frontmatter[field];
        }
        result = frontmatter;
      });
      for (const [field, value] of changed) {
        if (value === undefined) tracked.delete(field);
        else tracked.set(field, value);
      }
      this.filterValues.set(file, tracked);
      return result;
    });
    this.writes.set(file, operation);
    return operation;
  }

}

let nextPickerId = 0;

class TagPicker extends MarkdownRenderChild {
  constructor(el, plugin, file, config) {
    super(el);
    this.plugin = plugin;
    this.file = file;
    this.config = config;
    this.tags = [];
    this.mode = "all";
    this.savedTitle = "";
    this.titleEnabled = plugin.preferences.showTitle;
    this.open = false;
    this.activeIndex = -1;
    this.alive = false;
  }

  onload() {
    this.alive = true;
    this.plugin.pickers.add(this);
    const { app } = this.plugin;
    const { property, modeProperty, titleProperty, match } = this.config;
    const panel = this.containerEl.createDiv({ cls: "bases-tag-search" });
    const row = panel.createEl("form", { cls: "bases-tag-search-row" });
    const search = row.createDiv({ cls: "bases-tag-search-field" });
    const icon = search.createSpan({ cls: "bases-tag-search-icon", attr: { "aria-hidden": "true" } });
    setIcon(icon, "search");
    const optionsId = "bases-tag-search-options-" + ++nextPickerId;
    this.input = search.createEl("input", {
      type: "text",
      attr: {
        role: "combobox", "aria-controls": optionsId, enterkeyhint: "search",
        "aria-expanded": "false", "aria-autocomplete": "list", autocomplete: "off", spellcheck: "false"
      }
    });
    if (match) {
      this.matchButton = row.createEl("button", { type: "button", cls: "bases-tag-search-match", attr: { type: "button" } });
      this.registerDomEvent(this.matchButton, "click", () => this.commit([modeProperty], frontmatter => {
        frontmatter[modeProperty] = frontmatter[modeProperty] === "any" ? "all" : "any";
      }));
    }
    row.createEl("button", { cls: "bases-tag-search-apply", text: "Применить", attr: { type: "submit" } });
    this.registerDomEvent(row, "submit", event => {
      event.preventDefault();
      if (!this.composing) this.applyQuery(this.input.value);
    });
    this.resetButton = row.createEl("button", { type: "button", cls: "bases-tag-search-reset", text: "Сбросить", attr: { type: "button" } });
    this.chips = panel.createDiv({ cls: "bases-tag-search-chips", attr: { "aria-label": "Выбранные теги" } });
    this.options = panel.createDiv({ cls: "bases-tag-search-options", attr: { id: optionsId, role: "listbox", "aria-label": "Теги" } });
    this.options.hidden = true;
    this.updateHint();

    this.registerDomEvent(this.input, "focus", () => this.showOptions());
    this.registerDomEvent(this.input, "click", () => {
      if (!this.open) this.showOptions();
    });
    this.registerDomEvent(this.input, "input", event => {
      if (!event.isComposing) this.showOptions();
    });
    this.registerDomEvent(this.input, "compositionstart", () => { this.composing = true; });
    this.registerDomEvent(this.input, "compositionend", () => {
      this.composing = false;
      this.showOptions();
    });
    this.registerDomEvent(this.input, "keydown", event => this.onInputKey(event));
    this.registerDomEvent(this.input, "blur", () => this.closeOptions());
    this.registerDomEvent(this.resetButton, "click", () => {
      this.input.focus();
      this.closeOptions();
      void this.commit([property, titleProperty], frontmatter => {
        frontmatter[property] = [];
        delete frontmatter[titleProperty];
      }, "");
    });
    this.registerEvent(app.metadataCache.on("changed", (updated, _data, cache) => {
      if (updated === this.file) this.sync(cache.frontmatter);
    }));
    this.sync(app.metadataCache.getFileCache(this.file)?.frontmatter);
  }

  onunload() {
    this.alive = false;
    this.fieldConfirmation?.close();
    this.plugin.pickers.delete(this);
    this.containerEl.empty();
  }

  updateHint() {
    const hint = this.titleEnabled ? "Название книги или #тег…" : "Найти тег…";
    this.input.placeholder = hint;
    this.input.setAttribute("aria-label", hint);
  }

  refreshPreferences() {
    if (this.plugin.preferences.showTitle !== this.titleEnabled) {
      this.titleEnabled = this.plugin.preferences.showTitle;
      this.input.value = this.titleEnabled ? this.savedTitle : "";
      this.closeOptions();
    } else if (this.open) {
      this.showOptions();
    }
    this.updateHint();
    this.renderChips();
  }

  sync(frontmatter) {
    this.tags = readTags(frontmatter?.[this.config.property]);
    this.mode = frontmatter?.[this.config.modeProperty] === "any" ? "any" : "all";
    const title = String(frontmatter?.[this.config.titleProperty] ?? "");
    if (this.titleEnabled && this.input.value === this.savedTitle) this.input.value = title;
    this.savedTitle = title;
    this.renderChips();
    if (this.matchButton) {
      this.matchButton.textContent = this.mode === "any" ? "Любой тег" : "Все теги";
      this.matchButton.setAttribute("aria-label", "Режим: " + this.matchButton.textContent + ". Нажми, чтобы переключить");
    }
    if (this.open) this.showOptions();
  }

  renderChips() {
    this.chips.empty();
    this.resetButton.disabled = !this.tags.length && !this.savedTitle;
    for (const tag of this.tags) {
      this.addChip("#" + tag, () => this.commit([this.config.property], frontmatter => {
        const key = this.config.property;
        frontmatter[key] = readTags(frontmatter[key]).filter(item => item.toLowerCase() !== tag.toLowerCase());
      }));
    }
    if (!this.titleEnabled && this.savedTitle) {
      this.addChip("Название: " + this.savedTitle, () => this.commit([this.config.titleProperty], frontmatter => {
        delete frontmatter[this.config.titleProperty];
      }));
    }
    this.chips.hidden = !this.chips.childElementCount;
  }

  addChip(label, remove) {
    const chip = this.chips.createEl("button", {
      cls: "bases-tag-search-chip", attr: { type: "button", "aria-label": "Убрать " + label }
    });
    chip.createSpan({ text: label });
    setIcon(chip.createSpan({ attr: { "aria-hidden": "true" } }), "x");
    chip.addEventListener("click", () => {
      this.input.focus();
      this.closeOptions();
      void remove();
    });
  }

  async commit(fields, change, titleAfterSave) {
    const inputBeforeSave = this.input.value;
    const save = approved => this.plugin.updateNote(this.file, this.config, fields, change, approved);
    try {
      let updated;
      try {
        updated = await save();
      } catch (error) {
        if (!(error instanceof FilterFieldConflict)) throw error;
        if (!this.alive || this.fieldConfirmation) return;
        const confirmed = await new Promise(resolve => {
          this.fieldConfirmation = new FilterFieldConfirmation(this.plugin.app, error.values.keys(), resolve);
          this.fieldConfirmation.open();
        });
        this.fieldConfirmation = undefined;
        if (!confirmed || !this.alive) return;
        updated = await save(error.snapshot);
      }
      if (!this.alive) return;
      const inputUnchanged = this.input.value === inputBeforeSave;
      this.sync(updated);
      if (inputUnchanged && titleAfterSave !== undefined) this.input.value = titleAfterSave;
    } catch (error) {
      reportError(error, "Не удалось сохранить фильтр тегов.");
    }
  }

  applyQuery(raw) {
    const { title, tags } = parseQuery(raw, this.titleEnabled);
    this.closeOptions();
    const { property, titleProperty } = this.config;
    const fields = [];
    if (tags.length) fields.push(property);
    if (this.titleEnabled && title !== this.savedTitle) fields.push(titleProperty);
    if (!fields.length) return;
    void this.commit(fields, frontmatter => {
      if (tags.length) frontmatter[property] = readTags([...readTags(frontmatter[property]), ...tags]);
      if (fields.includes(titleProperty)) {
        if (title) frontmatter[titleProperty] = title;
        else delete frontmatter[titleProperty];
      }
    }, title);
  }

  showOptions() {
    const value = this.input.value.trim();
    const token = value.match(tailTag);
    if ((!value && !this.plugin.preferences.showPopular) || (value && this.titleEnabled && !token)) {
      this.results = [];
      this.closeOptions();
      return;
    }
    const query = (token ? token[2] : value).toLowerCase();
    const selected = new Set(this.tags.map(tag => tag.toLowerCase()));
    const starts = [];
    const contains = [];
    for (const entry of this.plugin.getTagIndex(this.config.folder)) {
      if (selected.has(entry.key)) continue;
      if (entry.key.startsWith(query)) starts.push(entry);
      else if (contains.length < 9 && entry.key.includes(query)) contains.push(entry);
      if (starts.length >= 9) break;
    }

    this.open = true;
    this.activeIndex = -1;
    this.input.setAttribute("aria-expanded", "true");
    this.input.removeAttribute("aria-activedescendant");
    this.options.empty();
    this.options.hidden = false;
    this.results = starts.concat(contains).slice(0, 9);
    this.optionEls = this.results.map(({ tag, count }, index) => {
      const option = this.options.createDiv({
        cls: "bases-tag-search-option",
        attr: { role: "option", id: this.options.id + "-" + index, "aria-selected": "false" }
      });
      option.createSpan({ text: "#" + tag });
      option.createSpan({ cls: "bases-tag-search-count", text: String(count), attr: { title: "Заметок с тегом" } });
      option.addEventListener("mousedown", event => event.preventDefault());
      option.addEventListener("click", () => this.choose(tag));
      return option;
    });
    if (!this.results.length) {
      this.options.createDiv({ cls: "bases-tag-search-empty", text: "Подходящих тегов нет", attr: { role: "status" } });
    }
  }

  closeOptions() {
    this.open = false;
    this.options.hidden = true;
    this.input.setAttribute("aria-expanded", "false");
    this.input.removeAttribute("aria-activedescendant");
  }

  choose(tag) {
    const value = this.input.value.trim();
    let query = "#" + tag;
    if (tailTag.test(value)) query = value.replace(tailTag, (_, space) => space + "#" + tag);
    else if (this.titleEnabled && value) query = value + " #" + tag;
    this.input.focus();
    this.applyQuery(query);
  }

  onInputKey(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && this.open) {
      event.preventDefault();
      event.stopPropagation();
      this.closeOptions();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!this.open) this.showOptions();
      const count = this.results.length;
      if (!count) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      if (this.activeIndex < 0) this.activeIndex = step === 1 ? 0 : count - 1;
      else this.activeIndex = (this.activeIndex + step + count) % count;
      this.optionEls.forEach((el, index) =>
        el.setAttribute("aria-selected", String(index === this.activeIndex))
      );
      const active = this.optionEls[this.activeIndex];
      this.input.setAttribute("aria-activedescendant", active.id);
      active.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const match = this.open ? this.results[this.activeIndex] : undefined;
      if (match) this.choose(match.tag);
      else this.applyQuery(this.input.value);
    }
  }
}

module.exports = { SearchController };
