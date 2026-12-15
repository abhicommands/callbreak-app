import { suits } from "../game/components/gameLogExport.js";

export const gradeLabels = { best: "Top pick", review: "Review", forced: "Forced", close: "Close", record: "Ungraded" };
export const stepLabel = ({ row, decision }) => (row.side ? "Side" : "R" + row.round) +
  (decision.trick ? " · Trick " + decision.trick : " · Bid");
export const actionText = value => typeof value === "number" ? "Bid " + value : value.slice(1) + suits[value[0]][0];
export const percent = value => Math.round(value * 100) + "%";
export function signed(value, digits = 2) {
  const rounded = Number(value.toFixed(digits));
  return (rounded > 0 ? "+" : "") + rounded;
}
