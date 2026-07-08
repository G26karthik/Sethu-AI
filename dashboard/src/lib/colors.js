import { statusOf } from "../../lib/domain/constants.js";

export { statusOf };

export function colorHexOf(status) {
  if (status === "critical") return 0xc1503a;
  if (status === "low") return 0xe8a33d;
  if (status === "healthy") return 0x4f9d69;
  return 0x5a6478;
}

export function colorCssOf(status) {
  if (status === "critical") return "#C1503A";
  if (status === "low") return "#E8A33D";
  if (status === "healthy") return "#4F9D69";
  return "#5A6478";
}
