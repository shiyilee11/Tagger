import type { ParsedData } from "../types";
import {
  createProject,
  newId,
  parseProject,
  targetKey,
  type Label,
} from "../domain/project";
import { migrateArchive } from "../domain/editor";
import {
  findTagEntry,
  isTableFileName,
  makeEmptyAnnotations,
  makeEmptyFilters,
  makeEmptyLayout,
  parseTagExportContent,
} from "../editorModel";
import { parseDelimited } from "../csvParser";
import { unzipFiles } from "../zip";
import { newLocalProject } from "./projectStore";
export function readTableFile(
  file: File,
  onProgress?: (progress: number) => void,
): Promise<ParsedData> {
  if (file.size > 64 * 1024 * 1024)
    return Promise.reject(
      new Error("单表请控制在 64 MB 以内，较大数据请先拆分"),
    );
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("../csvParser.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.onmessage = (event) => {
      if (event.data.type === "progress") onProgress?.(event.data.progress);
      if (event.data.type === "complete") {
        worker.terminate();
        resolve(event.data.data);
      }
      if (event.data.type === "error") {
        worker.terminate();
        reject(new Error(event.data.message));
      }
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "表格解析失败"));
    };
    worker.postMessage({
      file,
      delimiter: file.name.toLowerCase().endsWith(".tsv") ? "\t" : ",",
    });
  });
}
export function importLegacyBundle(
  bytes: Uint8Array,
  ownerId: string,
  name: string,
) {
  const entries = unzipFiles(bytes);
  const tables = entries.filter((entry) => isTableFileName(entry.name));
  if (!tables.length) throw new Error("ZIP 中没有可导入的表格");
  const local = newLocalProject(createProject(name, ownerId));
  const labels: Label[] = [];
  for (const entry of tables) {
    const delimiter = entry.name.toLowerCase().endsWith(".tsv") ? "\t" : ",";
    const sidecar = findTagEntry(entries, entry.name);
    const parsed = sidecar ? parseTagExportContent(sidecar.content) : undefined;
    const imported = migrateArchive(
      {
        fileName: entry.name,
        filePath: null,
        delimiter,
        data: parseDelimited(entry.content, delimiter),
        tags: parsed?.tags ?? {},
        annotations: parsed?.annotations ?? makeEmptyAnnotations(),
        layout: parsed?.layout ?? makeEmptyLayout(),
        filters: makeEmptyFilters(),
        updatedAt: Date.now(),
      },
      ownerId,
    );
    const ids = new Map<string, string>();
    for (const label of imported.project.board.labels) {
      const existing = labels.find((item) => item.name === label.name);
      if (
        existing &&
        (existing.definition !== label.definition ||
          existing.color !== label.color)
      )
        throw new Error(
          `不同表中的同名标签「${label.name}」含义不同，请先统一标签定义后导入项目`,
        );
      if (existing) ids.set(label.id, existing.id);
      else {
        const next = {
          ...label,
          id: newId("label"),
          shortcut: labels.some(
            (item) => item.shortcut && item.shortcut === label.shortcut,
          )
            ? ""
            : label.shortcut,
        };
        ids.set(label.id, next.id);
        labels.push(next);
      }
    }
    local.project.tables.push(...imported.project.tables);
    Object.assign(local.views, imported.views);
    for (const annotation of Object.values(imported.project.annotations))
      local.project.annotations[targetKey(annotation.target)] = {
        ...annotation,
        labelIds: annotation.labelIds.map((id) => ids.get(id)!),
        timestamps: Object.fromEntries(
          Object.entries(annotation.timestamps).map(([id, time]) => [
            ids.get(id)!,
            time,
          ]),
        ),
      };
  }
  local.project.board.labels = labels;
  parseProject(local.project);
  return local;
}
