export interface CellRange {
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
}

function betweenVisible(start: number, end: number, visible: number[]) {
  const a = visible.indexOf(start);
  const b = visible.indexOf(end);
  if (a < 0 || b < 0) return [];
  return visible.slice(Math.min(a, b), Math.max(a, b) + 1);
}

export function visibleSelection(
  range: CellRange | null,
  rows: number[],
  columns: number[],
) {
  return range
    ? {
        rows: betweenVisible(range.startRow, range.endRow, rows),
        columns: betweenVisible(range.startCol, range.endCol, columns),
      }
    : { rows: [], columns: [] };
}

export function moveVisible(current: number, delta: number, visible: number[]) {
  const index = visible.indexOf(current);
  return visible[
    Math.min(visible.length - 1, Math.max(0, (index < 0 ? 0 : index) + delta))
  ];
}
