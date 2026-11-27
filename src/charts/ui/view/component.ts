import { BasesView, QueryController } from "obsidian";
import { Chart } from "../chart/chart.ts";
import { parseNumericValue } from "../chart/aggregate.ts";

export const CHART_VIEW_ID = "atelier-chart";

export class ChartBasesView extends BasesView {
  readonly type = CHART_VIEW_ID;
  readonly container: HTMLElement;
  protected chart: Chart | null = null;
  private sizeObserver?: ResizeObserver;
  private shortTouchViewport?: MediaQueryList;

  private updateLayout = () => {
    const compact = this.container.getBoundingClientRect().width <= 600
      || this.shortTouchViewport?.matches === true;
    this.container.classList.toggle("atelier-chart-compact", compact);
  };

  constructor(controller: QueryController, parent: HTMLElement) {
    super(controller);
    this.container = parent.createDiv({ cls: "atelier-chart-container" });
    this.shortTouchViewport = parent.ownerDocument.defaultView?.matchMedia?.("(pointer: coarse) and (max-height: 600px)");
    this.shortTouchViewport?.addEventListener("change", this.updateLayout);
    if (typeof ResizeObserver !== "undefined") {
      this.sizeObserver = new ResizeObserver(this.updateLayout);
      this.sizeObserver.observe(this.container);
    }
    this.updateLayout();
  }

  override onDataUpdated() {
    this.chart?.destroy();
    this.chart = null;
    this.container.empty();
    if (!this.data?.data.length || !this.data.properties.some(property =>
      this.data.data.some(entry => parseNumericValue(entry.getValue(property)) !== null)
    )) {
      this.container.createDiv({ cls: "atelier-empty", text: "Выбери числовые свойства через меню «Свойства» и проверь фильтры базы." });
      return;
    }
    this.chart = new Chart({
      app: this.app,
      data: this.data,
      config: this.config,
      container: this.container,
    });
    this.chart.render();
  }

  override onunload() {
    this.sizeObserver?.disconnect();
    this.shortTouchViewport?.removeEventListener("change", this.updateLayout);
    this.chart?.destroy();
    this.container.remove();
  }
}
