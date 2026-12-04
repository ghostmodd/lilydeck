import type { DiagnosticSink } from "../diagnostics/result.ts";
import { PRECISION } from "../schema/limits.ts";
import { roundToStep } from "../schema/primitives.ts";
import type { TextBody } from "../schema/text.ts";
import { fillRatio, fontsOf } from "./text/estimate.ts";
import { withFontSize } from "./text/build.ts";
import type { TextMeasurer } from "./text/measure.ts";

const round2 = (n: number) => roundToStep(n, PRECISION.hundredths);

/**
 * Text estimate with the fitting rule (04-semantic.md, "Оценка высоты"; see
 * `SlotContext.fitText`). Reports an unknown font once per batch.
 */
export class TextFitter {
  private readonly measurer: TextMeasurer;
  private readonly sink: DiagnosticSink;
  private readonly fontsReported = new Set<string>();

  constructor(measurer: TextMeasurer, sink: DiagnosticSink) {
    this.measurer = measurer;
    this.sink = sink;
  }

  fit(
    body: TextBody,
    box: { w: number; h: number },
    fit: { minSize: number } | undefined,
    path: string,
  ): TextBody {
    const measurer = this.measurer;
    for (const font of fontsOf(body)) {
      if (!measurer.knows(font) && !this.fontsReported.has(font)) {
        this.fontsReported.add(font);
        this.sink.add(
          "text/unknown-font-metrics",
          `No metrics for font "${font}"; Arial is assumed.`,
          { path, data: { font } },
        );
      }
    }
    const ratio = fillRatio(body, box, measurer);
    if (ratio <= 1) return body;
    const nominal = body.paragraphs[0]?.runs[0]?.size;
    if (fit === undefined || nominal === undefined || nominal <= fit.minSize) {
      this.sink.add("text/overflow", "The text does not fit its box.", {
        path,
        data: { ratio: round2(ratio) },
      });
      return body;
    }
    let size = nominal;
    let fitted = body;
    let fittedRatio = ratio;
    while (fittedRatio > 1 && size > fit.minSize) {
      size = Math.max(round2(size - 1), fit.minSize);
      fitted = withFontSize(body, size);
      fittedRatio = fillRatio(fitted, box, measurer);
    }
    this.sink.add("text/shrunk", `The font was reduced from ${nominal} to ${size}.`, {
      path,
      data: { from: nominal, to: size },
    });
    if (fittedRatio > 1) {
      this.sink.add("text/overflow", "The text does not fit its box even at the minimum size.", {
        path,
        data: { ratio: round2(fittedRatio) },
      });
    }
    return fitted;
  }
}
