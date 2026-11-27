"use strict";

const { Notice, PluginSettingTab, Setting } = require("obsidian");

const PREVIEW_MAX = 100;
const WIDTH_MIN = 160;
const WIDTH_MAX = 420;
const CHECKLIST_MAX = 40;
const modes = { auto: "По типу представления", show: "Показывать", hide: "Скрывать" };
const densities = { compact: "Компактная", normal: "Обычная", spacious: "Свободная" };
const defaults = {
  showTitle: true,
  showPopular: true,
  notePreviewLines: 12,
  cardPreviewLines: 0,
  cardWidth: 240,
  cardDensity: "normal",
  showTags: true,
  checklistMode: "auto",
  checklistLimit: 6,
  coversMode: "auto",
  coverFit: "cover"
};

function boundedNumber(value, fallback, min, max) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, Math.round(number))) : fallback;
}

function choice(value, variants, fallback) {
  return typeof value === "string" && Object.hasOwn(variants, value) ? value : fallback;
}

const fits = { cover: "Заполнить", contain: "Вписать" };

async function registerPreferences(plugin) {
  const data = await plugin.loadData().catch(() => {
    console.error("[Base Atelier] Не удалось прочитать настройки.");
    return null;
  });
  plugin.preferences = {
    showTitle: data?.showTitle !== false,
    showPopular: data?.showPopular !== false,
    notePreviewLines: boundedNumber(data?.notePreviewLines, defaults.notePreviewLines, 0, PREVIEW_MAX),
    cardPreviewLines: boundedNumber(data?.cardPreviewLines, defaults.cardPreviewLines, 0, PREVIEW_MAX),
    cardWidth: boundedNumber(data?.cardWidth, defaults.cardWidth, WIDTH_MIN, WIDTH_MAX),
    cardDensity: choice(data?.cardDensity, densities, defaults.cardDensity),
    showTags: data?.showTags !== false,
    checklistMode: choice(data?.checklistMode, modes, defaults.checklistMode),
    checklistLimit: boundedNumber(data?.checklistLimit, defaults.checklistLimit, 1, CHECKLIST_MAX),
    coversMode: choice(data?.coversMode, modes, defaults.coversMode),
    coverFit: choice(data?.coverFit, fits, defaults.coverFit)
  };
  plugin.cardViews = new Set();
  plugin.addSettingTab(new AtelierSettings(plugin));
}

function cardDefaults(prefs, layout) {
  const notes = layout === "notes";
  return {
    preview: notes ? prefs.notePreviewLines : prefs.cardPreviewLines,
    width: prefs.cardWidth,
    tags: prefs.showTags,
    checklist: prefs.checklistMode === "auto" ? notes : prefs.checklistMode === "show",
    covers: prefs.coversMode === "auto" ? !notes : prefs.coversMode === "show",
    fit: prefs.coverFit,
    density: prefs.cardDensity,
    checklistLimit: prefs.checklistLimit
  };
}

class AtelierSettings extends PluginSettingTab {
  constructor(plugin) {
    super(plugin.app, plugin);
    this.plugin = plugin;
    this.pendingSave = Promise.resolve();
  }

  display() {
    this.containerEl.empty();
    this.heading("Поиск");
    this.toggle("showTitle", "Поиск по названию", "Разрешить ввод названия в общей строке.");
    this.toggle("showPopular", "Популярные теги", "Показывать подсказки, пока строка поиска пуста.");

    this.heading("Карточки и заметки");
    this.number("notePreviewLines", "Строки превью в «Заметках»", "0 скрывает текст. Максимум — 100 строк.", 0, PREVIEW_MAX);
    this.number("cardPreviewLines", "Строки превью в остальных видах", "Используется в представлениях с карточками.", 0, PREVIEW_MAX);
    this.number("cardWidth", "Ширина карточки по умолчанию", "Минимальная ширина в сетке, в пикселях.", WIDTH_MIN, WIDTH_MAX);
    this.dropdown("cardDensity", "Плотность", "Отступы карточек и расстояние между ними.", densities);
    this.toggle("showTags", "Теги на карточках");
    this.dropdown("checklistMode", "Чекбоксы задач", "По типу представления: включены только в «Заметках».", modes);
    this.number("checklistLimit", "Максимум чекбоксов", "Лимит на одну карточку.", 1, CHECKLIST_MAX);
    this.dropdown("coversMode", "Локальные обложки", "По типу представления: включены в остальных карточных видах.", modes);
    this.dropdown("coverFit", "Вписывание обложки", "«Вписать» показывает изображение целиком.", fits);
  }

  heading(name) {
    new Setting(this.containerEl).setName(name).setHeading();
  }

  toggle(key, name, description = "") {
    new Setting(this.containerEl).setName(name).setDesc(description).addToggle(toggle =>
      toggle.setValue(this.plugin.preferences[key]).onChange(value => this.update(key, value))
    );
  }

  dropdown(key, name, description, options) {
    new Setting(this.containerEl).setName(name).setDesc(description).addDropdown(dropdown =>
      dropdown.addOptions(options).setValue(this.plugin.preferences[key]).onChange(value => this.update(key, value))
    );
  }

  number(key, name, description, min, max) {
    new Setting(this.containerEl).setName(name).setDesc(description).addText(text => {
      const input = text.inputEl;
      input.type = "number";
      input.min = String(min);
      input.max = String(max);
      input.step = "1";
      input.setAttribute("aria-label", name);
      text.setValue(String(this.plugin.preferences[key]));
      input.addEventListener("change", () => {
        const value = boundedNumber(input.value, this.plugin.preferences[key], min, max);
        text.setValue(String(value));
        this.update(key, value);
      });
      input.addEventListener("keydown", event => {
        if (event.key === "Enter") input.blur();
      });
    });
  }

  update(key, value) {
    const plugin = this.plugin;
    if (plugin.preferences[key] === value) return;
    plugin.preferences[key] = value;
    const snapshot = { ...plugin.preferences };
    this.pendingSave = this.pendingSave.then(() => plugin.saveData(snapshot)).catch(() => {
      console.error("[Base Atelier] Не удалось сохранить настройки.");
      new Notice("Не удалось сохранить настройки Base Atelier.");
    });
    if (key === "showTitle" || key === "showPopular") {
      for (const picker of plugin.pickers ?? []) picker.refreshPreferences();
      return;
    }
    for (const view of plugin.cardViews) view.onDataUpdated();
  }
}

module.exports = { registerPreferences, cardDefaults, boundedNumber, PREVIEW_MAX, WIDTH_MIN, WIDTH_MAX, densities };
