/** Engine training-status codes → German label and badge colours. */
export const TRAINING_STATUS: Record<string, { label: string; cls: string }> = {
  productive: { label: "Produktiv", cls: "bg-good/12 text-good" },
  maintaining: { label: "Erhaltend", cls: "bg-caution/12 text-caution" },
  detraining: { label: "Abbauend", cls: "bg-concern/12 text-concern" },
  overreaching: { label: "Überlastet", cls: "bg-elevated/12 text-elevated" },
  peaking: { label: "Formhoch", cls: "bg-info/12 text-info" },
  recovery: { label: "Erholung", cls: "bg-chart-4/12 text-chart-4" },
  unproductive: { label: "Unproduktiv", cls: "bg-concern/12 text-concern" },
};
