"use strict";

const { Modal, Notice } = require("obsidian");
const { reportError } = require("./notices");

const palette = {
  neutral: ["Без цвета", "transparent"],
  ochre: ["Песок", "#c88b31"],
  amber: ["Янтарь", "#eba43b"],
  clay: ["Глина", "#c87059"],
  coral: ["Коралл", "#ef766a"],
  berry: ["Ягода", "#c34c69"],
  rose: ["Розовый", "#be6f9b"],
  plum: ["Слива", "#905487"],
  iris: ["Ирис", "#8275c2"],
  lavender: ["Лаванда", "#a58add"],
  blue: ["Лазурь", "#488cca"],
  navy: ["Индиго", "#5469a8"],
  lagoon: ["Лагуна", "#449293"],
  mint: ["Мята", "#49a989"],
  leaf: ["Шалфей", "#6c9d61"],
  lime: ["Лайм", "#a0ac44"],
  slate: ["Сланец", "#78869b"]
};

function normalizeCardColor(value) {
  if (typeof value !== "string") return undefined;
  const color = value.trim().toLowerCase();
  if (Object.hasOwn(palette, color) || /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(color)) return color;
  return undefined;
}

function applyCardColor(el, color) {
  if (!color) {
    delete el.dataset.tone;
    el.style.removeProperty("--atelier-tone");
    return;
  }
  el.dataset.tone = color;
  el.style.setProperty("--atelier-tone", palette[color]?.[1] ?? color);
}

class CardColorPicker extends Modal {
  constructor(app, selected, field, resetLabel, save) {
    super(app);
    this.selected = normalizeCardColor(selected);
    this.field = field;
    this.resetLabel = resetLabel;
    this.save = save;
  }

  onOpen() {
    this.setTitle("Цвет карточки");
    this.contentEl.classList.add("atelier-color-picker");
    this.contentEl.createEl("p", { text: "Свойство заметки: " + this.field });
    const swatches = this.contentEl.createDiv({ cls: "atelier-color-palette", attr: { role: "group", "aria-label": "Палитра" } });
    for (const [color, [label]] of Object.entries(palette)) {
      const button = swatches.createEl("button", {
        cls: "atelier-color-swatch", text: label,
        attr: { type: "button", title: color, "aria-pressed": String(color === this.selected) }
      });
      applyCardColor(button, color);
      button.addEventListener("click", () => this.choose(color));
    }

    const custom = this.contentEl.createEl("form", { cls: "atelier-color-custom" });
    this.input = custom.createEl("input", {
      attr: { type: "text", placeholder: "#5e81ac", "aria-label": "Свой цвет в HEX", spellcheck: "false", maxlength: 7 }
    });
    if (this.selected?.startsWith("#")) this.input.value = this.selected;
    custom.createEl("button", { attr: { type: "submit" }, text: "Применить HEX" });
    custom.addEventListener("submit", event => {
      event.preventDefault();
      const color = normalizeCardColor(this.input.value);
      if (!color?.startsWith("#")) {
        new Notice("Введи HEX-цвет, например #5e81ac или #abc.");
        this.input.focus();
        return;
      }
      void this.choose(color);
    });

    const inherit = this.contentEl.createEl("button", {
      cls: "atelier-color-inherit", attr: { type: "button" }, text: this.resetLabel
    });
    inherit.addEventListener("click", () => this.choose(undefined));
  }

  async choose(color) {
    if (this.saving) return;
    this.saving = true;
    try {
      await this.save(color);
      this.close();
    } catch (error) {
      this.saving = false;
      reportError(error, "Не удалось сохранить цвет карточки.");
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}

module.exports = { normalizeCardColor, applyCardColor, CardColorPicker };
