import { describe, expect, it } from "vitest";

import { stripAnswerFooter } from "./chat";

describe("stripAnswerFooter", () => {
  it("drops the quality badge and the legacy disclaimer", () => {
    expect(stripAnswerFooter("Gut gelaufen.\n\n> ⚠️ Einige Zahlen…")).toBe(
      "Gut gelaufen.",
    );
    expect(
      stripAnswerFooter("Ruhetag.\n\n---\n*⚠️ Disclaimer: This is AI…*"),
    ).toBe("Ruhetag.");
  });

  it("cuts at the earliest footer and leaves plain answers alone", () => {
    expect(
      stripAnswerFooter("A\n\n> ⚠️ badge\n\n---\n*⚠️ Disclaimer: x*"),
    ).toBe("A");
    expect(stripAnswerFooter("Nur Text --- mit Strich")).toBe(
      "Nur Text --- mit Strich",
    );
  });
});
