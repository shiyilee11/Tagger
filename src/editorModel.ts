import { zipFiles, unzipFiles } from "./zip";
import type {
  AnnotationTimestamps,
  Annotations,
  ParsedData,
  Tag,
  WorkspaceLayout,
} from "./types";

export type ColumnValueFilterMode = "include" | "exclude";

export type WorkspaceFilters = {
  hiddenColumns: number[];
  columnFilters: Record<string, string>;
  columnValueSelections: Record<string, string[]>;
  columnValueFilterModes: Record<string, ColumnValueFilterMode>;
  columnTagFilters: Record<string, string>;
};

export type ArchiveSlot = {
  fileName: string;
  filePath: string | null;
  delimiter: string;
  sizeBytes?: number;
  data: ParsedData;
  tags: Record<string, Tag>;
  annotations: Annotations;
  layout: WorkspaceLayout;
  filters: WorkspaceFilters;
  updatedAt: number;
};

export type WorkspaceSnapshot = {
  data: ParsedData;
  tags: Record<string, Tag>;
  annotations: Annotations;
  layout: WorkspaceLayout;
  filters: WorkspaceFilters;
};

export type WorkspaceState = Pick<
  WorkspaceSnapshot,
  "tags" | "annotations" | "layout" | "filters"
>;

export type ParsedTagImport = {
  tags: Record<string, Tag>;
  annotations: Annotations;
  layout: WorkspaceLayout;
  hasAnnotations: boolean;
  hasLayout: boolean;
};

export const TAG_COLORS = [
  "#2457ff",
  "#ef765b",
  "#14a77a",
  "#e2a227",
  "#9457d8",
  "#327d9b",
  "#dc4c84",
  "#66717a",
];

export const DEFAULT_TABLE_ROW_HEIGHT = 38;

export const MIN_TABLE_ROW_HEIGHT = 24;

export const MAX_TABLE_ROW_HEIGHT = 120;

export const DEFAULT_TABLE_FONT_SIZE = 13;

export const DEFAULT_COLUMN_HEADER_FONT_SIZE = 11;

export const MIN_TABLE_FONT_SIZE = 8;

export const MAX_TABLE_FONT_SIZE = 32;

export const TAG_TEMPLATE = JSON.stringify(
  {
    schema: "tagger.tags/v1",
    version: 1,
    tags: [
      {
        name: "keep",
        definition: "保留：满足当前筛选或研究条件的数据。",
        color: "#2457ff",
        shortcut: "1",
      },
      {
        name: "review",
        definition: "复核：需要人工再次确认的数据。",
        color: "#e2a227",
        shortcut: "2",
      },
    ],
  },
  null,
  2,
);

export const makeEmptyAnnotations = (): Annotations => ({
  rows: {},
  cells: {},
  columns: {},
  dataset: [],
  timestamps: {
    rows: {},
    cells: {},
    columns: {},
    dataset: {},
  },
});

export const makeEmptyFilters = (): WorkspaceFilters => ({
  hiddenColumns: [],
  columnFilters: {},
  columnValueSelections: {},
  columnValueFilterModes: {},
  columnTagFilters: {},
});

export const makeEmptyLayout = (): WorkspaceLayout => ({
  baseRowHeight: DEFAULT_TABLE_ROW_HEIGHT,
  baseFontSize: DEFAULT_TABLE_FONT_SIZE,
  baseColumnHeaderFontSize: DEFAULT_COLUMN_HEADER_FONT_SIZE,
  rowHeights: {},
  rowFontSizes: {},
  columnFontSizes: {},
  cellFontSizes: {},
  columnHeaderFontSizes: {},
});

export function normalizeLayout(value: unknown): WorkspaceLayout {
  if (!value || typeof value !== "object") return makeEmptyLayout();
  const source = value as Record<string, unknown>;
  const numberMap = (item: unknown, min: number, max: number) => {
    if (!item || typeof item !== "object") return {};
    return Object.fromEntries(
      Object.entries(item as Record<string, unknown>).flatMap(
        ([key, entry]) => {
          const number = Number(entry);
          return Number.isFinite(number)
            ? [[key, Math.min(max, Math.max(min, number))]]
            : [];
        },
      ),
    );
  };
  const baseRowHeight = Number(source.baseRowHeight);
  const baseFontSize = Number(source.baseFontSize);
  const baseColumnHeaderFontSize = Number(source.baseColumnHeaderFontSize);
  return {
    baseRowHeight: Number.isFinite(baseRowHeight)
      ? Math.min(
          MAX_TABLE_ROW_HEIGHT,
          Math.max(MIN_TABLE_ROW_HEIGHT, baseRowHeight),
        )
      : DEFAULT_TABLE_ROW_HEIGHT,
    baseFontSize: Number.isFinite(baseFontSize)
      ? Math.min(
          MAX_TABLE_FONT_SIZE,
          Math.max(MIN_TABLE_FONT_SIZE, baseFontSize),
        )
      : DEFAULT_TABLE_FONT_SIZE,
    baseColumnHeaderFontSize: Number.isFinite(baseColumnHeaderFontSize)
      ? Math.min(
          MAX_TABLE_FONT_SIZE,
          Math.max(MIN_TABLE_FONT_SIZE, baseColumnHeaderFontSize),
        )
      : DEFAULT_COLUMN_HEADER_FONT_SIZE,
    rowHeights: numberMap(
      source.rowHeights,
      MIN_TABLE_ROW_HEIGHT,
      MAX_TABLE_ROW_HEIGHT,
    ),
    rowFontSizes: numberMap(
      source.rowFontSizes,
      MIN_TABLE_FONT_SIZE,
      MAX_TABLE_FONT_SIZE,
    ),
    columnFontSizes: numberMap(
      source.columnFontSizes,
      MIN_TABLE_FONT_SIZE,
      MAX_TABLE_FONT_SIZE,
    ),
    cellFontSizes: numberMap(
      source.cellFontSizes,
      MIN_TABLE_FONT_SIZE,
      MAX_TABLE_FONT_SIZE,
    ),
    columnHeaderFontSizes: numberMap(
      source.columnHeaderFontSizes,
      MIN_TABLE_FONT_SIZE,
      MAX_TABLE_FONT_SIZE,
    ),
  };
}

export function cloneLayout(source: WorkspaceLayout): WorkspaceLayout {
  const normalized = normalizeLayout(source);
  return {
    baseRowHeight: normalized.baseRowHeight,
    baseFontSize: normalized.baseFontSize,
    baseColumnHeaderFontSize: normalized.baseColumnHeaderFontSize,
    rowHeights: { ...normalized.rowHeights },
    rowFontSizes: { ...normalized.rowFontSizes },
    columnFontSizes: { ...normalized.columnFontSizes },
    cellFontSizes: { ...normalized.cellFontSizes },
    columnHeaderFontSizes: { ...normalized.columnHeaderFontSizes },
  };
}

export function normalizeFilters(value: unknown): WorkspaceFilters {
  if (!value || typeof value !== "object") return makeEmptyFilters();
  const source = value as Record<string, unknown>;
  const toStringMap = (item: unknown) => {
    if (!item || typeof item !== "object") return {};
    return Object.fromEntries(
      Object.entries(item as Record<string, unknown>).flatMap(([key, entry]) =>
        typeof entry === "string" ? [[key, entry]] : [],
      ),
    );
  };
  const toStringListMap = (item: unknown) => {
    if (!item || typeof item !== "object") return {};
    return Object.fromEntries(
      Object.entries(item as Record<string, unknown>).flatMap(([key, entry]) =>
        Array.isArray(entry)
          ? [
              [
                key,
                entry.filter(
                  (part): part is string => typeof part === "string",
                ),
              ],
            ]
          : [],
      ),
    );
  };
  const rawHiddenColumns = Array.isArray(source.hiddenColumns)
    ? source.hiddenColumns.filter(
        (column): column is number => Number.isInteger(column) && column >= 0,
      )
    : [];
  const modes = toStringMap(source.columnValueFilterModes);
  const columnValueFilterModes = Object.fromEntries(
    Object.entries(modes).flatMap(([key, mode]) =>
      mode === "exclude" || mode === "include" ? [[key, mode]] : [],
    ),
  ) as Record<string, ColumnValueFilterMode>;
  return {
    hiddenColumns: Array.from(new Set(rawHiddenColumns)),
    columnFilters: toStringMap(source.columnFilters),
    columnValueSelections: toStringListMap(source.columnValueSelections),
    columnValueFilterModes,
    columnTagFilters: toStringMap(source.columnTagFilters),
  };
}

export function cloneFilters(source: WorkspaceFilters | null | undefined) {
  const normalized = normalizeFilters(source);
  return {
    hiddenColumns: [...normalized.hiddenColumns],
    columnFilters: { ...normalized.columnFilters },
    columnValueSelections: Object.fromEntries(
      Object.entries(normalized.columnValueSelections).map(([key, values]) => [
        key,
        [...values],
      ]),
    ),
    columnValueFilterModes: { ...normalized.columnValueFilterModes },
    columnTagFilters: { ...normalized.columnTagFilters },
  };
}

export function serializeDelimited(data: ParsedData, delimiter: string) {
  const escape = (value: string) => {
    const text = String(value ?? "");
    return text === "" || /["\n\r\t,;]/.test(text) || text.includes(delimiter)
      ? `"${text.replace(/"/g, '""')}"`
      : text;
  };
  return [data.headers, ...data.rows]
    .map((row) => row.map(escape).join(delimiter))
    .join("\n");
}

export function serializeTagsExport(
  sourceFileName: string | null,
  delimiter: string,
  tags: Record<string, Tag>,
  annotations: Annotations,
  layout: WorkspaceLayout = makeEmptyLayout(),
) {
  const exportedAt = new Date().toISOString();
  const normalizedAnnotations = normalizeAnnotations(annotations);
  return JSON.stringify(
    {
      schema: "tagger.tags/v1",
      version: 1,
      exported_at: exportedAt,
      source: {
        file: sourceFileName,
        delimiter: delimiter === "\t" ? "tab" : "comma",
      },
      tags,
      annotations: normalizedAnnotations,
      annotation_events: buildAnnotationEvents(normalizedAnnotations),
      layout: cloneLayout(layout),
    },
    null,
    2,
  );
}

export function buildAnnotationEvents(annotations: Annotations) {
  const events: Array<Record<string, string>> = [];
  const add = (
    scope: string,
    tag: string,
    timestamp: string,
    extra: Record<string, string> = {},
  ) => {
    if (timestamp) events.push({ scope, tag, timestamp, ...extra });
  };
  Object.entries(annotations.timestamps.rows).forEach(([rowId, values]) => {
    const tags = annotations.rows[rowId] ?? [];
    Object.entries(values).forEach(([tag, timestamp]) => {
      if (tags.includes(tag)) add("row", tag, timestamp, { row_id: rowId });
    });
  });
  Object.entries(annotations.timestamps.cells).forEach(([rowId, columns]) => {
    Object.entries(columns).forEach(([column, values]) => {
      const tags = annotations.cells[rowId]?.[column] ?? [];
      Object.entries(values).forEach(([tag, timestamp]) => {
        if (tags.includes(tag))
          add("cell", tag, timestamp, { row_id: rowId, column });
      });
    });
  });
  Object.entries(annotations.timestamps.columns).forEach(([column, values]) => {
    const tags = annotations.columns[column] ?? [];
    Object.entries(values).forEach(([tag, timestamp]) => {
      if (tags.includes(tag)) add("column", tag, timestamp, { column });
    });
  });
  Object.entries(annotations.timestamps.dataset).forEach(([tag, timestamp]) => {
    if (annotations.dataset.includes(tag)) add("dataset", tag, timestamp);
  });
  return events;
}

export function createStoredZip(
  files: Array<{ name: string; content: string }>,
) {
  const bytes = zipFiles(files);
  return new Blob([bytes as Uint8Array<ArrayBuffer>], {
    type: "application/zip",
  });
}

export function safeBundleName(name: string) {
  return (
    name
      .replace(/\.(csv|tsv)$/i, "")
      .replace(/[\\/:*?"<>|]/g, "_")
      .trim()
      .slice(0, 80) || "data"
  );
}

export function createArchiveBundle(slots: ArchiveSlot[]) {
  const files = slots.flatMap((slot, index) => {
    const base = safeBundleName(slot.fileName);
    const folder = `${String(index + 1).padStart(2, "0")}-${base}`;
    const tableName = `${base}${slot.delimiter === "\t" ? ".tsv" : ".csv"}`;
    return [
      {
        name: `${folder}/${tableName}`,
        content: serializeDelimited(slot.data, slot.delimiter),
      },
      {
        name: `${folder}/${base}.tags.json`,
        content: serializeTagsExport(
          slot.fileName,
          slot.delimiter,
          slot.tags,
          slot.annotations,
          slot.layout,
        ),
      },
      {
        name: `${folder}/tagger-tags-template.json`,
        content: TAG_TEMPLATE,
      },
    ];
  });
  return createStoredZip(files);
}

export function cloneAnnotations(source: Annotations): Annotations {
  const timestamps = normalizeAnnotationTimestamps(source.timestamps);
  return {
    rows: Object.fromEntries(
      Object.entries(source.rows).map(([key, value]) => [key, [...value]]),
    ),
    cells: Object.fromEntries(
      Object.entries(source.cells).map(([row, cells]) => [
        row,
        Object.fromEntries(
          Object.entries(cells).map(([column, value]) => [column, [...value]]),
        ),
      ]),
    ),
    columns: Object.fromEntries(
      Object.entries(source.columns).map(([key, value]) => [key, [...value]]),
    ),
    dataset: [...source.dataset],
    timestamps: {
      rows: Object.fromEntries(
        Object.entries(timestamps.rows).map(([key, value]) => [
          key,
          { ...value },
        ]),
      ),
      cells: Object.fromEntries(
        Object.entries(timestamps.cells).map(([row, columns]) => [
          row,
          Object.fromEntries(
            Object.entries(columns).map(([column, value]) => [
              column,
              { ...value },
            ]),
          ),
        ]),
      ),
      columns: Object.fromEntries(
        Object.entries(timestamps.columns).map(([key, value]) => [
          key,
          { ...value },
        ]),
      ),
      dataset: { ...timestamps.dataset },
    },
  };
}

export function cloneData(source: ParsedData): ParsedData {
  return {
    ...source,
    headers: [...source.headers],
    rows: source.rows.map((row) => [...row]),
  };
}

export function cloneTags(source: Record<string, Tag>): Record<string, Tag> {
  return Object.fromEntries(
    Object.entries(source).map(([name, tag]) => [name, { ...tag }]),
  );
}

export function normalizeAnnotationTimestamps(
  value: unknown,
): AnnotationTimestamps {
  if (!value || typeof value !== "object")
    return makeEmptyAnnotations().timestamps;
  const source = value as Record<string, unknown>;
  const toTimestampMap = (item: unknown): Record<string, string> => {
    if (!item || typeof item !== "object") return {};
    return Object.fromEntries(
      Object.entries(item as Record<string, unknown>).flatMap(
        ([key, timestamp]) =>
          typeof timestamp === "string" && timestamp ? [[key, timestamp]] : [],
      ),
    );
  };
  const toNestedTimestampMap = (item: unknown) => {
    if (!item || typeof item !== "object") return {};
    return Object.fromEntries(
      Object.entries(item as Record<string, unknown>).map(([key, values]) => [
        key,
        toTimestampMap(values),
      ]),
    );
  };
  const rawCells = source.cells;
  const cells =
    rawCells && typeof rawCells === "object"
      ? Object.fromEntries(
          Object.entries(rawCells as Record<string, unknown>).map(
            ([row, columns]) => [row, toNestedTimestampMap(columns)],
          ),
        )
      : {};
  return {
    rows: toNestedTimestampMap(source.rows),
    cells,
    columns: toNestedTimestampMap(source.columns),
    dataset: toTimestampMap(source.dataset),
  };
}

export function normalizeAnnotations(value: unknown): Annotations {
  if (!value || typeof value !== "object") return makeEmptyAnnotations();
  const source = value as Record<string, unknown>;
  const toList = (item: unknown) =>
    Array.isArray(item)
      ? item.filter((tag): tag is string => typeof tag === "string")
      : [];
  const toMap = (item: unknown) => {
    if (!item || typeof item !== "object") return {};
    return Object.fromEntries(
      Object.entries(item as Record<string, unknown>).map(([key, tags]) => [
        key,
        toList(tags),
      ]),
    );
  };
  const cells =
    source.cells && typeof source.cells === "object"
      ? Object.fromEntries(
          Object.entries(source.cells as Record<string, unknown>).map(
            ([row, columns]) => [row, toMap(columns)],
          ),
        )
      : {};
  return {
    rows: toMap(source.rows),
    cells,
    columns: toMap(source.columns),
    dataset: toList(source.dataset),
    timestamps: normalizeAnnotationTimestamps(
      source.timestamps ?? source.annotation_timestamps,
    ),
  };
}

export function parseTagExportContent(content: string): ParsedTagImport {
  const parsed = JSON.parse(content) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("标签文件必须是 JSON 对象");
  if (parsed.schema && parsed.schema !== "tagger.tags/v1")
    throw new Error("无法识别标签文件版本");
  const raw = parsed.tags ?? parsed.tag_definitions ?? parsed;
  const imported: Record<string, Tag> = {};
  const addTag = (name: string, value: unknown) => {
    const tag =
      typeof value === "string"
        ? { definition: value }
        : value && typeof value === "object"
          ? (value as Partial<Tag>)
          : {};
    if (
      !name.trim() ||
      ["__proto__", "constructor", "prototype"].includes(name)
    )
      throw new Error("标签名称无效");
    for (const field of [
      "id",
      "definition",
      "color",
      "shortcut",
      "include",
      "exclude",
      "examples",
      "group",
    ] as const) {
      if (tag[field] !== undefined && typeof tag[field] !== "string")
        throw new Error(`标签 ${name} 的 ${field} 必须是文字`);
    }
    if (Object.prototype.hasOwnProperty.call(imported, name))
      throw new Error(`标签重名：${name}`);
    imported[name] = {
      name,
      definition: tag.definition ?? "",
      color:
        tag.color ??
        TAG_COLORS[Object.keys(imported).length % TAG_COLORS.length],
      shortcut: tag.shortcut ?? "",
      ...(tag.id ? { id: tag.id } : {}),
      ...(tag.include !== undefined ? { include: tag.include } : {}),
      ...(tag.exclude !== undefined ? { exclude: tag.exclude } : {}),
      ...(tag.examples !== undefined ? { examples: tag.examples } : {}),
      ...(tag.group !== undefined ? { group: tag.group } : {}),
    };
  };
  if (Array.isArray(raw))
    raw.forEach((tag) => {
      if (tag && typeof tag === "object" && "name" in tag) {
        const name = String((tag as { name: unknown }).name).trim();
        if (name) addTag(name, tag);
      }
    });
  else if (raw && typeof raw === "object")
    Object.entries(raw as Record<string, unknown>).forEach(([name, value]) => {
      if (name !== "schema" && name !== "version" && name !== "source")
        addTag(name, value);
    });
  if (!Object.keys(imported).length) throw new Error("没有找到标签");
  const hasAnnotations =
    !!parsed.annotations && typeof parsed.annotations === "object";
  const hasLayout = !!parsed.layout && typeof parsed.layout === "object";
  return {
    tags: imported,
    annotations: hasAnnotations
      ? normalizeAnnotations(parsed.annotations)
      : makeEmptyAnnotations(),
    layout: normalizeLayout(parsed.layout),
    hasAnnotations,
    hasLayout,
  };
}

export function isTableFileName(name: string) {
  return /\.(csv|tsv)$/i.test(name);
}

export function isTagFileName(name: string) {
  return /\.tags\.json$/i.test(name) || /\.json$/i.test(name);
}

export function tableBaseName(name: string) {
  return name
    .split(/[\\/]/)
    .pop()!
    .replace(/\.(csv|tsv)$/i, "")
    .toLowerCase();
}

export function tagBaseName(name: string) {
  return name
    .split(/[\\/]/)
    .pop()!
    .replace(/\.tags\.json$/i, "")
    .replace(/\.json$/i, "")
    .replace(/\.(csv|tsv)$/i, "")
    .toLowerCase();
}

export function findTagEntry(
  entries: Array<{ name: string; content: string }>,
  tableName: string,
) {
  const directory = tableName.slice(0, tableName.lastIndexOf("/") + 1);
  const matches = entries.filter(
    (entry) =>
      entry.name.slice(0, entry.name.lastIndexOf("/") + 1) === directory &&
      isTagFileName(entry.name) &&
      tagBaseName(entry.name) === tableBaseName(tableName),
  );
  if (matches.length > 1) throw new Error(`存在多份对应标签：${tableName}`);
  return matches[0];
}

export function mergeAnnotations(
  existing: Annotations,
  incoming: Annotations,
  data: ParsedData,
  tags: Record<string, Tag>,
) {
  const result = cloneAnnotations(existing);
  const validateRow = (row: string) => {
    if (!/^row-\d+$/.test(row) || Number(row.slice(4)) >= data.rows.length)
      throw new Error(`标注行不存在：${row}`);
  };
  const validateColumn = (column: string) => {
    if (!data.headers.includes(column))
      throw new Error(`标注列不存在：${column}`);
  };
  const merge = (old: string[], added: string[]) => {
    for (const tag of added)
      if (!Object.prototype.hasOwnProperty.call(tags, tag))
        throw new Error(`标注引用了未知标签：${tag}`);
    return [...new Set([...old, ...added])];
  };
  const times = normalizeAnnotationTimestamps(incoming.timestamps);
  for (const [row, labels] of Object.entries(incoming.rows)) {
    validateRow(row);
    result.rows[row] = merge(result.rows[row] ?? [], labels);
    result.timestamps.rows[row] = {
      ...times.rows[row],
      ...result.timestamps.rows[row],
    };
  }
  for (const [row, columns] of Object.entries(incoming.cells)) {
    validateRow(row);
    result.cells[row] ??= {};
    result.timestamps.cells[row] ??= {};
    for (const [column, labels] of Object.entries(columns)) {
      validateColumn(column);
      result.cells[row][column] = merge(
        result.cells[row][column] ?? [],
        labels,
      );
      result.timestamps.cells[row][column] = {
        ...times.cells[row]?.[column],
        ...result.timestamps.cells[row][column],
      };
    }
  }
  for (const [column, labels] of Object.entries(incoming.columns)) {
    validateColumn(column);
    result.columns[column] = merge(result.columns[column] ?? [], labels);
    result.timestamps.columns[column] = {
      ...times.columns[column],
      ...result.timestamps.columns[column],
    };
  }
  result.dataset = merge(result.dataset, incoming.dataset);
  result.timestamps.dataset = {
    ...times.dataset,
    ...result.timestamps.dataset,
  };
  return result;
}

export function readStoredZipBytes(bytes: Uint8Array) {
  return unzipFiles(bytes);
}
