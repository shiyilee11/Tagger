import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import {
  annotationOperation,
  applyOperation,
  blankLabel,
  createProject,
  createTable,
  contentReference,
  newId,
  resolveReference,
  rowReference,
  targetKey,
  type Target,
} from "./domain/project";
import {
  editorOperations,
  editorSnapshot,
  migrateArchive,
  sameEditorContent,
  sameEditorSnapshot,
} from "./domain/editor";
import {
  projectDatabase,
  applyLocalOperations,
  loadProjects,
  newLocalProject,
  saveProject,
  deleteLocalProject,
} from "./services/projectStore";
import {
  annotatedJsonl,
  offlineResults,
  projectBundle,
  readProjectBundle,
  scopedTable,
  mergeOfflineResults,
} from "./services/exchange";
import { unzipFiles } from "./zip";
import { parseDelimited } from "./csvParser";
import {
  makeEmptyAnnotations,
  makeEmptyFilters,
  makeEmptyLayout,
  parseTagExportContent,
} from "./editorModel";

const actor = { id: "owner_1", name: "创建者", role: "owner" as const };
function fixture() {
  const project = createProject("测试项目", actor.id);
  project.tables = [
    createTable(
      "sample.csv",
      ["id", "text", "extra"],
      [
        ["1", "A", ""],
        ["2", "=2+2", "z"],
        ["3", "C", "x"],
      ],
      ",",
    ),
    createTable("sample.csv", ["text"], [["another table"]], ","),
  ];
  project.board.labels = [blankLabel("保留"), blankLabel("待查", 1)];
  return project;
}
afterEach(async () => {
  for (const local of await loadProjects()) await deleteLocalProject(local.id);
});

describe("project storage and exchange", () => {
  it("round-trips multiple same-name tables with stable row IDs and no credentials", async () => {
    let project = fixture();
    const table = project.tables[0];
    project = applyOperation(
      project,
      annotationOperation(
        project,
        { scope: "row", tableId: table.id, recordId: table.rows[2].id },
        [project.board.labels[0].id],
      ),
      actor,
    );
    const local = {
      ...newLocalProject(project),
      connection: {
        url: "https://example.com",
        token: "DO-NOT-EXPORT",
        member: actor,
        cursor: 2,
      },
    };
    await saveProject(local);
    const loaded = (await loadProjects())[0];
    expect(loaded.project).toEqual(project);
    const bytes = projectBundle(local);
    expect(
      unzipFiles(bytes)
        .map((entry) => entry.content)
        .join(""),
    ).not.toContain("DO-NOT-EXPORT");
    const restored = readProjectBundle(bytes, "new_owner");
    expect(restored.project.id).not.toBe(project.id);
    expect(restored.project.tables).toEqual(project.tables);
    expect(restored.project.annotations).toEqual(project.annotations);
    expect(restored.connection).toBeUndefined();
    expect(restored.forkSource?.id).toBe(project.id);
  });
  it("rebases selected rows and retains four annotation scopes and author details", () => {
    let project = fixture();
    const table = project.tables[0];
    const labelIds = [project.board.labels[0].id];
    for (const target of [
      { scope: "dataset" as const, tableId: table.id },
      {
        scope: "column" as const,
        tableId: table.id,
        columnId: table.columns[1].id,
      },
      { scope: "row" as const, tableId: table.id, recordId: table.rows[2].id },
      {
        scope: "cell" as const,
        tableId: table.id,
        recordId: table.rows[2].id,
        columnId: table.columns[1].id,
      },
    ])
      project = applyOperation(
        project,
        annotationOperation(project, target, labelIds),
        actor,
      );
    const result = scopedTable(project, table, [2, 1], [1], undefined, true);
    expect(result.data.rows).toEqual([["C"], ["'=2+2"]]);
    expect(result.annotations.rows["row-0"]).toEqual(["保留"]);
    expect(result.annotations.cells["row-0"].text).toEqual(["保留"]);
    expect(result.annotations.columns.text).toEqual(["保留"]);
    expect(result.annotations.dataset).toEqual(["保留"]);
    expect(result.mapping[0].recordId).toBe(table.rows[2].id);
    expect(
      JSON.parse(annotatedJsonl(project, table, [2], [1]).trim()).annotations,
    ).toHaveLength(4);
  });
  it("does not generate operations when hydrating an unchanged editor", () => {
    const project = fixture();
    expect(
      editorOperations(
        project,
        project.tables[0].id,
        editorSnapshot(project, project.tables[0]),
        actor,
      ),
    ).toEqual([]);
  });
  it("exports JSONL with scoped annotations in source order and intact metadata", () => {
    let project = fixture();
    const [table, other] = project.tables;
    const targets: Target[] = [
      { scope: "row", tableId: table.id, recordId: table.rows[2].id },
      { scope: "dataset", tableId: table.id },
      { scope: "row", tableId: other.id, recordId: other.rows[0].id },
      { scope: "cell", tableId: table.id, recordId: table.rows[2].id, columnId: table.columns[2].id },
      { scope: "column", tableId: table.id, columnId: table.columns[1].id },
      { scope: "cell", tableId: table.id, recordId: table.rows[1].id, columnId: table.columns[1].id },
      { scope: "column", tableId: table.id, columnId: table.columns[0].id },
      { scope: "row", tableId: table.id, recordId: table.rows[0].id },
    ];
    for (const target of targets)
      project = applyOperation(project, annotationOperation(project, target, [project.board.labels[0].id], "done"), actor);
    const exported = annotatedJsonl(project, table, [2, 1], [1]).trim().split("\n").map(line => JSON.parse(line));
    const expected = (indices: number[]) => indices.map(index => ({
      ...project.annotations[targetKey(targets[index])], labels: ["保留"],
    }));
    expect(exported).toEqual([
      { projectId: project.id, tableId: table.id, recordId: table.rows[2].id, data: { text: "C" }, annotations: expected([0, 1, 4]) },
      { projectId: project.id, tableId: table.id, recordId: table.rows[1].id, data: { text: "=2+2" }, annotations: expected([1, 4, 5]) },
    ]);
    expect(annotatedJsonl(project, table, [], [1])).toBe("");
  });
  it("merges offline results against the original revisions and rejects stale conflicts atomically", () => {
    const project = fixture(),
      table = project.tables[0];
    let fork = readProjectBundle(
      projectBundle(newLocalProject(project)),
      "collaborator",
    );
    const target = {
      scope: "row" as const,
      tableId: table.id,
      recordId: table.rows[0].id,
    };
    fork = applyLocalOperations(
      fork,
      [annotationOperation(fork.project, target, [project.board.labels[0].id])],
      "协作者",
    );
    const content = offlineResults(fork);
    expect(mergeOfflineResults(project, content, actor)).toHaveLength(1);
    const changed = applyOperation(
      project,
      annotationOperation(project, target, [project.board.labels[1].id]),
      actor,
    );
    expect(() => mergeOfflineResults(changed, content, actor)).toThrow(
      "该处标注",
    );
  });
  it("retains legitimate empty one-column records", () => {
    expect(parseDelimited('text\n""\n', ",").rows).toEqual([[""]]);
    expect(parseDelimited('text\n""', ",").rows).toEqual([[""]]);
    expect(parseDelimited("text\n\n", ",").rows).toEqual([[""]]);
  });
});

describe("editor acknowledgements", () => {
  it("distinguishes timestamp acknowledgements from content changes", () => {
    const project = fixture();
    const table = project.tables[0];
    const snapshot = editorSnapshot(project, table);
    snapshot.annotations.rows["row-0"] = ["标注"];
    snapshot.annotations.timestamps.rows["row-0"] = { 标注: "2026-12-18T00:00:00.000Z" };
    const acknowledged = structuredClone(snapshot);
    acknowledged.annotations.timestamps.rows["row-0"].标注 = "2026-12-18T00:00:00.010Z";
    expect(sameEditorSnapshot(snapshot, structuredClone(snapshot))).toBe(true);
    expect(sameEditorSnapshot(snapshot, acknowledged)).toBe(false);
    expect(sameEditorContent(snapshot, acknowledged)).toBe(true);
    acknowledged.data.rows[0][1] = "changed remotely";
    expect(sameEditorContent(snapshot, acknowledged)).toBe(false);
  });
  it("detects changes in immutable table data without emitting unchanged replacements", () => {
    const project = fixture();
    const table = project.tables[0];
    const snapshot = structuredClone(editorSnapshot(project, table));
    expect(editorOperations(project, table.id, snapshot, actor)).toEqual([]);
    snapshot.data.rows[1][1] = "edited";
    const operations = editorOperations(project, table.id, snapshot, actor);
    expect(operations).toHaveLength(1);
    expect(operations[0].kind).toBe("table-replace");
    const changed = applyOperation(project, operations[0], actor);
    expect(changed.tables[0].rows[1].values[1]).toBe("edited");
    expect(table.rows[1].values[1]).toBe("=2+2");
  });
});

describe("discussion content references", () => {
  it("preserves snapshots and stable targets through backup, reordering and removal", () => {
    const project = fixture();
    const table = project.tables[0];
    const cell = contentReference(table, "cell", [0], [1]);
    const range = contentReference(table, "range", [0, 2], [1, 2]);
    const references = [
      rowReference(table, table.rows[1].id),
      cell,
      range,
      contentReference(table, "column", [], [1]),
      contentReference(table, "dataset"),
    ];
    expect(range.excerpt).toContain("A");
    expect(range.excerpt).toContain("C");
    expect(range.excerpt).not.toContain("=2+2");
    const annotated = applyOperation(project, {
      id: newId("op"), kind: "message", createdAt: "2026-12-01T00:00:00Z",
      baseVersion: 0, baseRevision: "",
      message: { id: newId("msg"), body: "核对原文", references },
    }, actor);
    const restored = readProjectBundle(projectBundle(newLocalProject(annotated)), actor.id);
    expect(restored.project.messages[0].references).toEqual(references);
    const reordered = {
      ...table,
      version: table.version + 1,
      columns: [table.columns[1], table.columns[0], table.columns[2]],
      rows: [...table.rows].reverse().map(row => ({
        ...row, values: [row.values[1], row.values[0], row.values[2]],
      })),
    };
    reordered.rows[2].values[0] = "updated";
    expect(resolveReference(reordered, cell)).toEqual({
      scope: "cell", rows: [2], columns: [0], missing: false,
    });
    expect(cell.excerpt).toContain("A");
    expect(cell.excerpt).not.toContain("updated");
    expect(resolveReference({ ...reordered, rows: reordered.rows.slice(0, 2) }, cell).missing).toBe(true);
    const removed = applyOperation(annotated, {
      id: newId("op"), kind: "table-remove", tableId: table.id,
      baseVersion: table.version, baseRevision: table.revisionId,
      createdAt: "2026-12-01T00:00:01Z",
    }, actor);
    const archive = readProjectBundle(projectBundle(newLocalProject(removed)), actor.id);
    expect(archive.project.messages[0].references).toEqual(references);
    expect(resolveReference(undefined, cell).missing).toBe(true);
  });
  it("rejects invalid targets and bounds excerpts including long or empty tables", () => {
    const project = fixture();
    const table = project.tables[0];
    const reference = contentReference(table, "cell", [0], [1]);
    const message = {
      id: newId("op"), kind: "message" as const, createdAt: "2026-12-01T00:00:00Z",
      baseVersion: 0, baseRevision: "",
      message: { id: newId("msg"), body: "核对", references: [reference] },
    };
    for (const invalid of [
      { ...reference, recordIds: ["missing_record"] },
      { ...reference, columnIds: [project.tables[1].columns[0].id] },
      { ...reference, scope: "cell", columnIds: [table.columns[0].id, table.columns[1].id] },
    ]) {
      expect(() => applyOperation(project, { ...message, message: { ...message.message, references: [invalid] } } as typeof message, actor)).toThrow();
    }
    table.rows[0].values[1] = "x".repeat(2000);
    const long = contentReference(table, "cell", [0], [1]);
    expect(long.excerpt).toHaveLength(1000);
    expect(long.excerpt.endsWith("…")).toBe(true);
    const empty = createTable("empty.csv", ["text", "source"], [], ",");
    expect(contentReference(empty, "dataset").excerpt).toBe("text · source");
    expect(contentReference(empty, "column", [], [1]).excerpt).toBe("source");
    expect(resolveReference(empty, contentReference(empty, "dataset")).missing).toBe(false);
  });
});

describe("legacy migration", () => {
  it("preserves label timestamps and details without inventing attribution", () => {
    const annotations = makeEmptyAnnotations();
    annotations.rows["row-0"] = ["保留"];
    annotations.timestamps.rows["row-0"] = { 保留: "2024-01-02T03:04:05.000Z" };
    const tags = parseTagExportContent(
      JSON.stringify({
        tags: [
          {
            name: "保留",
            definition: "符合要求",
            include: "有明确证据",
            exclude: "无依据",
            examples: "示例",
            group: "结果",
            color: "#2457ff",
            shortcut: "1",
          },
        ],
      }),
    ).tags;
    const migrated = migrateArchive(
      {
        fileName: "old.csv",
        filePath: null,
        delimiter: ",",
        data: parseDelimited("text\nexample", ","),
        tags,
        annotations,
        layout: makeEmptyLayout(),
        filters: makeEmptyFilters(),
        updatedAt: 0,
      },
      actor.id,
    );
    const annotation = Object.values(migrated.project.annotations)[0];
    expect(annotation.authorId).toBe("unknown");
    expect(Object.values(annotation.timestamps)).toEqual([
      "2024-01-02T03:04:05.000Z",
    ]);
    expect(migrated.project.board.labels[0].examples).toBe("示例");
    expect(migrated.project.board.labels[0].include).toBe("有明确证据");
  });
  it("preserves fork provenance and historical task metadata in backups", async () => {
    const source = fixture();
    const local = readProjectBundle(
      projectBundle(newLocalProject(source)),
      "fork_owner",
    );
    const table = local.project.tables[0];
    const batch = {
      id: "run_legacy",
      tableId: table.id,
      boardVersion: local.project.board.version,
      tableVersion: table.version,
      boardRevision: local.project.board.revisionId,
      annotationRevisions: { [table.rows[0].id]: "" },
      createdAt: "2026-01-02T03:04:05.000Z",
      columnIds: [table.columns[1].id],
      hashes: { [table.rows[0].id]: "legacy-content-hash" },
      suggestions: [
        {
          recordId: table.rows[0].id,
          labelIds: [local.project.board.labels[0].id],
          reason: "历史建议",
          status: "accepted" as const,
          model: "legacy-model",
        },
      ],
    };
    local.aiBatches = [batch];
    await saveProject(local);
    const loaded = (await loadProjects())[0];
    expect(loaded.forkSource).toEqual(source);
    const restored = readProjectBundle(projectBundle(loaded), "new_owner");
    expect(restored.aiBatches).toEqual([batch]);
  });
});
