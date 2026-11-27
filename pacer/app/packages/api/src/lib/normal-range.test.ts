import { describe, expect, it } from "vitest";

import { assessAgainstRange } from "./normal-range";

// Mean 60, standard deviation 2 → range 58–62.
const history = [58, 62, 58, 62, 58, 62, 58, 62];

describe("assessAgainstRange", () => {
  it("withholds a range until there is a week of history", () => {
    const finding = assessAgainstRange(50, [60, 61, 59], "higherIsBetter");
    expect(finding).toMatchObject({
      range: null,
      status: null,
      deviation: "none",
    });
  });

  it("treats a value inside the band as unremarkable", () => {
    const finding = assessAgainstRange(61, history, "higherIsBetter");
    expect(finding.status).toBe("within");
    expect(finding.deviation).toBe("none");
    expect(finding.range).toMatchObject({ low: 58, high: 62, days: 8 });
  });

  it("only flags the unfavourable side", () => {
    expect(assessAgainstRange(57, history, "higherIsBetter").deviation).toBe(
      "notable",
    );
    expect(assessAgainstRange(63, history, "higherIsBetter").deviation).toBe(
      "none",
    );
    expect(assessAgainstRange(63, history, "lowerIsBetter").deviation).toBe(
      "notable",
    );
    expect(assessAgainstRange(63, history, "neutral").deviation).toBe(
      "notable",
    );
  });

  it("escalates beyond two deviations", () => {
    expect(assessAgainstRange(55, history, "higherIsBetter").deviation).toBe(
      "strong",
    );
  });
});
