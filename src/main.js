"use strict";

const { Plugin, Notice, BasesView } = require("obsidian");
const { AtelierError } = require("./notices");
const { registerPreferences } = require("./preferences");

function reportFailure(component, error) {
  const detail = error instanceof AtelierError ? error.message : "Не удалось загрузить модуль.";
  console.error("[Base Atelier] " + component + ": " + detail);
  new Notice("Base Atelier · " + component + ": " + detail, 8500);
}

module.exports = class BaseAtelier extends Plugin {
  async onload() {
    await registerPreferences(this);
    try {
      let search;
      this.registerMarkdownCodeBlockProcessor("base-tag-search", (source, el, context) => {
        try {
          search ??= new (require("./search").SearchController)(this);
          search.mount(source, el, context);
        } catch (error) {
          reportFailure("Поиск", error);
        }
      });
    } catch (error) {
      reportFailure("Поиск", error);
    }

    if (typeof BasesView !== "function" || typeof this.registerBasesView !== "function") {
      reportFailure("Представления", new AtelierError("API Bases недоступен. Проверь, что Obsidian обновлён и включён встроенный плагин Bases."));
      return;
    }

    try {
      const { registerLayouts } = require("./view-registry");
      registerLayouts(this, reportFailure);
    } catch (error) {
      reportFailure("Карточки и другие представления", error);
    }

    try {
      if (!this.registerBasesView("atelier-chart", {
        name: "Atelier · График",
        icon: "lucide-chart-column",
        options: () => require("./charts/ui/view/options.ts").options(),
        factory: (controller, parent) => {
          const { ChartBasesView } = require("./charts/ui/view/component.ts");
          return new ChartBasesView(controller, parent);
        }
      })) throw new AtelierError("Obsidian отклонил регистрацию вида.");
    } catch (error) {
      reportFailure("График", error);
    }
  }
};
