import { useState } from "react";
import { Modal } from "./Modal";
import type { LocalProject } from "../services/projectStore";
import type { EditorSelection } from "../domain/editor";
import {
  annotatedJsonl,
  download,
  offlineResults,
  projectBundle,
  safeName,
  scopedBundle,
  scopedTable,
} from "../services/exchange";
import { serializeDelimited, serializeTagsExport } from "../editorModel";

export function ExportDialog({
  local,
  tableId,
  selection,
  onClose,
}: {
  local: LocalProject;
  tableId?: string;
  selection?: EditorSelection;
  onClose: () => void;
}) {
  const table = local.project.tables.find((table) => table.id === tableId);
  const [format, setFormat] = useState(tableId ? "bundle" : "project");
  const [scope, setScope] = useState("all");
  const [safe, setSafe] = useState(false);
  const [error, setError] = useState("");
  const rows = table
    ? scope === "all"
      ? table.rows.map((_, index) => index)
      : scope === "visible"
        ? (selection?.visibleRows ?? [])
        : selection?.rows.length
          ? selection.rows
          : selection?.scope === "column"
            ? selection.visibleRows
            : []
    : [];
  const columns = table
    ? scope === "all"
      ? table.columns.map((_, index) => index)
      : scope === "visible"
        ? (selection?.visibleColumns ?? [])
        : selection?.columns.length
          ? selection.columns
          : selection?.scope === "row"
            ? selection.visibleColumns
            : []
    : [];
  const exportFile = async () => {
    try {
      if (format === "project")
        await download(
          `${safeName(local.project.name)}.tagger.zip`,
          projectBundle(local),
          "application/zip",
        );
      else if (format === "tags" && table) {
        const value = scopedTable(
          local.project,
          table,
          table.rows.map((_, index) => index),
          table.columns.map((_, index) => index),
          local.views[table.id],
        );
        await download(
          `${safeName(table.name.replace(/\.(csv|tsv)$/i, ""))}.tags.json`,
          serializeTagsExport(
            table.name,
            table.delimiter,
            value.tags,
            value.annotations,
            value.layout,
          ),
        );
      } else if (format === "results")
        await download(
          `${safeName(local.project.name)}.results.json`,
          offlineResults(local),
        );
      else {
        if (!table || !columns.length || !rows.length)
          throw new Error("当前范围没有可导出的行或列");
        const name = safeName(table.name.replace(/\.(csv|tsv)$/i, ""));
        if (format === "bundle")
          await download(
            `${name}.zip`,
            scopedBundle(
              local.project,
              table,
              rows,
              columns,
              local.views[table.id],
              safe,
            ),
            "application/zip",
          );
        if (format === "data")
          await download(
            `${name}.${table.delimiter === "\t" ? "tsv" : "csv"}`,
            serializeDelimited(
              scopedTable(local.project, table, rows, columns, undefined, safe)
                .data,
              table.delimiter,
            ),
            "text/plain;charset=utf-8",
          );
        if (format === "jsonl")
          await download(
            `${name}.jsonl`,
            annotatedJsonl(local.project, table, rows, columns),
            "application/x-ndjson",
          );
      }
      onClose();
    } catch (error) {
      setError(String(error));
    }
  };
  return (
    <Modal title={table ? "导出表格" : "导出项目"} onClose={onClose}>
      <p className="export-target">{table?.name ?? local.project.name}</p>
      <label className="p-field">
        导出内容
        <select
          value={format}
          onChange={(event) => setFormat(event.target.value)}
        >
          {!table && <option value="project">项目 ZIP</option>}
          {table && (
            <>
              <option value="bundle">
                表格 ZIP
              </option>
              <option value="data">CSV / TSV</option>
              <option value="tags">标注 JSON</option>
              <option value="jsonl">JSONL</option>
            </>
          )}
          {!table && local.forkSource && (
            <option value="results">离线结果</option>
          )}
        </select>
      </label>
      {!["project", "results", "tags"].includes(format) && (
        <>
          <label className="p-field">
            导出范围
            <select
              value={scope}
              onChange={(event) => setScope(event.target.value)}
            >
              <option value="all">整表</option>
              <option value="visible" disabled={!selection}>筛选结果与可见列</option>
              <option value="selected" disabled={!selection?.rows.length && !selection?.columns.length}>当前选区</option>
            </select>
          </label>
          <div className="p-export-preview">
            <strong>
              {rows.length} 行 · {columns.length} 列
            </strong>
            <span>{table?.name}</span>
            <p>
              {columns.map((index) => table?.columns[index]?.name).join(" / ")}
            </p>
            <small>前 3 行预览</small>
            {rows.slice(0, 3).map((index) => (
              <p key={index}>
                {columns
                  .map((column) => table?.rows[index]?.values[column])
                  .join(" · ")}
              </p>
            ))}
          </div>
          {format !== "jsonl" && (
            <label className="p-check" title="以 =、+、-、@ 开头的内容会加单引号前缀">
              <input
                type="checkbox"
                checked={safe}
                onChange={(event) => setSafe(event.target.checked)}
              />
              公式按文本导出
            </label>
          )}
        </>
      )}
      {format === "project" && (
        <div className="p-export-preview">
          <strong>
            {local.project.tables.length} 张表 ·{" "}
            {local.project.board.labels.length} 个标签
          </strong>
          <p>包含全部表格、标注与时间戳、标签定义、项目指引、讨论和布局。</p>
        </div>
      )}
      {format === "tags" && table && <p className="export-note">导出「{table.name}」整表的标注、时间戳和标签定义，不含原始数据与讨论。</p>}
      {format === "bundle" && <p className="export-note">包含此范围的数据、标注、时间戳和行号映射，不含项目讨论。</p>}
      {format === "data" && <p className="export-note">仅包含原始表格内容。</p>}
      {format === "jsonl" && <p className="export-note">每行包含表格内容、标注及来源。</p>}
      {error && (
        <p className="p-error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <span className="spacer" />
        <button className="p-button primary" onClick={() => void exportFile()}>
          下载
        </button>
      </div>
    </Modal>
  );
}
