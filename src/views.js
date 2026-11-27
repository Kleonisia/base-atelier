"use strict";

const { BasesView, NumberValue, setIcon } = require("obsidian");
const { cardDefaults, boundedNumber, PREVIEW_MAX, WIDTH_MIN, WIDTH_MAX, densities } = require("./preferences");
const { noteTitle, propertyText, openButton, renderCard, updateProperties } = require("./cards");
const { AtelierError, reportError } = require("./notices");

const { ids } = require("./view-registry");
const cycle = 86400000;
let dateLabel;
let monthLabel;
let radarValueLabel;
const cardLayouts = new Set(["notes", "facets", "gallery", "carousel", "coverflow", "kanban"]);
function screenMessage(parent, text) {
  parent.createDiv({ cls: "atelier-empty", text });
}

function numeric(value, fallback, min, max) {
  if (value == null || value === "") return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function dateOf(entry, propertyId) {
  const raw = propertyText(entry, propertyId);
  const iso = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/u.exec(raw)?.[1];
  if (iso && Number.isFinite(Date.parse(iso))) return Date.parse(iso);
  if (propertyId === "file.ctime" || propertyId === "file.mtime") {
    const local = new Date(entry.file.stat[propertyId.slice(5)]);
    if (Number.isFinite(local.getTime())) return Date.UTC(local.getFullYear(), local.getMonth(), local.getDate());
  }
  return null;
}

function groupsFrom(values, key) {
  const groups = new Map();
  for (const value of values) {
    const name = key(value);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(value);
  }
  return groups;
}

function button(parent, text, callback, cls) {
  const el = parent.createEl("button", { cls, text, attr: { type: "button" } });
  el.addEventListener("click", callback);
  return el;
}

function arrow(parent, name, icon, callback) {
  const el = button(parent, "", callback, "atelier-icon");
  el.setAttribute("aria-label", name);
  el.title = name;
  setIcon(el, icon);
  return el;
}

class AtelierView extends BasesView {
  constructor(controller, parent, layout, plugin) {
    super(controller);
    this.type = ids[layout];
    this.layout = layout;
    this.plugin = plugin;
    if (cardLayouts.has(layout)) plugin.cardViews.add(this);
    this.root = parent.createDiv({ cls: "atelier-root" });
    this.limit = 48;
    this.carouselPath = "";
    this.previewQueue = [];
    this.previewWork = 0;
    this.expanded = new Set();
  }

  onunload() {
    this.plugin.cardViews.delete(this);
    this.releasePreviews();
    this.root.remove();
  }

  releasePreviews() {
    this.observer?.disconnect();
    this.observer = undefined;
    this.previewQueue.length = 0;
    this.previewCallbacks = new WeakMap();
  }

  queuePreview(card, load) {
    const Observer = this.root.ownerDocument.defaultView?.IntersectionObserver;
    if (!Observer) {
      this.previewQueue.push(load);
      this.pumpPreviews();
      return;
    }
    if (!this.observer) {
      const observer = new Observer(items => {
        if (this.observer !== observer) return;
        for (const item of items) {
          if (!item.isIntersecting) continue;
          const task = this.previewCallbacks.get(item.target);
          this.previewCallbacks.delete(item.target);
          this.observer?.unobserve(item.target);
          if (task) this.previewQueue.push(task);
        }
        this.pumpPreviews();
      }, { rootMargin: "250px" });
      this.observer = observer;
    }
    this.previewCallbacks.set(card, load);
    this.observer.observe(card);
  }

  pumpPreviews() {
    while (this.previewWork < 4 && this.previewQueue.length) {
      this.previewWork++;
      const task = this.previewQueue.shift();
      void task().catch(() => console.warn("[Base Atelier] Не удалось подготовить превью.")).finally(() => {
        this.previewWork--;
        this.pumpPreviews();
      });
    }
  }

  onDataUpdated() {
    this.releasePreviews();
    this.root.empty();
    if (!this.data?.data.length) { screenMessage(this.root, "В этом представлении нет заметок."); return; }
    if (cardLayouts.has(this.layout)) {
      const defaults = cardDefaults(this.plugin.preferences, this.layout);
      const size = boundedNumber(this.config.get("atelierWidth"), defaults.width, WIDTH_MIN, WIDTH_MAX);
      const density = this.config.get("atelierDensity");
      this.root.dataset.density = typeof density === "string" && Object.hasOwn(densities, density) ? density : defaults.density;
      this.root.style.setProperty("--atelier-card-width", size + "px");
      if (this.layout === "kanban") this.renderBoard();
      else if (this.layout === "coverflow") this.renderCoverflow();
      else this.renderCards();
    } else if (this.layout === "folders") this.renderFolders();
    else if (this.layout === "radar") this.renderRadar();
    else this.renderDates(this.layout === "heatmap");
  }

  cardSettings() {
    const defaults = cardDefaults(this.plugin.preferences, this.layout);
    const imageProperty = this.config.getAsPropertyId("atelierImage");
    const subtitleProperty = this.config.getAsPropertyId("atelierSubtitle");
    const colorProperty = this.config.getAsPropertyId("atelierColor");
    return {
      imageProperty, subtitleProperty, colorProperty,
      covers: this.config.get("atelierCovers") ?? defaults.covers,
      checklist: this.config.get("atelierChecklist") ?? defaults.checklist,
      checklistLimit: defaults.checklistLimit,
      preview: boundedNumber(this.config.get("atelierPreview"), defaults.preview, 0, PREVIEW_MAX),
      tags: this.config.get("atelierTags") ?? defaults.tags,
      fit: this.config.get("atelierFit") ?? defaults.fit,
      hiddenProperties: new Set(["file.name", imageProperty, subtitleProperty, colorProperty,
        this.config.getAsPropertyId("atelierTitle") ?? "note.title"])
    };
  }

  cardsInOrder(entries) {
    if (this.layout !== "notes") return entries;
    const pinned = [];
    const normal = [];
    for (const entry of entries) {
      const fm = this.app.metadataCache.getFileCache(entry.file)?.frontmatter;
      (fm?.atelier_pinned === true ? pinned : normal).push(entry);
    }
    return pinned.concat(normal);
  }

  renderCards() {
    const settings = this.cardSettings();
    let remaining = this.limit;
    const scroller = this.layout === "carousel";
    const masonry = this.layout === "notes" || this.layout === "gallery";
    const previewBatch = masonry || this.layout === "facets" ? [] : undefined;
    const content = previewBatch ? this.root.createDiv({ cls: "atelier-masonry-content" }) : this.root;
    for (const group of this.data.groupedData) {
      if (!remaining) break;
      const name = group.hasKey() ? group.key?.toString() : "";
      if (name) content.createEl("h4", { cls: "atelier-group-title", text: name });
      const section = content.createDiv({ cls: scroller ? "atelier-carousel-row" : "atelier-grid-section" });
      const grid = section.createDiv({ cls: scroller ? "atelier-carousel" : masonry ? "atelier-masonry" : "atelier-grid" });
      const entries = this.cardsInOrder(group.entries).slice(0, remaining);
      for (const entry of entries) {
        const slot = grid.createDiv({ cls: "atelier-slot" });
        renderCard(slot, this, entry, settings, previewBatch);
      }
      remaining -= entries.length;
      if (scroller && entries.length > 1) {
        const controls = section.createDiv({ cls: "atelier-carousel-controls" });
        const scroll = direction => {
          const reduced = grid.ownerDocument.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
          grid.scrollBy({ left: direction * Math.max(180, grid.clientWidth * 0.8), behavior: reduced ? "instant" : "smooth" });
        };
        arrow(controls, "Предыдущие карточки", "chevron-left", () => scroll(-1));
        arrow(controls, "Следующие карточки", "chevron-right", () => scroll(1));
      }
    }
    this.showMore(this.data.data.length, content);
    if (previewBatch?.length) this.prepareCardBatch(content, previewBatch);
  }

  prepareCardBatch(content, batch) {
    content.hidden = true;
    const status = this.root.createDiv({
      cls: "atelier-empty",
      text: "Загружаю карточки…",
      attr: { role: "status" }
    });
    let pending = batch.length;
    for (const load of batch) {
      this.previewQueue.push(async () => {
        try {
          await load();
        } finally {
          if (--pending === 0 && content.isConnected) {
            content.hidden = false;
            status.remove();
          }
        }
      });
    }
    this.pumpPreviews();
  }

  renderCoverflow() {
    const entries = this.data.data;
    let index = Math.max(0, entries.findIndex(entry => entry.file.path === this.carouselPath));
    const controls = this.root.createDiv({ cls: "atelier-carousel-controls", attr: { "aria-label": "Навигация карусели" } });
    const stage = this.root.createDiv({ cls: "atelier-coverflow" });
    const previous = arrow(controls, "Предыдущая карточка", "chevron-left", () => move(index - 1));
    const position = controls.createSpan({ attr: { "aria-live": "polite" } });
    const next = arrow(controls, "Следующая карточка", "chevron-right", () => move(index + 1));
    const settings = this.cardSettings();

    const move = destination => {
      index = (destination + entries.length) % entries.length;
      this.carouselPath = entries[index].file.path;
      this.releasePreviews();
      stage.empty();
      for (const offset of [-1, 0, 1]) {
        const entry = entries[index + offset];
        if (!entry) continue;
        const item = stage.createDiv({ cls: "atelier-flow-card", attr: { "data-offset": String(offset) } });
        if (!offset) renderCard(item, this, entry, settings);
        else {
          const pick = button(item, noteTitle(this, entry), () => move(index + offset), "atelier-flow-side");
          pick.title = entry.file.path;
        }
      }
      position.textContent = (index + 1) + " / " + entries.length;
      previous.disabled = next.disabled = entries.length === 1;
    };
    move(index);
  }

  showMore(total, parent = this.root) {
    if (total <= this.limit) return;
    button(parent, "Показать ещё · " + (total - this.limit), () => {
      this.limit += 48;
      this.onDataUpdated();
    }, "atelier-more");
  }

  renderBoard() {
    const status = this.config.getAsPropertyId("atelierStatus");
    const configured = String(this.config.get("atelierColumns") ?? "").split(",").map(name => name.trim()).filter(Boolean);
    const columns = new Map(configured.map(name => [name, []]));
    if (status) {
      for (const [key, entries] of groupsFrom(this.data.data, entry => propertyText(entry, status))) columns.set(key, entries);
    } else {
      for (const group of this.data.groupedData) columns.set(group.hasKey() ? group.key.toString() : "", group.entries);
    }
    if (!status && columns.size === 1 && columns.has("")) {
      screenMessage(this.root, "Выбери «Свойство колонки» или сгруппируй результаты через панель Bases.");
    }
    const board = this.root.createDiv({ cls: "atelier-board" });
    const settings = this.cardSettings();
    const key = /^note\.([a-z][a-z\d_ -]*)$/i.exec(status ?? "")?.[1];
    const writable = key && !["constructor", "prototype", "tags", "aliases", "cssclass", "cssclasses", "atelier_color", "atelier_pinned"].includes(key.toLowerCase());
    const allColumns = [...columns.keys()];
    let hidden = 0;
    for (const [label, entries] of columns) {
      const column = board.createDiv({ cls: "atelier-board-column" });
      const heading = column.createEl("h4", { cls: "atelier-group-title", text: label || "Без статуса" });
      heading.createSpan({ cls: "atelier-count", text: String(entries.length) });
      hidden += Math.max(0, entries.length - this.limit);
      for (const entry of entries.slice(0, this.limit)) {
        const wrap = column.createDiv({ cls: "atelier-board-item" });
        renderCard(wrap, this, entry, settings);
        if (writable && allColumns.length > 1 && entry.file.extension === "md") {
          this.renderMove(wrap, entry, key, label, allColumns);
        }
      }
    }
    if (hidden) this.showMore(this.limit + hidden);
  }

  renderMove(wrap, entry, key, label, columns) {
    const select = wrap.createEl("select", { cls: "atelier-move", attr: { "aria-label": "Перенести " + noteTitle(this, entry) } });
    select.createEl("option", { text: "Перенести в…", attr: { value: "", disabled: true, selected: true } });
    columns.forEach((column, index) => {
      if (column !== label) select.createEl("option", { text: column || "Без статуса", attr: { value: String(index) } });
    });
    select.addEventListener("change", async () => {
      if (!select.value) return;
      const next = columns[Number(select.value)];
      select.disabled = true;
      try {
        await updateProperties(this.app, entry.file, fm => {
          const current = fm[key];
          if ((current ?? "") !== label || (current != null && typeof current !== "string")) {
            throw new AtelierError("Колонка изменилась или свойство не является текстовым.");
          }
          if (next) fm[key] = next;
          else delete fm[key];
        });
        select.value = "";
      } catch (error) {
        reportError(error);
        select.value = "";
      } finally {
        select.disabled = false;
      }
    });
  }

  renderFolders() {
    const folders = groupsFrom(this.data.data, entry => entry.file.parent?.path || "/");
    for (const [path, entries] of folders) {
      const group = this.root.createEl("details", { cls: "atelier-folder" });
      const label = group.createEl("summary", { text: path === "/" ? "Корень хранилища" : path });
      label.createSpan({ cls: "atelier-count", text: String(entries.length) });
      group.open = this.expanded.has(path);
      const list = group.createDiv({ cls: "atelier-link-list" });
      const mount = () => {
        if (!group.open) { this.expanded.delete(path); return; }
        this.expanded.add(path);
        if (list.childElementCount) return;
        for (const entry of entries) openButton(list, this, entry, undefined, "atelier-link");
      };
      group.addEventListener("toggle", mount);
      if (group.open) mount();
    }
  }

  renderDates(heatmap) {
    dateLabel ??= new Intl.DateTimeFormat("ru", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
    const date = this.config.getAsPropertyId("atelierDate") ?? "file.ctime";
    const entries = this.data.data.map(entry => ({ entry, date: dateOf(entry, date) }));
    const byDate = groupsFrom(entries, item => item.date);
    const undated = byDate.get(null) ?? [];
    byDate.delete(null);
    if (!byDate.size) {
      screenMessage(this.root, "У заметок нет дат в выбранном свойстве.");
      return;
    }
    if (heatmap) this.renderHeatmap(byDate);
    else {
      let remaining = this.limit;
      const dates = [...byDate.keys()].sort((a, b) => b - a);
      if (undated.length) dates.push(null);
      byDate.set(null, undated);
      for (const day of dates) {
        if (!remaining) break;
        const group = this.root.createDiv({ cls: "atelier-date-group" });
        group.createEl("h4", { cls: "atelier-group-title", text: day == null ? "Без даты" : dateLabel.format(day) });
        for (const { entry } of byDate.get(day).slice(0, remaining)) {
          openButton(group, this, entry, undefined, "atelier-link");
          remaining--;
        }
      }
      this.showMore(entries.length);
    }
  }

  renderHeatmap(byDate) {
    monthLabel ??= new Intl.DateTimeFormat("ru", { month: "short", timeZone: "UTC" });
    const weeks = Math.round(numeric(this.config.get("atelierWeeks"), 24, 8, 52));
    const now = new Date();
    let last = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    for (const date of byDate.keys()) last = Math.max(last, date);
    const weekday = (new Date(last).getUTCDay() + 6) % 7;
    const first = last - (weekday + (weeks - 1) * 7) * cycle;
    const scroller = this.root.createDiv({ cls: "atelier-heatmap-scroll" });
    const grid = scroller.createDiv({ cls: "atelier-heatmap" });
    grid.style.setProperty("--atelier-weeks", String(weeks));
    const detail = this.root.createDiv({ cls: "atelier-heatmap-detail", attr: { "aria-live": "polite" } });
    const showDate = day => {
      detail.empty();
      detail.createEl("h4", { cls: "atelier-group-title", text: dateLabel.format(day) });
      const entries = byDate.get(day) ?? [];
      for (const { entry } of entries) openButton(detail, this, entry, undefined, "atelier-link");
    };
    for (let week = 0; week < weeks; week++) {
      const start = first + week * 7 * cycle;
      const column = grid.createDiv({ cls: "atelier-heatmap-week" });
      const visibleMonth = week === 0 || new Date(start).getUTCDate() <= 7;
      column.createSpan({ cls: "atelier-heatmap-month", text: visibleMonth ? monthLabel.format(start) : "" });
      for (let day = 0; day < 7; day++) {
        const at = start + day * cycle;
        const count = byDate.get(at)?.length ?? 0;
        const square = button(column, "", () => showDate(at), "atelier-heatmap-day");
        square.dataset.level = String(Math.min(count, 4));
        square.title = dateLabel.format(at) + " · " + count;
        square.setAttribute("aria-label", square.title);
        square.disabled = !count;
      }
    }
  }

  renderRadar() {
    const axes = [];
    for (const id of this.data.properties) {
      const values = this.data.data.map(entry => entry.getValue(id))
        .filter(value => value instanceof NumberValue)
        .map(value => Number(value.toString())).filter(Number.isFinite);
      if (!values.length) continue;
      const mean = values.reduce((sum, item) => sum + item / values.length, 0);
      if (Number.isFinite(mean)) axes.push({ label: this.config.getDisplayName(id), value: mean });
      if (axes.length === 8) break;
    }
    if (axes.length < 3) {
      screenMessage(this.root, "Включи в «Свойствах» минимум три числовых поля для радара.");
      return;
    }
    const low = Math.min(0, ...axes.map(axis => axis.value));
    const high = Math.max(0, ...axes.map(axis => axis.value));
    const scale = Math.max(Math.abs(low), Math.abs(high), 1);
    const span = high / scale - low / scale || 1;
    const point = (index, factor) => {
      const angle = index * Math.PI * 2 / axes.length - Math.PI / 2;
      return [160 + 125 * factor * Math.cos(angle), 150 + 125 * factor * Math.sin(angle)];
    };
    const radar = this.root.createDiv({ cls: "atelier-radar" });
    const svg = this.root.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 320 300");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Средние значения по числовым свойствам");
    radar.append(svg);

    const polygon = (points, cls) => {
      const el = svg.ownerDocument.createElementNS(svg.namespaceURI, "polygon");
      el.setAttribute("points", points.map(xy => xy.join(",")).join(" "));
      el.setAttribute("class", cls);
      svg.append(el);
    };
    for (const level of [1, 0.75, 0.5, 0.25]) {
      polygon(axes.map((_, index) => point(index, level)), "atelier-radar-level");
    }
    polygon(axes.map(({ value }, index) => point(index, (value / scale - low / scale) / span)), "atelier-radar-values");

    for (const [index, axis] of axes.entries()) {
      const [x, y] = point(index, 1.1);
      const text = svg.ownerDocument.createElementNS(svg.namespaceURI, "text");
      text.setAttribute("x", String(x));
      text.setAttribute("y", String(y));
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("dominant-baseline", "middle");
      text.textContent = String(index + 1);
      svg.append(text);
    }
    const legend = radar.createEl("ol", { cls: "atelier-radar-legend" });
    radarValueLabel ??= new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
    for (const axis of axes) legend.createEl("li", { text: axis.label + " · " + radarValueLabel.format(axis.value) });
  }
}

module.exports = { AtelierView };
