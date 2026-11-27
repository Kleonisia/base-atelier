import { ChartContext, createChartContext } from "./context.ts";
import { ChartOptions, TYPE_OPTION } from "./options.ts";
import { Axis } from "../axis/component.ts";
import { createLegend } from "../legend/component.ts";
import { Bar } from "../bar/component.ts";
import { Line } from "../line/component.ts";
import { computeLayout } from "./layout.ts";
import { clipPath } from "./svg.ts";

export class Chart {
  private context: ChartContext;
  private axisX: Axis<"x">;
  private axisY: Axis<"y">;
  private legend: HTMLElement | null = null;
  private bar: Bar;
  private line: Line;
  private controls: HTMLElement;
  private category: HTMLSelectElement;
  private readings: HTMLElement;
  private openNote: HTMLButtonElement;
  private selected: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private destroyed = false;
  private lastLayout?: string;

  constructor(options: ChartOptions) {
    this.context = createChartContext(options);
    this.axisX = new Axis(this.context, "x");
    this.axisY = new Axis(this.context, "y");
    this.legend = createLegend(this.context);
    if (this.legend) this.context.wrapper.appendChild(this.legend);
    this.bar = new Bar(this.context);
    this.line = new Line(this.context);
    this.controls = createDiv({ cls: "atelier-chart-selection" });
    this.context.container.after(this.controls);
    this.category = this.controls.createEl("select", { attr: { "aria-label": "Категория графика" } });
    this.category.createEl("option", { text: "Выбрать категорию…", attr: { value: "", disabled: true, selected: true } });
    this.context.xLabels.forEach((label, index) => {
      this.category.createEl("option", { text: label, attr: { value: String(index) } });
    });
    this.openNote = this.controls.createEl("button", { text: "Открыть заметку", attr: { type: "button" } });
    this.openNote.disabled = true;
    this.readings = this.controls.createDiv({ cls: "atelier-chart-readings", attr: { "aria-live": "polite" } });
    this.category.addEventListener("change", () => {
      if (this.category.value) this.selectPoint(Number(this.category.value));
    });
    this.openNote.addEventListener("click", event => {
      if (this.selected !== null) this.axisY.cursor?.openPointNote(this.selected, event);
    });
    this.axisY.cursor!.selectPoint = index => this.selectPoint(index);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.render());
      this.resizeObserver.observe(this.context.wrapper);
      this.resizeObserver.observe(this.context.svg);
    }

    this.context.container.addEventListener("mousemove", this.onMouseMove);
  }

  private selectPoint(index: number) {
    if (!this.context.groupFilePaths[index]) return;
    this.selected = index;
    this.category.value = String(index);
    this.controls.classList.add("atelier-chart-has-selection");
    this.openNote.disabled = !this.context.groupFilePaths[index][0];
    this.readings.empty();
    this.readings.createEl("strong", { text: this.context.xLabels[index] });
    this.context.seriesNames.forEach((name, series) => {
      const value = this.context.values[series]?.[index];
      this.readings.createDiv({ text: name + ": " + (value ?? "—") });
    });
    this.updateSelectedTarget();
  }

  private updateSelectedTarget() {
    for (const target of this.context.svg.querySelectorAll<SVGElement>(".atelier-chart-cursor-target")) {
      target.classList.toggle("is-selected", this.selected !== null && target.dataset.index === String(this.selected));
    }
  }

  private onMouseMove = (event: MouseEvent) => {
    const tooltip = this.axisY.tooltip!;
    if (tooltip.isVisible()) {
      const rect = this.context.wrapper.getBoundingClientRect();
      tooltip.position(event.clientX - rect.left, event.clientY - rect.top);
    }
  };

  render() {
    if (this.destroyed) return;
    const wrapperRect = this.context.wrapper.getBoundingClientRect();
    if (wrapperRect.width === 0 || wrapperRect.height === 0) return;

    const scaleX = wrapperRect.width > 0
      ? this.context.wrapper.offsetWidth / wrapperRect.width
      : 1;
    const scaleY = wrapperRect.height > 0
      ? this.context.wrapper.offsetHeight / wrapperRect.height
      : 1;
    const svgRect = this.context.svg.getBoundingClientRect();
    const computedWidth = Math.round(svgRect.width * scaleX);
    const computedHeight = Math.round(svgRect.height * scaleY);
    if (computedWidth <= 0 || computedHeight <= 0) return;
    const style = getComputedStyle(this.context.wrapper);
    const compact = style.getPropertyValue("--atelier-chart-compact").trim() === "1";
    const cssPad = parseFloat(style.getPropertyValue("--size-4-2")) || 8;
    const layout = [computedWidth, computedHeight, compact, cssPad].join(":");
    if (layout === this.lastLayout) return;
    this.lastLayout = layout;
    this.context.svg.replaceChildren();
    this.context.width = computedWidth;
    this.context.height = computedHeight;
    this.context.areaBottom = this.context.height;
    this.context.svg.setAttribute(
      "viewBox",
      `0 0 ${this.context.width} ${this.context.height}`,
    );

    computeLayout(this.axisX.context, this.axisY.context, compact, cssPad);

    const padding = this.context.padding;
    const clipPathId = clipPath(
      this.context.svg,
      padding.left - 10,
      padding.top - 30,
      this.context.width - padding.left - padding.right + 20,
      this.context.plotHeight + 30,
    );
    const group = createSvg("g");

    this.axisY.line.renderGrid(group);
    this.axisX.line.renderGrid(group);
    this.axisY.cursor!.renderTargets(group);
    this.axisY.label.renderLabels();

    const chartType = (this.context.config.get(TYPE_OPTION.key) ||
      TYPE_OPTION.default) as string;
    if (chartType === "bar") {
      this.bar.render(group, clipPathId);
    } else {
      this.line.render(group, clipPathId);
    }

    this.axisY.refLine!.render(group);
    this.context.svg.appendChild(group);
    this.axisX.label.renderLabels();
    this.axisY.cursor!.attachEvents();
    this.updateSelectedTarget();
    let active: number | null = null;
    let dotsByIndex: Map<number, SVGCircleElement[]> | undefined;
    this.axisY.cursor!.highlight = index => {
      if (index === active) return;
      if (!dotsByIndex) {
        dotsByIndex = new Map();
        for (const dot of this.context.svg.querySelectorAll<SVGCircleElement>(".atelier-chart-dot")) {
          const id = Number(dot.dataset.index);
          const dots = dotsByIndex.get(id);
          if (dots) dots.push(dot);
          else dotsByIndex.set(id, [dot]);
        }
      }
      if (active !== null) {
        for (const dot of dotsByIndex.get(active) ?? []) dot.style.fill = "var(--background-secondary)";
      }
      if (index !== null) {
        for (const dot of dotsByIndex.get(index) ?? []) dot.style.fill = dot.dataset.color || "var(--interactive-accent)";
      }
      active = index;
    };
  }

  destroy() {
    this.destroyed = true;
    this.context.container.removeEventListener(
      "mousemove",
      this.onMouseMove,
    );
    this.resizeObserver?.disconnect();
    this.legend?.remove();
    this.controls.remove();
    this.axisY.cursor!.destroy();
    this.axisY.tooltip!.destroy();
    if (this.context.svg?.parentNode) {
      this.context.svg.parentNode.removeChild(this.context.svg);
    }
    if (this.context.wrapper?.parentNode) {
      this.context.wrapper.parentNode.removeChild(this.context.wrapper);
    }
  }
}
