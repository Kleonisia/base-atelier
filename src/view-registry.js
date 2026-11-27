"use strict";

const { cardDefaults, PREVIEW_MAX, WIDTH_MIN, WIDTH_MAX, densities } = require("./preferences");
const { AtelierError } = require("./notices");

const LAYOUTS = [
  ["notes", "Заметки", "sticky-note"],
  ["facets", "Карточки", "layout-grid"],
  ["gallery", "Галерея", "images"],
  ["carousel", "Карусель", "gallery-horizontal"],
  ["coverflow", "Карусель 3D", "layers"],
  ["kanban", "Канбан", "columns-3"],
  ["folders", "Папки", "folder-tree"],
  ["timeline", "Лента дат", "calendar-days"],
  ["heatmap", "Тепловая карта", "calendar-range"],
  ["radar", "Радар", "radar"]
];
const ids = Object.fromEntries(LAYOUTS.map(([key]) => [key, "atelier-" + key]));

const property = (key, displayName, fallback) => ({ type: "property", key, displayName, default: fallback });
const toggle = (key, displayName, fallback) => ({ type: "toggle", key, displayName, default: fallback });
const range = (key, displayName, min, max, step, fallback) => (
  { type: "slider", key, displayName, min, max, step, default: fallback }
);

function viewOptions(layout, preferences) {
  const title = property("atelierTitle", "Заголовок", "note.title");
  if (layout === "folders") return [title];
  if (layout === "timeline" || layout === "heatmap") {
    const date = property("atelierDate", "Дата заметки", "file.ctime");
    if (layout === "timeline") return [title, date];
    return [title, date, range("atelierWeeks", "Число недель", 8, 52, 1, 24)];
  }
  if (layout === "radar") return [];
  const defaults = cardDefaults(preferences, layout);
  const options = [
    title,
    property("atelierSubtitle", "Подзаголовок"),
    toggle("atelierCovers", "Локальные обложки", defaults.covers),
    property("atelierImage", "Свойство обложки"),
    { type: "dropdown", key: "atelierFit", displayName: "Вписывание обложки", default: defaults.fit,
      options: { cover: "Заполнить", contain: "Вписать" } },
    property("atelierColor", "Свойство цвета"),
    range("atelierWidth", "Ширина карточки", WIDTH_MIN, WIDTH_MAX, 1, defaults.width),
    range("atelierPreview", "Строки превью", 0, PREVIEW_MAX, 1, defaults.preview),
    toggle("atelierChecklist", "Показывать задачи", defaults.checklist),
    toggle("atelierTags", "Показывать теги", defaults.tags),
    { type: "dropdown", key: "atelierDensity", displayName: "Плотность", default: "inherit",
      options: { inherit: "Из настроек плагина", ...densities } }
  ];
  if (layout === "kanban") options.push(
    property("atelierStatus", "Свойство колонки"),
    { type: "text", key: "atelierColumns", displayName: "Колонки через запятую", default: "" }
  );
  return options;
}

function registerLayouts(plugin, reportFailure) {
  for (const [key, name, icon] of LAYOUTS) {
    try {
      if (!plugin.registerBasesView(ids[key], {
        name: "Atelier · " + name,
        icon: "lucide-" + icon,
        options: () => viewOptions(key, plugin.preferences),
        factory: (controller, parent) => {
          const { AtelierView } = require("./views");
          return new AtelierView(controller, parent, key, plugin);
        }
      })) throw new AtelierError("Obsidian отклонил регистрацию вида.");
    } catch (error) {
      reportFailure(name, error);
    }
  }
}

module.exports = { ids, registerLayouts };
