import { z } from "zod";
import { parseLegacyAiBatches } from "../domain/legacyAiTasks";
import { zipFiles, unzipFiles } from "../zip";
import { editorSnapshot, type TableView } from "../domain/editor";
import {
  createProject,
  newId,
  parseProject,
  annotationOperation,
  applyOperation,
  targetKey,
} from "../domain/project";
import type { Actor, Annotation, DataTable, Project, Operation } from "../domain/project";
import {
  cloneFilters,
  cloneLayout,
  makeEmptyAnnotations,
  makeEmptyFilters,
  makeEmptyLayout,
  serializeDelimited,
  serializeTagsExport,
} from "../editorModel";
import { newLocalProject, type LocalProject } from "./projectStore";

export async function download(
  name: string,
  content: string | Uint8Array,
  type = "application/json",
) {
  if ("__TAURI_INTERNALS__" in window) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const extension = name.split(".").pop() ?? "json";
    const path = await save({
      title: "导出文件",
      defaultPath: name,
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    });
    if (!path) return false;
    const bytes =
      typeof content === "string" ? new TextEncoder().encode(content) : content;
    await invoke("write_export_file", { path, content: Array.from(bytes) });
    return true;
  }
  const blob = new Blob(
    [typeof content === "string" ? content : new Uint8Array(content)],
    { type },
  );
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
export function safeName(value: string) {
  return (
    value.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 120) || "project"
  );
}
export function projectBundle(local: LocalProject) {
  const entries = [
    {
      name: "manifest.json",
      content: JSON.stringify(
        {
          schema: "tagger.bundle/v1",
          project: "project.json",
          views: "views.json",
          ...(local.aiBatches.length ? { aiTasks: "ai-tasks.json" } : {}),
          pending: "pending-operations.json",
          exportedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    },
    { name: "project.json", content: JSON.stringify(local.project) },
    { name: "views.json", content: JSON.stringify(local.views) },
    ...(local.aiBatches.length
      ? [{ name: "ai-tasks.json", content: JSON.stringify(local.aiBatches) }]
      : []),
    { name: "pending-operations.json", content: JSON.stringify(local.pending) },
    {
      name: "README.txt",
      content:
        "Tagger 项目备份。导入会创建独立本地副本，稳定的表、行和标签 ID 保留。共享连接和管理凭证不包含在本文件中。tables 下的 CSV/TSV 可单独查看。",
    },
  ];
  for (const table of local.project.tables) {
    const snapshot = editorSnapshot(
      local.project,
      table,
      local.views[table.id],
    );
    const folder = `tables/${table.id}`;
    entries.push({
      name: `${folder}/data.${table.delimiter === "\t" ? "tsv" : "csv"}`,
      content: serializeDelimited(snapshot.data, table.delimiter),
    });
    entries.push({
      name: `${folder}/data.tags.json`,
      content: serializeTagsExport(
        table.name,
        table.delimiter,
        snapshot.tags,
        snapshot.annotations,
        snapshot.layout,
      ),
    });
  }
  return zipFiles(entries);
}
export function readProjectBundle(
  bytes: Uint8Array,
  ownerId: string,
): LocalProject {
  const entries = new Map(
    unzipFiles(bytes).map((entry) => [entry.name, entry.content]),
  );
  const manifest = JSON.parse(entries.get("manifest.json") ?? "null");
  if (
    manifest?.schema !== "tagger.bundle/v1" ||
    manifest.project !== "project.json"
  )
    throw new Error("不是受支持的 Tagger 项目包");
  const source = parseProject(
    JSON.parse(entries.get("project.json") ?? "null"),
  );
  const rawViews = JSON.parse(entries.get("views.json") ?? "{}");
  const views: Record<string, TableView> = {};
  for (const table of source.tables)
    views[table.id] = {
      layout: cloneLayout(rawViews[table.id]?.layout),
      filters: cloneFilters(rawViews[table.id]?.filters),
    };
  const project = {
    ...source,
    id: newId("project"),
    ownerId,
    name: `${source.name} · 副本`,
  };
  const aiBatches = parseLegacyAiBatches(
    JSON.parse(entries.get("ai-tasks.json") ?? "[]"),
  );
  return { ...newLocalProject(project, views), aiBatches, forkSource: source };
}

export function exportCellValue(value: string, spreadsheetSafe: boolean) {
  return spreadsheetSafe && /^\s*[=+@-]/.test(value) ? `'${value}` : value;
}

// Rebase row/column coordinates when exporting a visible or selected subset.
export function scopedTable(
  project: Project,
  table: DataTable,
  rows: number[],
  columns: number[],
  view?: TableView,
  spreadsheetSafe = false,
) {
  if (!columns.length) throw new Error("至少选择一列");
  if (
    rows.some((index) => !table.rows[index]) ||
    columns.some((index) => !table.columns[index])
  )
    throw new Error("导出范围已变化，请重新选择");
  const source = editorSnapshot(project, table, view);
  const annotations = makeEmptyAnnotations();
  annotations.dataset = source.annotations.dataset;
  annotations.timestamps.dataset = source.annotations.timestamps.dataset;
  const layout = {
    ...makeEmptyLayout(),
    baseRowHeight: source.layout.baseRowHeight,
    baseFontSize: source.layout.baseFontSize,
    baseColumnHeaderFontSize: source.layout.baseColumnHeaderFontSize,
  };
  columns.forEach((oldColumn, column) => {
    const name = table.columns[oldColumn].name;
    if (source.annotations.columns[name])
      annotations.columns[name] = source.annotations.columns[name];
    if (source.annotations.timestamps.columns[name])
      annotations.timestamps.columns[name] =
        source.annotations.timestamps.columns[name];
    if (source.layout.columnFontSizes[oldColumn])
      layout.columnFontSizes[column] = source.layout.columnFontSizes[oldColumn];
    if (source.layout.columnHeaderFontSizes[oldColumn])
      layout.columnHeaderFontSizes[column] =
        source.layout.columnHeaderFontSizes[oldColumn];
  });
  rows.forEach((oldRow, row) => {
    const oldId = `row-${oldRow}`,
      id = `row-${row}`;
    if (source.annotations.rows[oldId])
      annotations.rows[id] = source.annotations.rows[oldId];
    if (source.annotations.timestamps.rows[oldId])
      annotations.timestamps.rows[id] =
        source.annotations.timestamps.rows[oldId];
    if (source.layout.rowHeights[oldRow])
      layout.rowHeights[row] = source.layout.rowHeights[oldRow];
    if (source.layout.rowFontSizes[oldRow])
      layout.rowFontSizes[row] = source.layout.rowFontSizes[oldRow];
    for (const [column, oldColumn] of columns.entries()) {
      const name = table.columns[oldColumn].name;
      if (source.annotations.cells[oldId]?.[name])
        (annotations.cells[id] ??= {})[name] =
          source.annotations.cells[oldId][name];
      if (source.annotations.timestamps.cells[oldId]?.[name])
        (annotations.timestamps.cells[id] ??= {})[name] =
          source.annotations.timestamps.cells[oldId][name];
      if (source.layout.cellFontSizes[`${oldRow}:${oldColumn}`])
        layout.cellFontSizes[`${row}:${column}`] =
          source.layout.cellFontSizes[`${oldRow}:${oldColumn}`];
    }
  });
  const data = {
    headers: columns.map((index) => table.columns[index].name),
    rows: rows.map((index) =>
      columns.map((column) => exportCellValue(table.rows[index].values[column], spreadsheetSafe)),
    ),
    rowCount: rows.length,
    columnCount: columns.length,
  };
  const mapping = rows.map((index, exportedIndex) => ({
    exportedRow: exportedIndex + 1,
    sourceRow: index + 1,
    recordId: table.rows[index].id,
  }));
  return { data, annotations, layout, tags: source.tags, mapping };
}
export function scopedBundle(
  project: Project,
  table: DataTable,
  rows: number[],
  columns: number[],
  view?: TableView,
  spreadsheetSafe = false,
) {
  const result = scopedTable(
    project,
    table,
    rows,
    columns,
    view,
    spreadsheetSafe,
  );
  const name = safeName(table.name.replace(/\.(csv|tsv)$/i, ""));
  return zipFiles([
    {
      name: `${name}.${table.delimiter === "\t" ? "tsv" : "csv"}`,
      content: serializeDelimited(result.data, table.delimiter),
    },
    {
      name: `${name}.tags.json`,
      content: serializeTagsExport(
        table.name,
        table.delimiter,
        result.tags,
        result.annotations,
        result.layout,
      ),
    },
    {
      name: "mapping.json",
      content: JSON.stringify(
        {
          projectId: project.id,
          tableId: table.id,
          rows: result.mapping,
          columns: columns.map((index) => table.columns[index]),
        },
        null,
        2,
      ),
    },
  ]);
}
export function annotatedJsonl(
  project: Project,
  table: DataTable,
  rows: number[],
  columns: number[],
) {
  const labels = new Map(
    project.board.labels.map((label) => [label.id, label.name]),
  );
  const columnIds = new Set(columns.map(index => table.columns[index].id));
  const annotationsByRow = new Map(
    rows.map(index => [table.rows[index].id, [] as Annotation[]]),
  );
  // Visit each annotation once, retaining its order in every exported row.
  for (const annotation of Object.values(project.annotations)) {
    const target = annotation.target;
    if (target.tableId !== table.id || (target.columnId && !columnIds.has(target.columnId))) continue;
    if (target.recordId) annotationsByRow.get(target.recordId)?.push(annotation);
    else for (const annotations of annotationsByRow.values()) annotations.push(annotation);
  }
  return (
    rows
      .map((index) => {
        const row = table.rows[index];
        const annotations = annotationsByRow.get(row.id)!;
        return JSON.stringify({
          projectId: project.id,
          tableId: table.id,
          recordId: row.id,
          data: Object.fromEntries(
            columns.map((column) => [
              table.columns[column].name,
              row.values[column],
            ]),
          ),
          annotations: annotations.map((annotation) => ({
            ...annotation,
            labels: annotation.labelIds.map((id) => labels.get(id)),
          })),
        });
      })
      .join("\n") + (rows.length ? "\n" : "")
  );
}

export function offlineResults(local: LocalProject) {
  const source = local.forkSource;
  if (!source)
    throw new Error("请先从项目包导入独立副本，完成后再导出离线结果");
  const operations: Operation[] = [];
  for (const annotation of Object.values(local.project.annotations)) {
    const before = source.annotations[targetKey(annotation.target)];
    if (
      JSON.stringify(before?.labelIds ?? []) ===
        JSON.stringify(annotation.labelIds) &&
      (before?.status ?? "unreviewed") === annotation.status
    )
      continue;
    operations.push(
      annotationOperation(
        source,
        annotation.target,
        annotation.labelIds,
        annotation.status,
        annotation.origin,
      ),
    );
  }
  return JSON.stringify(
    { schema: "tagger.results/v1", projectId: source.id, operations },
    null,
    2,
  );
}
export function mergeOfflineResults(
  project: Project,
  content: string,
  actor: Actor,
) {
  const result = z
    .object({
      schema: z.literal("tagger.results/v1"),
      projectId: z.string(),
      operations: z.array(z.unknown()).max(200000),
    })
    .strict()
    .parse(JSON.parse(content));
  if (result.projectId !== project.id) throw new Error("结果包属于另一个项目");
  let next = project;
  const operations: Operation[] = [];
  // Validate the complete result first. A stale result never partially overwrites the project.
  for (const raw of result.operations) {
    const operation = raw as Operation;
    if (operation.kind !== "annotation")
      throw new Error("离线结果只允许包含标注");
    next = applyOperation(next, operation, actor);
    operations.push(operation);
  }
  return operations;
}
