import { ChartContext } from "../chart/context.ts";

export function createLegend(chart: ChartContext): HTMLElement | null {
  if (!chart.showLegend) return null;
  const items = chart.seriesNames.map(
    (name, index) => ({
      name,
      color: chart.colors[index % chart.colors.length],
    }),
  );
  if (items.length === 0) return null;
  const element = createDiv({
    cls:
      `atelier-chart-legend atelier-chart-legend-${chart.legendSide} atelier-chart-legend-${chart.legendAlign}`,
  });
  for (const item of items) {
    const itemElement = element.createDiv({ cls: "atelier-chart-legend-item" });
    itemElement.createSpan({ cls: "atelier-chart-legend-indicator" }).style
      .backgroundColor = item.color;
    itemElement.createSpan({
      cls: "atelier-chart-legend-text",
      text: item.name,
    });
  }
  return element;
}
