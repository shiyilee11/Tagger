import type { Annotations, Tag, WorkspaceLayout } from "../types";
import {
  cloneFilters,
  cloneLayout,
  makeEmptyAnnotations,
  makeEmptyFilters,
  makeEmptyLayout,
  normalizeAnnotations,
} from "../editorModel";
import type {
  ArchiveSlot,
  WorkspaceFilters,
  WorkspaceSnapshot,
} from "../editorModel";
import {
  annotationOperation,
  applyOperation,
  blankLabel,
  createProject,
  createTable,
  newId,
  targetKey,
} from "./project";
import type {
  Actor,
  Annotation,
  DataTable,
  Label,
  Operation,
  Project,
  Target,
} from "./project";

export interface TableView {
  layout: WorkspaceLayout;
  filters: WorkspaceFilters;
}
export interface EditorSelection {
  rows: number[];
  columns: number[];
  visibleRows: number[];
  visibleColumns: number[];
  scope: "cell" | "range" | "row" | "column" | "dataset";
}
export type EditorFocus = Pick<EditorSelection, "scope" | "rows" | "columns"> & {
  sequence: number;
  reveal?: boolean;
};
export interface ProjectEditorBridge {
  tableId: string;
  name: string;
  delimiter: string;
  state: WorkspaceSnapshot;
  owner: boolean;
  canEdit: boolean;
  temporary?: boolean;
  resetKey: number;
  instructions: string;
  exclusiveGroups: string[];
  onChange: (state: WorkspaceSnapshot) => void;
  onSave: (state: WorkspaceSnapshot) => Promise<void>;
  onSelection: (selection: EditorSelection) => void;
  onReference: (row: number) => void;
  onEditBoard: (labelId?: string) => void;
  onBack: () => void;
  onExport: () => void;
  onNext: () => void;
  onDone: (row: number) => void;
  onDoneNext: (row: number) => void;
  onReview: (row: number) => void;
  onGuide: () => void;
  rowStatuses: Record<number, string>;
  focusedSelection?: EditorFocus;
}

export function labelFromTag(tag: Tag, existing?: Label, index = 0): Label {
  return {
    ...blankLabel(tag.name, index),
    ...existing,
    id: tag.id ?? existing?.id ?? newId("label"),
    name: tag.name,
    definition: tag.definition ?? "",
    color: /^#[0-9a-fA-F]{6}$/.test(tag.color) ? tag.color : "#2457ff",
    shortcut: tag.shortcut ?? "",
    include: tag.include ?? existing?.include ?? "",
    exclude: tag.exclude ?? existing?.exclude ?? "",
    examples: tag.examples ?? existing?.examples ?? "",
    group: tag.group ?? existing?.group ?? "",
  };
}

function legacyTargets(
  table: DataTable,
  annotations: Annotations,
  labels: Label[],
) {
  const definitions = new Map(labels.map((label) => [label.name, label]));
  const entries = new Map<
    string,
    { target: Target; labelIds: string[]; timestamps: Record<string, string> }
  >();
  const add = (
    target: Target,
    names: string[],
    times: Record<string, string> = {},
  ) => {
    const mapped = names.map((name) => {
      const label = definitions.get(name);
      if (!label) throw new Error(`无法识别标签：${name}`);
      return label.id;
    });
    entries.set(targetKey(target), {
      target,
      labelIds: [...new Set(mapped)],
      timestamps: Object.fromEntries(
        names
          .filter((name) => times[name])
          .map((name) => [definitions.get(name)!.id, times[name]]),
      ),
    });
  };
  const record = (id: string) => {
    const row = /^row-\d+$/.test(id)
      ? table.rows[Number(id.slice(4))]
      : undefined;
    if (!row) throw new Error(`标签引用了不存在的行：${id}`);
    return row;
  };
  const column = (name: string) => {
    const value = table.columns.find((column) => column.name === name);
    if (!value) throw new Error(`标签引用了不存在的列：${name}`);
    return value;
  };
  for (const [id, names] of Object.entries(annotations.rows))
    add(
      { tableId: table.id, scope: "row", recordId: record(id).id },
      names,
      annotations.timestamps.rows[id],
    );
  for (const [id, columns] of Object.entries(annotations.cells))
    for (const [name, names] of Object.entries(columns))
      add(
        {
          tableId: table.id,
          scope: "cell",
          recordId: record(id).id,
          columnId: column(name).id,
        },
        names,
        annotations.timestamps.cells[id]?.[name],
      );
  for (const [name, names] of Object.entries(annotations.columns))
    add(
      { tableId: table.id, scope: "column", columnId: column(name).id },
      names,
      annotations.timestamps.columns[name],
    );
  if (annotations.dataset.length)
    add(
      { tableId: table.id, scope: "dataset" },
      annotations.dataset,
      annotations.timestamps.dataset,
    );
  return entries;
}

export function editorSnapshot(
  project: Project,
  table: DataTable,
  view?: TableView,
): WorkspaceSnapshot {
  const annotations = makeEmptyAnnotations();
  const labels = new Map(
    project.board.labels.map((label) => [label.id, label.name]),
  );
  const rowIds = new Map(
    table.rows.map((row, index) => [row.id, `row-${index}`]),
  );
  const columns = new Map(
    table.columns.map((column) => [column.id, column.name]),
  );
  for (const annotation of Object.values(project.annotations)) {
    if (annotation.target.tableId !== table.id) continue;
    const names = annotation.labelIds
      .map((id) => labels.get(id))
      .filter((name): name is string => !!name);
    const times = Object.fromEntries(
      annotation.labelIds
        .filter((id) => annotation.timestamps[id] && labels.has(id))
        .map((id) => [labels.get(id)!, annotation.timestamps[id]]),
    );
    const row = rowIds.get(annotation.target.recordId ?? "");
    const column = columns.get(annotation.target.columnId ?? "");
    if (annotation.target.scope === "dataset") {
      annotations.dataset = names;
      annotations.timestamps.dataset = times;
    }
    if (annotation.target.scope === "row" && row) {
      annotations.rows[row] = names;
      annotations.timestamps.rows[row] = times;
    }
    if (annotation.target.scope === "column" && column) {
      annotations.columns[column] = names;
      annotations.timestamps.columns[column] = times;
    }
    if (annotation.target.scope === "cell" && row && column) {
      (annotations.cells[row] ??= {})[column] = names;
      (annotations.timestamps.cells[row] ??= {})[column] = times;
    }
  }
  return {
    data: {
      headers: table.columns.map((column) => column.name),
      rows: table.rows.map((row) => row.values),
      rowCount: table.rows.length,
      columnCount: table.columns.length,
    },
    tags: Object.fromEntries(
      project.board.labels.map((label) => [label.name, { ...label }]),
    ),
    annotations,
    layout: cloneLayout(view?.layout ?? makeEmptyLayout()),
    filters: cloneFilters(view?.filters ?? makeEmptyFilters()),
  };
}

export function editorOperations(
  project: Project,
  tableId: string,
  snapshot: WorkspaceSnapshot,
  actor: Actor,
): Operation[] {
  const operations: Operation[] = [];
  let next = project;
  const append = (operation: Operation) => {
    next = applyOperation(next, operation, actor);
    operations.push(operation);
  };
  const labels = Object.values(snapshot.tags).map((tag, index) =>
    labelFromTag(
      tag,
      project.board.labels.find(
        (label) => label.id === tag.id || (!tag.id && label.name === tag.name),
      ),
      index,
    ),
  );
  if (JSON.stringify(labels) !== JSON.stringify(project.board.labels))
    append({
      id: newId("op"),
      kind: "board",
      baseVersion: project.board.version,
      baseRevision: project.board.revisionId,
      createdAt: new Date().toISOString(),
      board: { ...project.board, labels },
    });
  let table = next.tables.find((table) => table.id === tableId)!;
  if (!table) throw new Error("当前表已经移除");
  const dataChanged =
    snapshot.data.headers.length !== table.columns.length ||
    snapshot.data.headers.some((name, index) => name !== table.columns[index].name) ||
    snapshot.data.rows.length !== table.rows.length ||
    snapshot.data.rows.some((row, index) => !sameValues(row, table.rows[index].values));
  if (dataChanged) {
    append({
      id: newId("op"),
      kind: "table-replace",
      baseVersion: table.version,
      baseRevision: table.revisionId,
      createdAt: new Date().toISOString(),
      table: {
        ...table,
        columns: snapshot.data.headers.map((name, index) => ({
          id: table.columns[index]?.id ?? newId("col"),
          name,
        })),
        rows: snapshot.data.rows.map((values, index) => ({
          id: table.rows[index]?.id ?? newId("row"),
          values,
        })),
      },
    });
    table = next.tables.find((table) => table.id === tableId)!;
  }
  const incoming = legacyTargets(
    table,
    normalizeAnnotations(snapshot.annotations),
    next.board.labels,
  );
  const current = Object.entries(next.annotations).filter(
    ([, value]) => value.target.tableId === tableId,
  );
  for (const key of new Set([
    ...incoming.keys(),
    ...current.map(([key]) => key),
  ])) {
    const old = next.annotations[key];
    const value = incoming.get(key);
    const target = value?.target ?? old!.target;
    const labelIds = value?.labelIds ?? [];
    if (JSON.stringify(labelIds) !== JSON.stringify(old?.labelIds ?? []))
      append(annotationOperation(next, target, labelIds));
  }
  return operations;
}

export function migrateArchive(slot: ArchiveSlot, ownerId: string) {
  const project = createProject(
    slot.fileName.replace(/\.(csv|tsv)$/i, ""),
    ownerId,
  );
  const usedShortcuts = new Set<string>();
  project.board.labels = Object.values(slot.tags ?? {}).map((tag, index) => {
    const label = labelFromTag(tag, undefined, index);
    if (usedShortcuts.has(label.shortcut.toLowerCase())) label.shortcut = "";
    if (label.shortcut) usedShortcuts.add(label.shortcut.toLowerCase());
    return label;
  });
  const table = createTable(
    slot.fileName,
    slot.data.headers,
    slot.data.rows,
    slot.delimiter === "\t" ? "\t" : ",",
  );
  project.tables = [table];
  for (const [key, value] of legacyTargets(
    table,
    normalizeAnnotations(slot.annotations),
    project.board.labels,
  )) {
    const dates = Object.values(value.timestamps).sort();
    project.annotations[key] = {
      ...value,
      status: "unreviewed",
      version: 1,
      revisionId: newId("rev"),
      authorId: "unknown",
      updatedAt: dates[dates.length - 1] ?? "",
      origin: { kind: "human" },
    } satisfies Annotation;
  }
  return {
    project,
    views: {
      [table.id]: {
        layout: cloneLayout(slot.layout),
        filters: cloneFilters(slot.filters),
      },
    },
  };
}

function sameValues(left: string[], right: string[]) {
  return left === right || (left.length === right.length && left.every((value, index) => value === right[index]));
}

export function sameEditorData(left: WorkspaceSnapshot["data"], right: WorkspaceSnapshot["data"]) {
  return left === right || (
    sameValues(left.headers, right.headers) &&
    left.rows.length === right.rows.length &&
    left.rows.every((row, index) => sameValues(row, right.rows[index]))
  );
}

export function sameEditorSnapshot(left: WorkspaceSnapshot, right?: WorkspaceSnapshot) {
  return !!right && sameEditorData(left.data, right.data) &&
    (["tags", "annotations", "layout", "filters"] as const).every(key =>
      left[key] === right[key] || JSON.stringify(left[key]) === JSON.stringify(right[key]));
}

// Persistence and sync can acknowledge the same edit with canonical timestamps.
// Empty annotation targets do not change what the user sees or can undo.
export function sameEditorContent(
  left: WorkspaceSnapshot,
  right: WorkspaceSnapshot,
) {
  if (!sameEditorData(left.data, right.data)) return false;
  const content = (snapshot: WorkspaceSnapshot) => {
    const annotations = snapshot.annotations;
    const targets: Array<[string, string[]]> = [];
    if (annotations.dataset.length)
      targets.push(["dataset", annotations.dataset]);
    for (const [row, labels] of Object.entries(annotations.rows))
      if (labels.length) targets.push([`row:${row}`, labels]);
    for (const [column, labels] of Object.entries(annotations.columns))
      if (labels.length) targets.push([`column:${column}`, labels]);
    for (const [row, columns] of Object.entries(annotations.cells))
      for (const [column, labels] of Object.entries(columns))
        if (labels.length) targets.push([`cell:${row}:${column}`, labels]);
    targets.sort(([a], [b]) => a.localeCompare(b));
    return JSON.stringify({
      tags: snapshot.tags,
      targets,
      layout: snapshot.layout,
      filters: snapshot.filters,
    });
  };
  return content(left) === content(right);
}
