import { useMemo, useRef, useState } from "react";
import { Modal } from "./Modal";
import { GuideDialog } from "./GuideDialog";
import type { LocalProject } from "../services/projectStore";
import type { EditorSelection } from "../domain/editor";
import {
  annotatedJsonl,
  download,
  exportCellValue,
  offlineResults,
  projectBundle,
  safeName,
  scopedBundle,
  scopedTable,
} from "../services/exchange";
import { serializeDelimited, serializeTagsExport } from "../editorModel";

const formats = {
  project: { label: "项目 ZIP · 完整备份", extension: "tagger.zip", note: "包含全部表格、标注与时间戳、标签定义、项目指引、讨论和布局。" },
  bundle: { label: "表格 ZIP · 数据与标注", extension: "zip", note: "包含所选范围的数据、标注、时间戳和行号映射，不含项目讨论。" },
  data: { label: "CSV / TSV · 仅数据", extension: "csv", note: "仅包含所选范围的原始表格内容，不含标注。" },
  tags: { label: "标注 JSON · 仅标注", extension: "tags.json", note: "包含整表的标注、时间戳、标签定义和布局，不含原始数据与讨论。" },
  jsonl: { label: "JSONL · 数据与标注", extension: "jsonl", note: "每行包含表格内容、标注、时间戳及来源，不含项目讨论。" },
  results: { label: "离线结果 · 交回修改", extension: "results.json", note: "仅包含本副本修改过的标注和复核状态，用于合并回原项目。" },
};
type ExportFormat = keyof typeof formats;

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
  const [format, setFormat] = useState<ExportFormat>(tableId ? "bundle" : "project");
  const [scope, setScope] = useState("all");
  const [safe, setSafe] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const exporting = useRef(false);
  const effectiveScope = format === "tags" ? "all" : scope;
  const { rows, columns } = useMemo(() => ({
    rows: table
      ? effectiveScope === "all"
        ? table.rows.map((_, index) => index)
        : effectiveScope === "visible"
          ? (selection?.visibleRows ?? [])
          : selection?.rows.length
            ? selection.rows
            : selection?.scope === "column" ? selection.visibleRows : []
      : [],
    columns: table
      ? effectiveScope === "all"
        ? table.columns.map((_, index) => index)
        : effectiveScope === "visible"
          ? (selection?.visibleColumns ?? [])
          : selection?.columns.length
            ? selection.columns
            : selection?.scope === "row" ? selection.visibleColumns : []
      : [],
  }), [table, effectiveScope, selection]);
  const hasData = !!table && format !== "tags";
  const empty = hasData && (!rows.length || !columns.length);
  const extension = format === "data" && table?.delimiter === "\t" ? "tsv" : formats[format].extension;
  const filename = `${safeName(table ? table.name.replace(/\.(csv|tsv)$/i, "") : local.project.name)}.${extension}`;
  const previewRows = rows.slice(0, 3);
  const previewColumns = columns.slice(0, 6);

  const exportFile = async () => {
    if (exporting.current || empty) return;
    exporting.current = true;
    setBusy(true);
    setError("");
    try {
      // Let the preparing state paint before serializing a large export.
      await new Promise<void>(resolve => requestAnimationFrame(() => { setTimeout(resolve, 0); }));
      let content: string | Uint8Array;
      let type = "application/json";
      if (format === "project") {
        content = projectBundle(local);
        type = "application/zip";
      } else if (format === "results") {
        content = offlineResults(local);
      } else {
        if (!table) throw new Error("找不到要导出的表格");
        if (format === "tags") {
          const value = scopedTable(local.project, table, rows, columns, local.views[table.id]);
          content = serializeTagsExport(table.name, table.delimiter, value.tags, value.annotations, value.layout);
        } else if (format === "bundle") {
          content = scopedBundle(local.project, table, rows, columns, local.views[table.id], safe);
          type = "application/zip";
        } else if (format === "data") {
          content = serializeDelimited(scopedTable(local.project, table, rows, columns, undefined, safe).data, table.delimiter);
          type = "text/plain;charset=utf-8";
        } else {
          content = annotatedJsonl(local.project, table, rows, columns);
          type = "application/x-ndjson";
        }
      }
      if (await download(filename, content, type)) onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      exporting.current = false;
      setBusy(false);
    }
  };

  return (
    <>
    <Modal title={table ? "导出表格" : "导出项目"} onClose={onClose} closeDisabled={busy}>
      <form className="export-dialog" onSubmit={event => { event.preventDefault(); void exportFile(); }}>
        <div className="export-heading">
          <p className="export-target">{table?.name ?? local.project.name}</p>
          <button type="button" className="p-text" disabled={busy} onClick={() => setGuideOpen(true)}>导出指南</button>
        </div>
        <div className="export-options">
          <label className="p-field">
            导出内容
            <select
              value={format}
              aria-label="导出内容"
              disabled={busy}
              aria-describedby="export-format-note"
              onChange={event => { setFormat(event.target.value as ExportFormat); setError(""); }}
            >
              {(table ? ["bundle", "data", "tags", "jsonl"] as const : local.forkSource ? ["project", "results"] as const : ["project"] as const).map(value => (
                <option key={value} value={value}>{formats[value].label}</option>
              ))}
            </select>
          </label>
          {table && (
            <label className="p-field">
              导出范围
              <select
                value={effectiveScope}
                aria-label="导出范围"
                disabled={busy || format === "tags"}
                onChange={event => { setScope(event.target.value); setError(""); }}
              >
                <option value="all">整表</option>
                <option value="visible" disabled={!selection}>筛选结果与可见列</option>
                <option value="selected" disabled={!selection?.rows.length && !selection?.columns.length}>当前选区</option>
              </select>
            </label>
          )}
        </div>
        <p className="export-note" id="export-format-note">{formats[format].note}</p>
        {table && (
          <div className="p-export-preview export-summary">
            <div className="export-preview-heading">
              <strong>{rows.length} 行 · {columns.length} 列</strong>
              {hasData && !empty && <small>预览前 {previewRows.length} 行{columns.length > 6 ? " · 前 6 列" : ""}</small>}
              {format === "tags" && <small>整表标注</small>}
            </div>
            {empty ? <p className="export-empty" role="status">当前范围没有可导出的内容，请切换范围或调整筛选。</p> : hasData && (
              <div className="export-preview-scroll" role="region" aria-label="表格预览" tabIndex={0}>
                <table className="export-preview-table">
                  <thead><tr>
                    <th scope="col" title="原表行号">行</th>
                    {previewColumns.map(column => <th scope="col" key={column} title={table.columns[column].name}>{table.columns[column].name}</th>)}
                  </tr></thead>
                  <tbody>{previewRows.map(index => <tr key={index}>
                    <th scope="row">{index + 1}</th>
                    {previewColumns.map(column => {
                      const value = exportCellValue(table.rows[index].values[column], safe && format !== "jsonl");
                      return <td key={column} title={value}>{value || "\u00a0"}</td>;
                    })}
                  </tr>)}</tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {format === "project" && (
          <div className="p-export-preview export-summary">
            <div className="export-preview-heading">
              <strong>{local.project.tables.length} 张表 · {local.project.board.labels.length} 个标签</strong>
              <small>全部表格</small>
            </div>
            <ul className="export-table-list" aria-label="项目包含的表格">
              {local.project.tables.map(item => <li key={item.id}>
                <span title={item.name}>{item.name}</span><small>{item.rows.length} 行 · {item.columns.length} 列</small>
              </li>)}
            </ul>
          </div>
        )}
        {hasData && format !== "jsonl" && (
          <label className="p-check" title="以 =、+、-、@ 开头的内容会加单引号前缀">
            <input type="checkbox" checked={safe} disabled={busy} onChange={event => setSafe(event.target.checked)} />
            公式按文本导出
          </label>
        )}
        {error && <p className="p-error" role="alert">{error}</p>}
        <span className="visually-hidden" role="status">{busy ? "正在准备导出文件" : ""}</span>
        <div className="dialog-actions export-actions">
          <span className="export-filename" title={filename} aria-label={`文件名：${filename}`}>{filename}</span>
          <button type="button" className="p-button" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" className="p-button primary" disabled={busy || empty}>
            {busy ? "准备中…" : "下载"}
          </button>
        </div>
      </form>
    </Modal>
    {guideOpen && <GuideDialog initialPage="导入与导出" onClose={() => setGuideOpen(false)} />}
    </>
  );
}
