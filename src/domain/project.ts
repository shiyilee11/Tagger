import { z } from "zod";

export type Scope = "row" | "cell" | "column" | "dataset";
export type Role = "owner" | "member" | "viewer";
export type ReviewStatus = "unreviewed" | "done" | "review";
export interface Label {
  id: string;
  name: string;
  definition: string;
  color: string;
  shortcut: string;
  include: string;
  exclude: string;
  examples: string;
  group: string;
}
export interface Board {
  version: number;
  revisionId: string;
  instructions: string;
  labels: Label[];
  exclusiveGroups: string[];
}
export interface DataTable {
  id: string;
  name: string;
  sourceName: string;
  delimiter: "," | "\t";
  version: number;
  revisionId: string;
  columns: Array<{ id: string; name: string }>;
  rows: Array<{ id: string; values: string[] }>;
}
export interface Target {
  tableId: string;
  scope: Scope;
  recordId?: string;
  columnId?: string;
}
export interface Origin {
  kind: "human" | "ai";
  model?: string;
  runId?: string;
}
export interface Annotation {
  target: Target;
  labelIds: string[];
  status: ReviewStatus;
  version: number;
  revisionId: string;
  authorId: string;
  updatedAt: string;
  timestamps: Record<string, string>;
  origin: Origin;
}
export interface RowReference {
  tableId: string;
  recordId: string;
  dataVersion: number;
  excerpt: string;
}
export interface ReferenceTarget {
  scope: Scope | "range";
  recordIds: string[];
  columnIds: string[];
}
export type ContentReference = RowReference | (ReferenceTarget & {
  tableId: string;
  tableName: string;
  dataVersion: number;
  excerpt: string;
});
export interface Message {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  references: ContentReference[];
  replyTo?: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  revisionId: string;
}
export interface Project {
  schema: "tagger.project/v1";
  id: string;
  name: string;
  description: string;
  ownerId: string;
  board: Board;
  tables: DataTable[];
  annotations: Record<string, Annotation>;
  messages: Message[];
  version: number;
  revisionId: string;
  createdAt: string;
  updatedAt: string;
}
export interface Actor {
  id: string;
  name: string;
  role: Role;
}
interface OperationBase {
  id: string;
  baseVersion: number;
  baseRevision: string;
  createdAt: string;
}
export type Operation = OperationBase &
  (
    | {
        kind: "annotation";
        target: Target;
        labelIds: string[];
        status: ReviewStatus;
        boardVersion: number;
        tableVersion: number;
        boardRevision: string;
        tableRevision: string;
        origin?: Origin;
      }
    | { kind: "board"; board: Board }
    | { kind: "table-add"; table: DataTable }
    | { kind: "table-replace"; table: DataTable }
    | { kind: "table-remove"; tableId: string }
    | {
        kind: "message";
        message: {
          id: string;
          body: string;
          references: ContentReference[];
          replyTo?: string;
        };
      }
    | { kind: "message-edit"; messageId: string; body: string }
    | { kind: "message-delete"; messageId: string }
    | { kind: "project"; name: string; description: string }
  );

const idSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9_-]+$/);
const versionSchema = z.number().int().nonnegative();
const timeSchema = z.string().max(40);
const labelSchema = z
  .object({
    id: idSchema,
    name: z.string().trim().min(1).max(100),
    definition: z.string().max(4000),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    shortcut: z.string().max(80),
    include: z.string().max(4000),
    exclude: z.string().max(4000),
    examples: z.string().max(8000),
    group: z.string().max(100),
  })
  .strict();
export const boardSchema = z
  .object({
    version: versionSchema,
    revisionId: idSchema,
    instructions: z.string().max(20000),
    labels: z.array(labelSchema).max(128),
    exclusiveGroups: z.array(z.string().max(100)).max(128),
  })
  .strict();
export const tableSchema = z
  .object({
    id: idSchema,
    name: z.string().trim().min(1).max(250),
    sourceName: z.string().max(250),
    delimiter: z.enum([",", "\t"]),
    version: versionSchema,
    revisionId: idSchema,
    columns: z
      .array(
        z.object({ id: idSchema, name: z.string().min(1).max(1000) }).strict(),
      )
      .min(1)
      .max(1000),
    rows: z
      .array(
        z
          .object({
            id: idSchema,
            values: z.array(z.string().max(2_000_000)).max(1000),
          })
          .strict(),
      )
      .max(200_000),
  })
  .strict();
const targetSchema = z
  .object({
    tableId: idSchema,
    scope: z.enum(["row", "cell", "column", "dataset"]),
    recordId: idSchema.optional(),
    columnId: idSchema.optional(),
  })
  .strict();
const originSchema = z
  .object({
    kind: z.enum(["human", "ai"]),
    model: z.string().max(200).optional(),
    runId: idSchema.optional(),
  })
  .strict();
const legacyReferenceSchema = z
  .object({
    tableId: idSchema,
    recordId: idSchema,
    dataVersion: versionSchema,
    excerpt: z.string().max(1000),
  })
  .strict();
const referenceSchema = z.union([
  legacyReferenceSchema,
  z.object({
    tableId: idSchema,
    tableName: z.string().max(250),
    scope: z.enum(["cell", "range", "row", "column", "dataset"]),
    recordIds: z.array(idSchema).max(200_000),
    columnIds: z.array(idSchema).max(1000),
    dataVersion: versionSchema,
    excerpt: z.string().max(1000),
  }).strict().refine((reference) => {
    const rows = reference.recordIds.length;
    const columns = reference.columnIds.length;
    if (new Set(reference.recordIds).size !== rows || new Set(reference.columnIds).size !== columns)
      return false;
    switch (reference.scope) {
      case "cell": return rows === 1 && columns === 1;
      case "range": return rows > 0 && columns > 0;
      case "row": return rows > 0 && columns === 0;
      case "column": return rows === 0 && columns > 0;
      case "dataset": return rows === 0 && columns === 0;
    }
  }, "引用范围与行列不一致"),
]);
const annotationSchema = z
  .object({
    target: targetSchema,
    labelIds: z.array(idSchema).max(128),
    status: z.enum(["unreviewed", "done", "review"]),
    version: versionSchema,
    revisionId: idSchema,
    authorId: idSchema,
    updatedAt: timeSchema,
    timestamps: z.record(z.string(), timeSchema),
    origin: originSchema,
  })
  .strict();
const messageSchema = z
  .object({
    id: idSchema,
    authorId: idSchema,
    authorName: z.string().max(100),
    body: z.string().trim().min(1).max(4000),
    references: z.array(referenceSchema).max(10),
    replyTo: idSchema.optional(),
    createdAt: timeSchema,
    updatedAt: timeSchema,
    version: versionSchema,
    revisionId: idSchema,
  })
  .strict();
export const projectSchema = z
  .object({
    schema: z.literal("tagger.project/v1"),
    id: idSchema,
    name: z.string().trim().min(1).max(160),
    description: z.string().max(4000),
    ownerId: idSchema,
    board: boardSchema,
    tables: z.array(tableSchema).max(50),
    annotations: z.record(z.string(), annotationSchema),
    messages: z.array(messageSchema).max(50000),
    version: versionSchema,
    revisionId: idSchema,
    createdAt: timeSchema,
    updatedAt: timeSchema,
  })
  .strict();
const operationBase = {
  id: idSchema,
  baseVersion: versionSchema,
  baseRevision: z.string().max(100),
  createdAt: timeSchema,
};
export const operationSchema = z.discriminatedUnion("kind", [
  z
    .object({
      ...operationBase,
      kind: z.literal("annotation"),
      target: targetSchema,
      labelIds: z.array(idSchema).max(128),
      status: z.enum(["unreviewed", "done", "review"]),
      boardVersion: versionSchema,
      tableVersion: versionSchema,
      boardRevision: idSchema,
      tableRevision: idSchema,
      origin: originSchema.optional(),
    })
    .strict(),
  z
    .object({ ...operationBase, kind: z.literal("board"), board: boardSchema })
    .strict(),
  z
    .object({
      ...operationBase,
      kind: z.literal("table-add"),
      table: tableSchema,
    })
    .strict(),
  z
    .object({
      ...operationBase,
      kind: z.literal("table-replace"),
      table: tableSchema,
    })
    .strict(),
  z
    .object({
      ...operationBase,
      kind: z.literal("table-remove"),
      tableId: idSchema,
    })
    .strict(),
  z
    .object({
      ...operationBase,
      kind: z.literal("message"),
      message: z
        .object({
          id: idSchema,
          body: z.string().trim().min(1).max(4000),
          references: z.array(referenceSchema).max(10),
          replyTo: idSchema.optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      ...operationBase,
      kind: z.literal("message-edit"),
      messageId: idSchema,
      body: z.string().trim().min(1).max(4000),
    })
    .strict(),
  z
    .object({
      ...operationBase,
      kind: z.literal("message-delete"),
      messageId: idSchema,
    })
    .strict(),
  z
    .object({
      ...operationBase,
      kind: z.literal("project"),
      name: z.string().trim().min(1).max(160),
      description: z.string().max(4000),
    })
    .strict(),
]);

export class ProjectError extends Error {
  constructor(
    public code: "invalid" | "conflict" | "forbidden",
    message: string,
  ) {
    super(message);
  }
}

export function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID()}`;
}
export function targetKey(target: Target) {
  return [
    target.tableId,
    target.scope,
    target.recordId ?? "",
    target.columnId ?? "",
  ].join(":");
}
export function blankLabel(name: string, index = 0): Label {
  return {
    id: newId("label"),
    name,
    definition: "",
    color: ["#2457ff", "#e2a227", "#14a77a", "#dc4c84"][index % 4],
    shortcut: index < 9 ? String(index + 1) : "",
    include: "",
    exclude: "",
    examples: "",
    group: "",
  };
}
export function createProject(name: string, ownerId: string): Project {
  const time = new Date().toISOString();
  return {
    schema: "tagger.project/v1",
    id: newId("project"),
    name: name.trim(),
    description: "",
    ownerId,
    board: {
      version: 1,
      revisionId: newId("rev"),
      instructions: "",
      labels: [],
      exclusiveGroups: [],
    },
    tables: [],
    annotations: {},
    messages: [],
    version: 1,
    revisionId: newId("rev"),
    createdAt: time,
    updatedAt: time,
  };
}
export function createTable(
  name: string,
  headers: string[],
  rows: string[][],
  delimiter: "," | "\t",
): DataTable {
  return {
    id: newId("table"),
    name,
    sourceName: name,
    delimiter,
    version: 1,
    revisionId: newId("rev"),
    columns: headers.map((name) => ({ id: newId("col"), name })),
    rows: rows.map((values) => ({ id: newId("row"), values })),
  };
}

function requireUnique(values: string[], description: string) {
  if (new Set(values).size !== values.length)
    throw new ProjectError("invalid", `${description}存在重复值`);
}
export function validateTable(table: DataTable) {
  requireUnique(
    table.columns.map((column) => column.id),
    "列 ID",
  );
  requireUnique(
    table.columns.map((column) => column.name),
    "表头",
  );
  requireUnique(
    table.rows.map((row) => row.id),
    "行 ID",
  );
  if (table.rows.some((row) => row.values.length !== table.columns.length))
    throw new ProjectError("invalid", "记录字段数量与表头不一致");
}
function validateBoard(board: Board) {
  requireUnique(
    board.labels.map((label) => label.id),
    "标签 ID",
  );
  requireUnique(
    board.labels.map((label) => label.name),
    "标签名称",
  );
  const shortcuts = board.labels
    .map((label) => label.shortcut.toLowerCase())
    .filter(Boolean);
  requireUnique(shortcuts, "标签快捷键");
}
export function getTargetTable(project: Project, target: Target) {
  const table = project.tables.find((table) => table.id === target.tableId);
  if (!table) throw new ProjectError("invalid", "标注对应的表不存在");
  const hasRow = target.scope === "row" || target.scope === "cell";
  const hasColumn = target.scope === "column" || target.scope === "cell";
  if (hasRow !== !!target.recordId || hasColumn !== !!target.columnId)
    throw new ProjectError("invalid", "标注范围与引用不一致");
  if (hasRow && !table.rows.some((row) => row.id === target.recordId))
    throw new ProjectError("invalid", "引用的记录不存在");
  if (
    hasColumn &&
    !table.columns.some((column) => column.id === target.columnId)
  )
    throw new ProjectError("invalid", "引用的列不存在");
  return table;
}
function validateLabels(board: Board, ids: string[]) {
  requireUnique(ids, "标注标签");
  if (ids.some((id) => !board.labels.some((label) => label.id === id)))
    throw new ProjectError("invalid", "标注引用了不存在的标签");
  for (const group of board.exclusiveGroups) {
    if (
      board.labels.filter(
        (label) => ids.includes(label.id) && label.group === group,
      ).length > 1
    )
      throw new ProjectError("invalid", `标签组“${group}”只允许选择一个标签`);
  }
}
export function parseProject(input: unknown): Project {
  const project = projectSchema.parse(input) as Project;
  validateBoard(project.board);
  requireUnique(
    project.tables.map((table) => table.id),
    "表 ID",
  );
  project.tables.forEach(validateTable);
  requireUnique(
    project.messages.map((message) => message.id),
    "消息 ID",
  );
  for (const [key, annotation] of Object.entries(project.annotations)) {
    getTargetTable(project, annotation.target);
    if (key !== targetKey(annotation.target))
      throw new ProjectError("invalid", "标注索引与目标不一致");
    validateLabels(project.board, annotation.labelIds);
  }
  return project;
}

function checkVersion(
  actual: number | string,
  expected: number | string,
  description: string,
) {
  if (actual !== expected)
    throw new ProjectError(
      "conflict",
      `${description}已被修改，请比较当前版本后重新提交`,
    );
}

export function applyOperation(
  project: Project,
  input: Operation,
  actor: Actor,
  now = new Date().toISOString(),
): Project {
  const operation = operationSchema.parse(input) as Operation;
  if (actor.role === "viewer")
    throw new ProjectError("forbidden", "你在此项目中为只读成员，无法提交修改");
  if (operation.kind === "message-delete" && actor.role !== "owner")
    throw new ProjectError("forbidden", "只有项目所有者可以删除讨论");
  if (
    ["board", "table-add", "table-replace", "table-remove", "project"].includes(
      operation.kind,
    ) &&
    actor.role !== "owner"
  )
    throw new ProjectError("forbidden", "只有项目创建者可以修改标注台和表数据");
  const next = {
    ...project,
    version: project.version + 1,
    revisionId: operation.id,
    updatedAt: now,
  };
  if (operation.kind === "annotation") {
    const table = getTargetTable(project, operation.target);
    checkVersion(project.board.revisionId, operation.boardRevision, "标注规范");
    checkVersion(project.board.version, operation.boardVersion, "标注规范");
    checkVersion(table.revisionId, operation.tableRevision, "表数据");
    checkVersion(table.version, operation.tableVersion, "表数据");
    const key = targetKey(operation.target);
    const old = project.annotations[key];
    checkVersion(old?.revisionId ?? "", operation.baseRevision, "该处标注");
    checkVersion(old?.version ?? 0, operation.baseVersion, "该处标注");
    validateLabels(project.board, operation.labelIds);
    const timestamps = Object.fromEntries(
      operation.labelIds.map((id) => [id, old?.timestamps[id] ?? now]),
    );
    next.annotations = {
      ...project.annotations,
      [key]: {
        target: operation.target,
        labelIds: [...operation.labelIds],
        status: operation.status,
        version: (old?.version ?? 0) + 1,
        revisionId: operation.id,
        authorId: actor.id,
        updatedAt: now,
        timestamps,
        origin: operation.origin ?? { kind: "human" },
      },
    };
  } else if (operation.kind === "board") {
    checkVersion(project.board.revisionId, operation.baseRevision, "标注规范");
    checkVersion(project.board.version, operation.baseVersion, "标注规范");
    validateBoard(operation.board);
    next.board = {
      ...operation.board,
      version: project.board.version + 1,
      revisionId: operation.id,
    };
    const ids = new Set(next.board.labels.map((label) => label.id));
    next.annotations = { ...project.annotations };
    for (const [key, annotation] of Object.entries(next.annotations)) {
      const labelIds = annotation.labelIds.filter((id) => ids.has(id));
      if (labelIds.length !== annotation.labelIds.length)
        next.annotations[key] = {
          ...annotation,
          labelIds,
          timestamps: Object.fromEntries(
            Object.entries(annotation.timestamps).filter(([id]) => ids.has(id)),
          ),
          version: annotation.version + 1,
          revisionId: operation.id,
          updatedAt: now,
          authorId: actor.id,
        };
      validateLabels(next.board, labelIds);
    }
  } else if (operation.kind === "table-add") {
    if (project.tables.some((table) => table.id === operation.table.id))
      throw new ProjectError("conflict", "这张表已经存在");
    if (project.tables.length >= 50)
      throw new ProjectError("invalid", "当前项目最多包含 50 张表");
    validateTable(operation.table);
    next.tables = [...project.tables, { ...operation.table, version: 1 }];
  } else if (
    operation.kind === "table-replace" ||
    operation.kind === "table-remove"
  ) {
    const id =
      operation.kind === "table-replace"
        ? operation.table.id
        : operation.tableId;
    const old = project.tables.find((table) => table.id === id);
    if (!old) throw new ProjectError("invalid", "这张表已经移除");
    checkVersion(old.revisionId, operation.baseRevision, "表数据");
    checkVersion(old.version, operation.baseVersion, "表数据");
    next.annotations = { ...project.annotations };
    if (operation.kind === "table-remove") {
      next.tables = project.tables.filter((table) => table.id !== id);
      for (const [key, annotation] of Object.entries(next.annotations))
        if (annotation.target.tableId === id) delete next.annotations[key];
    } else {
      validateTable(operation.table);
      next.tables = project.tables.map((table) =>
        table.id === id
          ? {
              ...operation.table,
              version: old.version + 1,
              revisionId: operation.id,
            }
          : table,
      );
      const rows = new Map(
        operation.table.rows.map((row) => [row.id, row.values]),
      );
      const columns = new Set(
        operation.table.columns.map((column) => column.id),
      );
      const changed = new Set(
        old.rows
          .filter(
            (row) =>
              JSON.stringify(rows.get(row.id)) !== JSON.stringify(row.values),
          )
          .map((row) => row.id),
      );
      for (const [key, annotation] of Object.entries(next.annotations)) {
        if (annotation.target.tableId !== id) continue;
        if (
          (annotation.target.recordId &&
            !rows.has(annotation.target.recordId)) ||
          (annotation.target.columnId &&
            !columns.has(annotation.target.columnId))
        )
          delete next.annotations[key];
        else if (
          annotation.target.recordId &&
          changed.has(annotation.target.recordId)
        )
          next.annotations[key] = {
            ...annotation,
            status: "review",
            version: annotation.version + 1,
            revisionId: operation.id,
            updatedAt: now,
          };
      }
    }
  } else if (operation.kind === "message") {
    if (project.messages.some((message) => message.id === operation.message.id))
      throw new ProjectError("conflict", "消息已经存在");
    if (
      operation.message.replyTo &&
      !project.messages.some(
        (message) => message.id === operation.message.replyTo,
      )
    )
      throw new ProjectError("invalid", "回复的消息不存在");
    for (const reference of operation.message.references) {
      const table = getTargetTable(project, {
        tableId: reference.tableId,
        scope: "dataset",
      });
      if (resolveReference(table, reference).missing)
        throw new ProjectError("invalid", "引用的行或列不存在");
    }
    next.messages = [
      ...project.messages,
      {
        ...operation.message,
        authorId: actor.id,
        authorName: actor.name,
        version: 1,
        revisionId: operation.id,
        createdAt: now,
        updatedAt: now,
      },
    ];
  } else if (operation.kind === "message-edit") {
    const message = project.messages.find(
      (message) => message.id === operation.messageId,
    );
    if (!message) throw new ProjectError("invalid", "消息不存在");
    if (message.authorId !== actor.id)
      throw new ProjectError("forbidden", "只能编辑自己的说明");
    checkVersion(message.revisionId, operation.baseRevision, "这条说明");
    checkVersion(message.version, operation.baseVersion, "这条说明");
    next.messages = project.messages.map((item) =>
      item.id === message.id
        ? {
            ...item,
            body: operation.body,
            version: item.version + 1,
            revisionId: operation.id,
            updatedAt: now,
          }
        : item,
    );
  } else if (operation.kind === "message-delete") {
    const message = project.messages.find((item) => item.id === operation.messageId);
    if (!message) throw new ProjectError("invalid", "消息已被删除");
    checkVersion(message.revisionId, operation.baseRevision, "这条讨论");
    checkVersion(message.version, operation.baseVersion, "这条讨论");
    // Replies remain readable; their missing parent is shown as deleted.
    next.messages = project.messages.filter((item) => item.id !== message.id);
  } else if (operation.kind === "project") {
    checkVersion(project.revisionId, operation.baseRevision, "项目");
    checkVersion(project.version, operation.baseVersion, "项目");
    next.name = operation.name;
    next.description = operation.description;
  }
  return next;
}

export function annotationOperation(
  project: Project,
  target: Target,
  labelIds: string[],
  status?: ReviewStatus,
  origin?: Origin,
): Operation {
  const table = getTargetTable(project, target);
  const old = project.annotations[targetKey(target)];
  return {
    id: newId("op"),
    kind: "annotation",
    createdAt: new Date().toISOString(),
    baseVersion: old?.version ?? 0,
    baseRevision: old?.revisionId ?? "",
    target,
    labelIds,
    status: status ?? old?.status ?? "unreviewed",
    boardVersion: project.board.version,
    tableVersion: table.version,
    boardRevision: project.board.revisionId,
    tableRevision: table.revisionId,
    ...(origin ? { origin } : {}),
  };
}

export function rowReference(table: DataTable, recordId: string): RowReference {
  const row = table.rows.find((row) => row.id === recordId);
  if (!row) throw new ProjectError("invalid", "记录不存在");
  return {
    tableId: table.id,
    recordId,
    dataVersion: table.version,
    excerpt: row.values.filter(Boolean).join(" · ").slice(0, 240),
  };
}

export function referenceTarget(reference: ContentReference): ReferenceTarget {
  return "scope" in reference
    ? reference
    : { scope: "row", recordIds: [reference.recordId], columnIds: [] };
}

export function resolveReference(table: DataTable | undefined, reference: ContentReference) {
  const target = referenceTarget(reference);
  const recordIds = new Set(target.recordIds);
  const columnIds = new Set(target.columnIds);
  const rows: number[] = [];
  const columns: number[] = [];
  if (table) {
    for (let index = 0; index < table.rows.length && rows.length < recordIds.size; index++)
      if (recordIds.has(table.rows[index].id)) rows.push(index);
    for (let index = 0; index < table.columns.length && columns.length < columnIds.size; index++)
      if (columnIds.has(table.columns[index].id)) columns.push(index);
  }
  return {
    scope: target.scope,
    rows,
    columns,
    missing: !table || rows.length !== recordIds.size || columns.length !== columnIds.size,
  };
}

export function contentReference(
  table: DataTable,
  scope: ReferenceTarget["scope"],
  rows: number[] = [],
  columns: number[] = [],
): ContentReference {
  const selectedRows = scope === "dataset" || scope === "column" ? [] : [...new Set(rows)].sort((a, b) => a - b);
  const selectedColumns = scope === "dataset" || scope === "row" ? [] : [...new Set(columns)].sort((a, b) => a - b);
  if (selectedRows.some((index) => !table.rows[index]) || selectedColumns.some((index) => !table.columns[index]))
    throw new ProjectError("invalid", "引用范围已变化，请重新选择");
  const reference = referenceSchema.parse({
    tableId: table.id,
    tableName: table.name,
    scope,
    recordIds: selectedRows.map((index) => table.rows[index].id),
    columnIds: selectedColumns.map((index) => table.columns[index].id),
    dataVersion: table.version,
    excerpt: "",
  }) as ContentReference;
  const excerptRows = scope === "dataset" || scope === "column" ? table.rows.keys() : selectedRows;
  const excerptColumns = scope === "dataset" || scope === "row" ? [...table.columns.keys()] : selectedColumns;
  let excerpt = "";
  outer: for (const row of excerptRows) {
    for (const column of excerptColumns) {
      const part = `${excerpt ? "\n" : ""}${row + 1} · ${table.columns[column].name}: ${table.rows[row].values[column] || "（空）"}`;
      if (excerpt.length + part.length > 1000) {
        excerpt = (excerpt + part.slice(0, 1000 - excerpt.length)).slice(0, 999) + "…";
        break outer;
      }
      excerpt += part;
    }
  }
  if (!table.rows.length)
    excerpt = excerptColumns.map((column) => table.columns[column].name).join(" · ").slice(0, 1000);
  return { ...reference, excerpt };
}
