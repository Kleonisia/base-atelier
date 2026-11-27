import { ChartContext } from "../chart/context.ts";
import { BAR_WIDTH_OPTION } from "../chart/options.ts";
import {
  createBarLabel,
  createBarPath,
  GAP,
  MIN_LABEL_HEIGHT,
} from "./render.ts";

export class Bar {
  constructor(private chart: ChartContext) {}

  render(group: SVGGElement, clipPathId: string) {
    const clip = createSvg("g", {
      attr: { "clip-path": `url(#${clipPathId})` },
    });
    const perBar = this.chart.groupWidth /
      Math.max(this.chart.values.length, 1);
    const showLabels = this.chart.showLabels && (!this.chart.compact || perBar >= 32);
    const barWidth = perBar *
      ((this.chart.config.get(BAR_WIDTH_OPTION.key) ||
        BAR_WIDTH_OPTION.default) as number) /
      100;
    const step = barWidth + GAP;
    const contentWidth = step * this.chart.values.length - GAP;

    const radius = parseInt(
      getComputedStyle(this.chart.container).getPropertyValue("--radius-s"),
    ) || 4;

    this.chart.values.forEach(
      (values, seriesIndex) => {
        const color = this.chart.colors[seriesIndex];
        values.forEach((value, index) => {
          if (value === null) return;
          const { minValue, valueRange, plotHeight, baseline } = this.chart;
          const high = minValue + valueRange;
          const start = Math.max(minValue, Math.min(high, 0));
          const end = Math.max(minValue, Math.min(high, value));
          const barHeight = (Math.abs(end - start) / valueRange) * plotHeight;
          if (barHeight === 0) return;
          const barX = this.chart.padding.left +
            this.chart.groupWidth * (index + 0.5) - contentWidth / 2 +
            seriesIndex * step;
          const barY = baseline - (Math.max(start, end) - minValue) / valueRange * plotHeight;
          const bar = createSvg("path", {
            attr: {
              d: createBarPath(barX, barY, barWidth, barHeight, radius),
              fill: color,
            },
          });
          bar.style.pointerEvents = "none";
          bar.dataset.index = index.toString();
          clip.appendChild(bar);
          if (showLabels && barHeight > MIN_LABEL_HEIGHT) {
            createBarLabel(clip, barX, barY, barWidth, value);
          }
        });
      },
    );
    group.appendChild(clip);
  }
}
