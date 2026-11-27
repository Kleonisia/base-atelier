const assert = require("node:assert/strict");
const fs = require("node:fs");
const { parseHTML } = require("linkedom");
const { window, document } = parseHTML("<html><body></body></html>");
const compactChart = process.env.ATELIER_TEST_MODE === "mobile-chart";
const chartWidth = compactChart ? 360 : 640;
const chartHeight = compactChart ? 290 : 320;
if (process.env.ATELIER_TEST_MODE === "lazy-preview") {
  window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; this.targets = new Set(); }
    observe(target) {
      assert(target.classList.contains("atelier-card"), "observe a visible card, not the hidden preview");
      this.targets.add(target);
    }
    unobserve(target) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
    intersect() { this.callback([...this.targets].map(target => ({ target, isIntersecting: true }))); }
  };
}
const builders = {
  createEl(tag, options = {}) { return create(tag, options, this); },
  createDiv(options) { return create("div", options, this); },
  createSpan(options) { return create("span", options, this); },
  empty() { this.replaceChildren(); },
  scrollIntoView() {},
  getBoundingClientRect() {
    const hasLegend = this.parentNode?.querySelector(".atelier-chart-legend");
    const height = compactChart && this.classList.contains("atelier-chart-svg") && hasLegend ? chartHeight - 36 : chartHeight;
    return { left: 0, top: 0, width: chartWidth, height, right: chartWidth, bottom: height };
  },
  addClass(...names) { this.classList.add(...names); },
  removeClass(...names) { this.classList.remove(...names); }
};
Object.assign(window.Element.prototype, builders);
const selectPrototype = Object.getPrototypeOf(document.createElement("select"));
const selectValue = Object.getOwnPropertyDescriptor(selectPrototype, "value");
Object.defineProperty(selectPrototype, "value", {
  ...selectValue,
  set(value) {
    for (const option of this.options) option.toggleAttribute("selected", option.value === value);
  }
});
Object.defineProperties(window.Element.prototype, { offsetWidth: { get: () => chartWidth }, offsetHeight: { get: () => chartHeight } });
function create(tag, options, parent, ns) {
  const o = typeof options === "string" ? { cls: options } : options ?? {};
  const el = ns ? document.createElementNS(ns, tag) : document.createElement(tag);
  if (o.cls) el.setAttribute("class", o.cls);
  if (o.text != null) el.textContent = o.text;
  for (const [k, v] of Object.entries(o.attr ?? {})) if (v != null && v !== false) el.setAttribute(k, String(v));
  if (o.type) el.setAttribute("type", o.type);
  if (o.value != null) el.value = o.value;
  (parent ?? o.parent)?.append(el);
  return el;
}
function createSvg(tag, options) { return create(tag, options, null, "http://www.w3.org/2000/svg"); }
const nullish = () => {};
Object.assign(global, {
  window, document, createSvg,
  createDiv: options => create("div", options),
  ResizeObserver: class { observe() {} disconnect() {} },
  CSS: { supports: () => true },
  getComputedStyle: () => ({ fontSize: "14px", getPropertyValue(key) { return compactChart && key === "--atelier-chart-compact" ? "1" : ""; } })
});
class Component {
  registerDomEvent(el, event, cb, opts) { el.addEventListener(event, cb, opts); }
  registerEvent(off) { this.register(off); }
  register(cleanup) { (this.cleanups ??= []).push(cleanup); }
  unload() {
    this.onunload?.();
    for (const cleanup of this.cleanups?.splice(0).reverse() ?? []) cleanup?.();
  }
}
class Plugin extends Component {
  async loadData() { return { showPopular: false }; }
  addSettingTab(tab) { this.settings = tab; }
  async saveData(settings) { savedPreferences.push(settings); }
  registerMarkdownCodeBlockProcessor(lang, fn) { this.processor = { lang, fn }; }
  registerBasesView(id, definition) {
    if (process.env.ATELIER_TEST_MODE === "failing-view" && id === "atelier-notes") throw new Error("Mock registration failure");
    if (process.env.ATELIER_TEST_MODE === "disabled-bases") return false;
    this.views.set(id, definition);
    return true;
  }
}
class MarkdownRenderChild extends Component { constructor(containerEl) { super(); this.containerEl = containerEl; } }
class BasesView extends Component { constructor(controller) { super(); Object.assign(this, controller); } }
class TFile {
  constructor(path) {
    this.path = path;
    this.name = path.split("/").at(-1);
    this.extension = this.name.split(".").at(-1);
    this.basename = this.name.slice(0, -this.extension.length - 1);
    this.parent = { path: path.split("/").slice(0, -1).join("/") || "/" };
    this.stat = { size: 128, ctime: Date.UTC(2026, 10, 25), mtime: Date.UTC(2026, 10, 25) };
  }
}
class NumberValue { constructor(value) { this.value = value; } toString() { return String(this.value); } }
class NullValue { toString() { return "null"; } }
class TestModal {
  constructor(app) { this.app = app; this.contentEl = document.createElement("div"); }
  setTitle(title) { this.title = title; }
  open() { TestModal.opened = (TestModal.opened ?? 0) + 1; TestModal.active = this; document.body.append(this.contentEl); this.onOpen(); }
  close() { this.onClose(); this.contentEl.remove(); }
}
class TestMenu {
  constructor() { this.items = []; }
  addItem(configure) {
    const item = {
      setTitle(title) { this.title = title; return this; },
      setIcon() { return this; },
      setWarning() { return this; },
      onClick(action) { this.action = action; return this; }
    };
    configure(item);
    this.items.push(item);
  }
  addSeparator() {}
  showAtMouseEvent() { TestMenu.open = this; }
}
function events() {
  const callbacks = new Map();
  return {
    on(name, callback) {
      const listeners = callbacks.get(name) ?? new Set();
      callbacks.set(name, listeners);
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    emit(name, ...args) {
      for (const callback of callbacks.get(name) ?? []) callback(...args);
    },
    count(name) { return callbacks.get(name)?.size ?? 0; }
  };
}
const metadataEvents = events();
const vaultEvents = events();
let markdownScans = 0;
const notices = [];
const openedFiles = [];
const trashed = [];
const savedPreferences = [];
const obsidian = {
  Component, Plugin, PluginSettingTab: class {}, Setting: class {},
  MarkdownRenderChild, BasesView, TFile, NumberValue, NullValue, Menu: TestMenu, Modal: TestModal,
  Notice: class { constructor(text) { notices.push(text); } }, setIcon: nullish, getLanguage: () => process.env.ATELIER_TEST_MODE === "bad-locale" ? undefined : "ru",
  Keymap: { isModEvent: event => event?.ctrlKey || event?.metaKey || event?.button === 1 ? "tab" : false }, normalizePath: x => x, parseYaml: JSON.parse,
  getFrontMatterInfo: content => ({ contentStart: content.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0].length ?? 0 }),
  getAllTags: cache => cache.tags
};
if (process.env.ATELIER_TEST_MODE === "no-bases-api") delete obsidian.BasesView;
const moduleInstance = {};
const src = fs.readFileSync("./dist/base-atelier/main.js", "utf8");
assert(!/\b(?:fetch|requestUrl|XMLHttpRequest|WebSocket|eval|child_process|innerHTML)\b/.test(src));
new Function("module", "exports", "require", src)(moduleInstance, {}, name => {
  assert.equal(name, "obsidian");
  return obsidian;
});
const BaseAtelier = moduleInstance.exports;
const plugin = new BaseAtelier();
plugin.views = new Map();
const hostNote = new TFile("Library.md");
const a = new TFile("Books/a.md");
const b = new TFile("Books/b.md");
const image = new TFile("Books/cover.png");
const frontmatter = new Map([[hostNote, { filter_tags: ["existing"], banner: "keep" }], [a,{ status: "Todo", atelier_pinned: true, atelier_color: "leaf" }],[b,{ status: "Done", atelier_color: "url(https://example.invalid/color)" }]]);
const metadata = new Map([[a, { tags: ["#prog", "#books/typescript"], listItems: [{ task: " ",position:{start:{line:1}} }] }],[b, { tags: ["#other"], headings: [{ heading: "Chapter", position: { start: { line: 0 } } }] }]]);
const lookup = new Map([[a.path,a],[b.path,b],[image.path,image],[hostNote.path,hostNote]]);
const bodies = new Map([[a, "Quick thought\r\n- [ ] A task\r\n"],[b, "A different note\n"]]);
plugin.app = {
  workspace: {
    getLeaf: pane => ({
      openFile: async (file, state) => { openedFiles.push({ pane, file, state }); }
    })
  },
  metadataCache: {
    on: metadataEvents.on,
    getFileCache: file => ({ ...metadata.get(file), frontmatter: frontmatter.get(file) }),
    getFirstLinkpathDest: link => lookup.get(link) ?? lookup.get(link + ".md")
  },
  vault: {
    on: vaultEvents.on, getMarkdownFiles: () => { markdownScans++; return [a,b,hostNote]; },
    async trash(file, system) { trashed.push({ file, system }); },
    getAbstractFileByPath: p => lookup.get(p), getFileByPath: p => lookup.get(p),
    cachedRead: async file => bodies.get(file), read: async file => bodies.get(file),
    getResourcePath: () => "app://local/cover.png",
    async process(file, fn) {
      const updated = fn(bodies.get(file));
      bodies.set(file, updated);
      return updated;
    }
  },
  fileManager: { async processFrontMatter(file, fn) { fn(frontmatter.get(file)); } }
};
const wait = () => new Promise(resolve => setTimeout(resolve, 0));
(async () => {
  await plugin.onload();
  assert.equal(plugin.processor.lang, "base-tag-search");
  assert.equal(metadataEvents.count("changed"), 0, "search service stays unloaded until a search block mounts");
  assert.equal(markdownScans, 0);
  if (["no-bases-api", "disabled-bases"].includes(process.env.ATELIER_TEST_MODE)) {
    assert.equal(plugin.views.size, 0);
    assert(notices.some(msg => msg.includes("Base Atelier")));
    console.log("PASS: search registers without Bases");
    return;
  }
  assert.equal(plugin.views.size, process.env.ATELIER_TEST_MODE === "failing-view" ? 10 : 11);
  const properties = ["note.score", "note.time", "note.cost"];
  function entry(file, title, cover, number) {
    return { file, getValue(id) {
      if (properties.includes(id)) return new NumberValue(number + properties.indexOf(id));
      switch (id) {
        case "note.title": return title;
        case "note.cover": return cover;
        case "note.status": return frontmatter.get(file).status;
        case "note.color": return frontmatter.get(file).color ?? (file === b ? "  #ABC " : undefined);
        case "file.name": return file.name;
        default: return new NullValue();
      }
    } };
  }
  const results = [entry(a,"Чистый код","![[Books/cover.png]]", -4),entry(b,"Другая книга","https://invalid.example/a.png", 2)];
  const configValues = { atelierColor:"note.color", atelierImage:"note.cover", atelierStatus:"note.status", atelierColumns:"Todo, Waiting, Done",
    atelierCovers:true, colors:["url(https://invalid.example/a.svg)", "#7d5fff"] };
  const longCategory = "Длинное название категории — ".repeat(30);
  if (compactChart) {
    Object.assign(configValues, { xAxis: "note.category", rotateXLabels: 90, legendPosition: "right-start", showLegend: true });
    for (const entry of results) {
      const getValue = entry.getValue;
      entry.getValue = id => id === "note.category" ? longCategory : getValue(id);
    }
  }
  const baseController = { app: plugin.app,
    data: { data: results, properties, groupedData: [{ hasKey: () => false, entries: results }] },
    config: { getAsPropertyId: k => configValues[k] ?? null, get: k => configValues[k], getDisplayName: k => k },
    allProperties: properties
  };
  const markers = {
    "atelier-notes": ".atelier-card", "atelier-facets": ".atelier-card", "atelier-gallery": ".atelier-card",
    "atelier-carousel": ".atelier-carousel", "atelier-coverflow": ".atelier-coverflow",
    "atelier-kanban": ".atelier-board-column", "atelier-folders": "details", "atelier-timeline": ".atelier-date-group",
    "atelier-heatmap": ".atelier-heatmap-day", "atelier-radar": ".atelier-radar-values", "atelier-chart": "svg"
  };
  for (const [id, view] of plugin.views) {
    const parent = document.body.createDiv();
    const instance = view.factory(baseController, parent);
    instance.onDataUpdated();
    assert(!parent.querySelector(".atelier-excerpt"));
    instance.observer?.intersect();
    await wait();
    assert(parent.querySelector(markers[id]), id + " missing");
    if (id === "atelier-notes") {
      assert.equal(parent.querySelectorAll("img").length, 1);
      assert.equal(parent.querySelector(".atelier-card-title").textContent, "Чистый код");
      const [firstCard, secondCard] = parent.querySelectorAll(".atelier-card");
      assert.equal(firstCard.dataset.tone, "leaf", "legacy preset wins over the view property");
      assert.equal(secondCard.style.getPropertyValue("--atelier-tone"), "#abc", "bad override falls back to a valid HEX");
      const openPalette = () => {
        firstCard.querySelector("button[aria-label='Действия с заметкой']").dispatchEvent(new window.Event("click", { bubbles: true }));
        TestMenu.open.items.find(item => item.title === "Цвет карточки…").action();
        return document.querySelector(".atelier-color-picker");
      };
      frontmatter.get(a).color = "#123";
      let palette = openPalette();
      assert.equal(palette.querySelectorAll(".atelier-color-swatch").length, 17);
      palette.querySelector("[title='mint']").click();
      await wait();
      assert.equal(frontmatter.get(a).atelier_color, "mint");
      palette = openPalette();
      const colorInput = palette.querySelector("input");
      colorInput.value = "url(x)";
      palette.querySelector("form").dispatchEvent(new window.Event("submit", { cancelable: true }));
      assert.equal(frontmatter.get(a).atelier_color, "mint");
      colorInput.value = "#5E81AC";
      palette.querySelector("form").dispatchEvent(new window.Event("submit", { cancelable: true }));
      await wait();
      assert.equal(frontmatter.get(a).atelier_color, "#5e81ac");
      assert.equal(firstCard.dataset.tone, "#5e81ac");
      palette = openPalette();
      palette.querySelector(".atelier-color-inherit").click();
      await wait();
      assert.equal(frontmatter.get(a).atelier_color, undefined);
      assert.equal(frontmatter.get(a).color, "#123");
      assert.equal(firstCard.dataset.tone, "#123");
      frontmatter.get(a).atelier_color = { custom: true };
      palette = openPalette();
      palette.querySelector("[title='mint']").click();
      await wait();
      assert.deepEqual(frontmatter.get(a).atelier_color, { custom: true });
      assert.match(notices.at(-1), /неподдерживаемое значение/);
      TestModal.active.close();
      delete frontmatter.get(a).atelier_color;
      assert.equal(frontmatter.get(a).status, "Todo");

      const openTrash = () => {
        firstCard.querySelector("button[aria-label='Действия с заметкой']").dispatchEvent(new window.Event("click", { bubbles: true }));
        TestMenu.open.items.find(item => item.title === "Переместить в корзину…").action();
        return TestModal.active.contentEl;
      };
      let trashDialog = openTrash();
      assert.equal(trashDialog.querySelector("code").textContent, a.path);
      assert.equal(trashed.length, 0);
      trashDialog.querySelector("button").click();
      assert.equal(trashed.length, 0, "cancel does not trash");
      trashDialog = openTrash();
      trashDialog.querySelector(".mod-warning").click();
      trashDialog.querySelector(".mod-warning").click();
      await wait();
      assert.deepEqual(trashed, [{ file: a, system: false }], "confirmed move to local trash happens once");
      assert.equal(parent.querySelector(".atelier-excerpt").textContent, "Quick thought");
      const preview = parent.querySelector(".atelier-excerpt");
      const beforeOpen = openedFiles.length;
      preview.dispatchEvent(new window.Event("click", { bubbles: true }));
      assert.deepEqual(openedFiles.at(-1), { pane: false, file: a, state: undefined }, "card body opens the original file");
      const title = parent.querySelector(".atelier-card-title");
      title.dispatchEvent(Object.assign(new window.Event("click", { bubbles: true }), { ctrlKey: true }));
      assert.deepEqual(openedFiles.at(-1), { pane: "tab", file: a, state: undefined }, "Ctrl-click uses a new tab");
      const check = parent.querySelector(".atelier-task input");
      check.dispatchEvent(new window.Event("click", { bubbles: true }));
      assert.equal(openedFiles.length, beforeOpen + 2, "title opens once and checkbox click stays in the card");
      check.checked = true;
      check.dispatchEvent(new window.Event("change"));
      await wait();
      assert.equal(bodies.get(a), "Quick thought\r\n- [x] A task\r\n");
      bodies.set(a,"Moved\r\nQuick thought\r\n- [x] A task\r\n");
      check.checked = false;
      check.dispatchEvent(new window.Event("change"));
      await wait();
      assert.equal(bodies.get(a), "Moved\r\nQuick thought\r\n- [x] A task\r\n");
      assert(notices.at(-1).includes("изменилась"));
    }
    if (id === "atelier-facets") {
      parent.querySelector("button[aria-label='Действия с заметкой']").click();
      assert(!TestMenu.open.items.some(item => item.title === "Переместить в корзину…"));
      delete configValues.atelierColor;
      instance.onDataUpdated();
      parent.querySelector("button[aria-label='Действия с заметкой']").click();
      TestMenu.open.items.find(item => item.title === "Цвет карточки…").action();
      TestModal.active.contentEl.querySelector("[title='blue']").click();
      await wait();
      assert.equal(frontmatter.get(a).atelier_color, "blue", "default field is created");
      configValues.atelierColor = "note.color";
    }
    if (id === "atelier-chart") {
      const svg = parent.querySelector("svg");
      assert(svg.querySelector("path"), "bars have paths");
      assert(!svg.toString().includes("url(https:"));
      if (!compactChart) {
        const point = svg.querySelector(".atelier-chart-cursor-target");
        const beforeOpen = openedFiles.length;
        point.dispatchEvent(new window.Event("click", { bubbles: true }));
        const file = lookup.get(instance.chart.context.groupFilePaths[0][0]);
        assert.equal(openedFiles.at(-1).file, file);
        point.dispatchEvent(new window.Event("contextmenu", { bubbles: true, cancelable: true }));
        TestMenu.open.items.find(item => item.title === "Открыть в Obsidian").action();
        assert.equal(openedFiles.at(-1).file, file);
        assert.equal(openedFiles.length, beforeOpen + 2);
        const touch = Object.assign(new window.Event("click", { bubbles: true }), { pointerType: "touch" });
        point.dispatchEvent(touch);
        assert.equal(openedFiles.length, beforeOpen + 2, "touch reads values without opening a note");
        assert(parent.querySelector(".atelier-chart-readings").textContent.includes(":"));
        parent.querySelector(".atelier-chart-selection button").click();
        assert.equal(openedFiles.length, beforeOpen + 3);
        assert.equal(openedFiles.at(-1).file, file);
      }
      if (compactChart) {
        assert.equal(svg.getAttribute("viewBox"), "0 0 360 254", "legend is laid out before the first SVG measurement");
        const legend = parent.querySelector(".atelier-chart-legend");
        assert(legend);
        assert(svg.querySelector("text[transform]").textContent.endsWith("…"));
        assert(instance.chart.context.plotHeight > 130, "long rotated categories leave space for the plot");
        assert.equal(instance.chart.context.xLabels[0], longCategory, "tooltips keep full categories");
        const firstMark = svg.firstElementChild;
        instance.chart.render();
        assert.equal(svg.firstElementChild, firstMark, "equivalent resize skips SVG rebuild");
        assert.equal(parent.querySelector(".atelier-chart-legend"), legend, "resize preserves legend scroll");
        const css = fs.readFileSync("./dist/base-atelier/styles.css", "utf8");
        assert.match(css, /height: clamp\(200px, 52svh, 330px\)/);
      }
      configValues.chartType = "line";
      configValues.yMin = "99.5";
      configValues.yMax = "100";
      instance.onDataUpdated();
      assert(parent.querySelector("svg path[stroke]"), "line has stroked paths");
    }
    instance.unload();
    parent.remove();
  }
  if (plugin.views.has("atelier-facets")) {
    const parent = document.body.createDiv();
    const instance = plugin.views.get("atelier-facets").factory(baseController, parent);
    const input = new Map([
      ["# Heading only", "Heading only"],
      ["- [ ] Task only", "☐ Task only"],
      ["```js\nconst marker = 7;\n```", "const marker = 7;"],
      ["![[cover.jpg|360]]", "cover.jpg"],
      ["![](https://example.invalid/image.jpg)", "Изображение"],
      ["---\r\nsecret: yaml-only\r\n---\r\n---\r\nЗаписать в `08 - permanent` из [[@LongUnbrokenReferenceForCardPreview]]", "Записать в 08 - permanent из @LongUnbrokenReferenceForCardPreview"],
      ["Начало\n* * *\nКонец", "Начало\nКонец"],
      ["```text\n---\n```", "---"]
    ]);
    configValues.atelierPreview = 4;
    configValues.atelierCovers = false;
    for (const [note, expected] of input) {
      bodies.set(a, note);
      instance.onDataUpdated();
      assert.equal(instance.root.querySelector(".atelier-masonry-content").hidden, true);
      await wait();
      assert.equal(instance.root.querySelector(".atelier-masonry-content").hidden, false);
      const card = parent.querySelector(".atelier-card");
      assert.equal(card.querySelector(".atelier-excerpt").textContent, expected);
      assert.equal(card.querySelector("img"), null, "an external image is never fetched by preview");
      assert.equal(instance.observer, undefined);
    }
    bodies.set(a, [
      'Перейти в [[Books/b#Chapter|вики]] или [на сайт](https://example.org/page).',
      '<mark onclick="ignored()">акцент</mark><br><em>курсив</em> <a href="https://example.org/a?x=1&amp;y=2">HTML-ссылка</a>',
      '<iframe src="https://example.invalid"></iframe><img src="https://example.invalid/img"><a href="file:///notes.md">обычный текст</a>',
      'Адрес: (https://example.org/other). <https://example.org/angle>'
    ].join("\n"));
    instance.onDataUpdated();
    await wait();
    const card = parent.querySelector(".atelier-card");
    const excerpt = card.querySelector(".atelier-excerpt");
    const wiki = excerpt.querySelector(".atelier-preview-wiki-link");
    assert.equal(wiki.textContent, "вики");
    assert.equal(wiki.localName, "span");
    assert.equal(wiki.getAttribute("role"), "link");
    assert.equal(wiki.getAttribute("tabindex"), "0");
    assert.deepEqual(
      [...excerpt.querySelectorAll(".atelier-preview-web-address")].map(el => el.textContent),
      ["на сайт (https://example.org/page)", "HTML-ссылка (https://example.org/a?x=1&y=2)", "https://example.org/other", "https://example.org/angle"]
    );
    assert.equal(excerpt.querySelector("mark").textContent, "акцент");
    assert.equal(excerpt.querySelector("em").textContent, "курсив");
    assert(excerpt.querySelector("br"));
    assert.equal(excerpt.querySelector("iframe, img, [onclick]"), null);
    assert.equal(excerpt.querySelector("[href^='file:']"), null);
    const openedBefore = openedFiles.length;
    wiki.dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
    assert.deepEqual(openedFiles.at(-1), { pane: false, file: b, state: { eState: { subpath: "#Chapter" } } });
    assert.equal(excerpt.querySelector("[href], [src]"), null);
    excerpt.querySelector(".atelier-preview-web-address").dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
    assert.equal(openedFiles.length, openedBefore + 1, "click on a URL has no action");
    excerpt.querySelector("mark").dispatchEvent(new window.Event("click", { bubbles: true, cancelable: true }));
    assert.equal(openedFiles.length, openedBefore + 2, "clicking preview body opens facet card");
    assert.equal(openedFiles.at(-1).file, a);
    bodies.set(a, "[[Missing|нет файла]] [[#Heading|раздел]]");
    instance.onDataUpdated();
    await wait();
    const links = parent.querySelector(".atelier-excerpt");
    links.querySelector("[title='Missing']").click();
    assert.match(notices.at(-1), /не найдена/);
    assert.equal(openedFiles.length, openedBefore + 2, "a broken wiki link does not open or create a file");
    links.querySelector("[title='#Heading']").dispatchEvent(Object.assign(
      new window.Event("keydown", { bubbles: true, cancelable: true }),
      { key: "Enter" }
    ));
    assert.deepEqual(openedFiles.at(-1), { pane: false, file: a, state: { eState: { subpath: "#Heading" } } });
    const originalResourcePath = plugin.app.vault.getResourcePath;
    plugin.app.vault.getResourcePath = () => "https://example.invalid/cover.png";
    configValues.atelierCovers = true;
    instance.onDataUpdated();
    await wait();
    assert.equal(parent.querySelector(".atelier-cover"), null, "external adapter URL is never assigned as an image source");
    plugin.app.vault.getResourcePath = originalResourcePath;
    delete configValues.atelierPreview;
    configValues.atelierCovers = true;
    instance.unload();
    parent.remove();
  }
  if (plugin.views.has("atelier-notes")) {
    const parent = document.body.createDiv();
    const instance = plugin.views.get("atelier-notes").factory(baseController, parent);
    const read = plugin.app.vault.cachedRead;
    let finish, pendingReads = 0;
    plugin.app.vault.cachedRead = file => {
      if (file !== b) return read(file);
      pendingReads++;
      return new Promise(resolve => { finish = () => resolve(bodies.get(b)); });
    };
    instance.onDataUpdated();
    const secondParent = document.body.createDiv();
    const secondInstance = plugin.views.get("atelier-notes").factory(baseController, secondParent);
    secondInstance.onDataUpdated();
    assert.equal(pendingReads, 1, "open views share the in-flight read of the same note");
    const content = parent.querySelector(".atelier-masonry-content");
    assert.equal(content.hidden, true);
    assert.equal(instance.observer, undefined, "Keep does not wait for per-card scroll intersections");
    await wait();
    assert(content.querySelector(".atelier-excerpt"));
    assert.equal(content.hidden, true, "one ready preview cannot reveal a half-laid-out batch");
    finish();
    await wait();
    assert.equal(content.hidden, false);
    assert.equal(content.querySelectorAll(".atelier-excerpt").length, 2);
    assert.equal(parent.querySelector('[role="status"]'), null);
    assert.equal(secondParent.querySelectorAll(".atelier-excerpt").length, 2);
    plugin.app.vault.cachedRead = read;
    instance.unload();
    secondInstance.unload();
    parent.remove();
    secondParent.remove();
  }
  if (plugin.views.has("atelier-notes")) {
    const longNote = Array.from({ length: 105 }, (_, i) => "Line " + (i + 1) + " — content of the note").join("\n");
    bodies.set(a, longNote);
    const parent = document.body.createDiv();
    const notes = plugin.views.get("atelier-notes");
    const instance = notes.factory(baseController, parent);
    plugin.settings.update("notePreviewLines", 100);
    plugin.settings.update("cardDensity", "spacious");
    await plugin.settings.pendingSave;
    instance.observer?.intersect();
    await wait();
    let excerpt = parent.querySelector(".atelier-excerpt");
    assert.equal(excerpt.textContent.split("\n").length, 100);
    assert(excerpt.textContent.length > 430);
    assert.equal(instance.root.dataset.density, "spacious");
    assert.equal(notes.options().find(item => item.key === "atelierPreview").default, 100);
    assert.equal(savedPreferences.at(-1).notePreviewLines, 100);
    configValues.atelierPreview = 23;
    instance.onDataUpdated();
    instance.observer?.intersect();
    await wait();
    excerpt = parent.querySelector(".atelier-excerpt");
    assert.equal(excerpt.textContent.split("\n").length, 23, "per-view override wins");
    instance.unload();
    assert(!plugin.cardViews.has(instance));
    parent.remove();
  }
  let picker;
  const parent = document.body.createDiv();
  plugin.processor.fn(JSON.stringify({ folder:"Books", match:true }), parent, {
    sourcePath: hostNote.path, addChild(child) { picker = child; child.onload(); }
  });
  assert(picker);
  assert.equal(picker.input.getAttribute("enterkeyhint"), "search");
  assert.equal(parent.querySelector(".bases-tag-search-apply").getAttribute("type"), "submit");
  picker.input.value = "Atlas";
  const searchForm = parent.querySelector("form");
  picker.input.dispatchEvent(new window.Event("compositionstart"));
  searchForm.dispatchEvent(new window.Event("submit", { cancelable: true }));
  await wait();
  assert.equal(frontmatter.get(hostNote).filter_tags_title, undefined);
  picker.input.dispatchEvent(new window.Event("compositionend"));
  searchForm.dispatchEvent(new window.Event("submit", { cancelable: true }));
  await wait();
  assert.equal(frontmatter.get(hostNote).filter_tags_title, "Atlas");
  picker.input.value = "";
  picker.showOptions();
  assert(picker.options.hidden);
  picker.input.value = "чистый код #PRO";
  picker.showOptions();
  assert.equal(picker.results[0].tag,"prog");
  const initialIndex = picker.plugin.getTagIndex("Books");
  const initialScans = markdownScans;
  metadataEvents.emit("changed", a, "ordinary content edit", metadata.get(a));
  assert.equal(picker.plugin.getTagIndex("Books"), initialIndex);
  metadata.get(a).tags.push("#fresh");
  metadataEvents.emit("changed", a, "tag edit", metadata.get(a));
  assert(picker.plugin.getTagIndex("Books").some(entry => entry.tag === "fresh"));
  assert.equal(markdownScans, initialScans, "tag edits reuse the existing vault inventory");
  vaultEvents.emit("rename", a, "Other/a.md");
  picker.plugin.getTagIndex("Books");
  assert.equal(markdownScans, initialScans + 1, "rename refreshes membership");
  picker.choose("prog");
  await wait();
  assert.deepEqual(frontmatter.get(hostNote), { filter_tags:["existing","prog"], filter_tags_title:"чистый код", banner:"keep" });
  plugin.preferences.showTitle = false;
  picker.refreshPreferences();
  assert(picker.chips.textContent.includes("Название: чистый код"));
  picker.resetButton.click();
  await wait();
  assert.deepEqual(frontmatter.get(hostNote), { filter_tags:[], banner:"keep" });
  const bookFilter = frontmatter.get(hostNote);
  bookFilter.filter_tags = { preserve: true };
  bookFilter.filter_tags_title = "Книга";
  plugin.preferences.showTitle = true;
  picker.refreshPreferences();
  picker.sync(bookFilter);
  picker.resetButton.click();
  await wait();
  assert.deepEqual(bookFilter.filter_tags, { preserve: true });
  assert.equal(bookFilter.filter_tags_title, "Книга", "reset validates all fields before writing");
  assert.equal(picker.input.value, "Книга", "failed reset keeps the visible filter");
  assert.match(notices.at(-1), /Фильтр не изменён/);
  bookFilter.filter_tags_mode = "other-purpose";
  picker.matchButton.click();
  await wait();
  assert.equal(bookFilter.filter_tags_mode, "other-purpose");
  delete bookFilter.filter_tags;
  bookFilter.Filter_Tags = ["unrelated"];
  picker.applyQuery("#prog");
  await wait();
  assert.deepEqual(bookFilter.Filter_Tags, ["unrelated"]);
  assert.equal(bookFilter.filter_tags, undefined, "case conflict never creates a shadow property");
  const processFrontMatter = plugin.app.fileManager.processFrontMatter;
  delete bookFilter.Filter_Tags;
  plugin.app.fileManager.processFrontMatter = async () => { throw new Error("/private/vault/leak-sentinel.md"); };
  picker.applyQuery("#prog");
  await wait();
  assert.match(notices.at(-1), /Не удалось сохранить фильтр/);
  assert(!notices.some(notice => notice.includes("leak-sentinel")));
  plugin.app.fileManager.processFrontMatter = processFrontMatter;
  plugin.preferences.showTitle = true;
  picker.refreshPreferences();
  bookFilter.summary = "Уже существующее описание";
  let custom;
  plugin.processor.fn(JSON.stringify({ title_property: "summary" }), document.body.createDiv(), {
    sourcePath: hostNote.path, addChild(child) { custom = child; child.onload(); }
  });
  const tryCustom = async title => {
    custom.input.value = title;
    custom.applyQuery(title);
    await wait();
    assert.equal(TestModal.active.title, "Изменить существующие свойства?");
    return TestModal.active.contentEl;
  };
  let confirmation = await tryCustom("Новый фильтр");
  assert.match(confirmation.textContent, /summary/);
  assert.equal(bookFilter.summary, "Уже существующее описание");
  confirmation.querySelector("button").click();
  await wait();
  assert.equal(bookFilter.summary, "Уже существующее описание");
  assert.equal(custom.input.value, "Новый фильтр", "cancel preserves input");
  confirmation = await tryCustom("Новый фильтр");
  bookFilter.summary = "Внешнее изменение";
  confirmation.querySelector(".mod-warning").click();
  await wait();
  assert.equal(bookFilter.summary, "Внешнее изменение");
  assert.match(notices.at(-1), /Свойства изменились/);
  confirmation = await tryCustom("Новый фильтр");
  confirmation.querySelector(".mod-warning").click();
  await wait();
  assert.equal(bookFilter.summary, "Новый фильтр");
  const dialogsBefore = TestModal.opened;
  custom.applyQuery("Второй фильтр");
  await wait();
  assert.equal(bookFilter.summary, "Второй фильтр");
  assert.equal(TestModal.opened, dialogsBefore, "already tracked value needs no repeat approval");
  bookFilter.summary = "Внешняя правка после сохранения";
  custom.resetButton.click();
  await wait();
  assert.equal(bookFilter.summary, "Внешняя правка после сохранения");
  TestModal.active.contentEl.querySelector("button").click();
  await wait();
  assert.equal(bookFilter.summary, "Внешняя правка после сохранения");
  plugin.unload();
  assert.equal(metadataEvents.count("changed"), 0);
  assert.equal(vaultEvents.count("rename"), 0);
  const restarted = new BaseAtelier();
  restarted.app = plugin.app;
  restarted.views = new Map();
  await restarted.onload();
  assert.equal(restarted.views.size, plugin.views.size);
  assert.equal(metadataEvents.count("changed"), 0);
  restarted.processor.fn("", document.body.createDiv(), {
    sourcePath: hostNote.path, addChild(child) { child.onload(); }
  });
  assert.equal(metadataEvents.count("changed"), 2, "reload registers a single controller and picker");
  restarted.unload();
  assert.equal(metadataEvents.count("changed"), 0);
  console.log("PASS: Bases views, native opening, local previews, YAML conflicts, tag invalidation and reload");
})().catch(error => { console.error(error); process.exitCode = 1; });
