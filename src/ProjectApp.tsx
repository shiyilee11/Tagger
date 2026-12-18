import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  annotationOperation,
  blankLabel,
  contentReference,
  createProject,
  createTable,
  newId,
  rowReference,
  referenceTarget,
  resolveReference,
  targetKey,
  type DataTable,
  type Operation,
  type ContentReference,
  type Message,
} from "./domain/project";
import {
  editorOperations,
  editorSnapshot,
  type EditorFocus,
  type EditorSelection,
} from "./domain/editor";
import {
  parseTagExportContent,
  mergeAnnotations,
  type WorkspaceSnapshot,
} from "./editorModel";
import {
  applyLocalOperations,
  deleteLocalProject,
  loadProjects,
  migrateLegacyArchives,
  newLocalProject,
  projectActor,
  projectDatabase,
  readProfile,
  saveProfile,
  saveProject,
  type LocalProject,
} from "./services/projectStore";
import {
  joinProject,
  mergeSynchronization,
  operationGroup,
  recoverConnection,
  resolveConflict,
  synchronize,
} from "./services/sync";
import {
  download,
  mergeOfflineResults,
  readProjectBundle,
  safeName,
} from "./services/exchange";
import { importLegacyBundle, readTableFile } from "./services/imports";
import { unzipFiles } from "./zip";
import { Modal } from "./components/Modal";
import { BoardDialog } from "./components/BoardDialog";
import { ExportDialog } from "./components/ExportDialog";
import { ShareDialog } from "./components/ShareDialog";
import { ConflictComparison } from "./components/ConflictComparison";
import { TableActions } from "./components/TableActions";
import { Discussion } from "./components/Discussion";
import { GuideDialog } from "./components/GuideDialog";
import "./ProjectApp.css";

const App = lazy(() => import("./App"));

let initialLoad:
  | Promise<{
      profile: { id: string; name: string };
      records: LocalProject[];
      migration: unknown;
    }>
  | undefined;
function boot() {
  return (initialLoad ??= (async () => {
    const profile = await readProfile();
    await migrateLegacyArchives(profile.id);
    return {
      profile,
      records: await loadProjects(),
      migration: (await projectDatabase.metadata.get("migration-v1"))?.value,
    };
  })());
}
const opFields = () => ({
  id: newId("op"),
  createdAt: new Date().toISOString(),
  baseVersion: 0,
  baseRevision: "",
});
type Panel =
  | "create"
  | "board"
  | "export"
  | "share"
  | "guide"
  | "join"
  | "conflicts"
  | "settings"
  | null;
type DeleteTarget =
  | { kind: "project"; projectId: string; name: string; shared: boolean }
  | { kind: "table"; projectId: string; table: DataTable }
  | { kind: "message"; projectId: string; message: Message };

export default function ProjectApp() {
  const [entered, setEntered] = useState(false);
  const [demoLocal, setDemoLocal] = useState<LocalProject>();
  const demoRef = useRef<LocalProject>();
  const [exportTableId, setExportTableId] = useState<string>();
  const [boardLabelId, setBoardLabelId] = useState<string>();
  const [records, setRecords] = useState<LocalProject[]>([]);
  const recordsRef = useRef(records);
  const [profile, setProfile] = useState({ id: "", name: "项目创建者" });
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const [ready, setReady] = useState(false);
  const [activeId, setActiveId] = useState<string>();
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const [tableId, setTableId] = useState<string>();
  const [panel, setPanel] = useState<Panel>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>();
  const [deleting, setDeleting] = useState(false);
  const [discussion, setDiscussion] = useState(false);
  const [references, setReferences] = useState<ContentReference[]>([]);
  const [selection, setSelection] = useState<EditorSelection>();
  const [focusedSelection, setFocusedSelection] = useState<EditorFocus & { tableId: string }>();
  const [resetKey, setResetKey] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState<Record<string, string>>({});
  const queues = useRef(new Map<string, Promise<void>>());
  const revisions = useRef(new Map<string, number>());
  const inFlight = useRef(new Set<string>());
  const [syncStatus, setSyncStatus] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [nameDraft, setNameDraft] = useState("");
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const [joinLink, setJoinLink] = useState("");
  const [joinName, setJoinName] = useState("");
  const [theme, setTheme] = useState(
    localStorage.getItem("tagger-theme") ?? "light",
  );
  const [railOpen, setRailOpen] = useState(false);
  const [guidePage, setGuidePage] = useState("快速开始");
  const importInput = useRef<HTMLInputElement>(null);
  const tableInput = useRef<HTMLInputElement>(null);
  const cancelDeleteButton = useRef<HTMLButtonElement>(null);
  const current = demoLocal?.id === activeId ? demoLocal : records.find((record) => record.id === activeId);
  const isDemo = !!current && current.id === demoLocal?.id;
  const table = current?.project.tables.find((table) => table.id === tableId);
  const tableView = table && current?.views[table.id];
  const recordIndexes = useMemo(() => new Map(table?.rows.map((row, index) => [row.id, index]) ?? []), [table]);
  const rowStatuses = useMemo(() => {
    const statuses: Record<number, string> = {};
    for (const annotation of Object.values(current?.project.annotations ?? {})) {
      if (annotation.target.tableId !== table?.id || annotation.target.scope !== "row") continue;
      const index = recordIndexes.get(annotation.target.recordId!);
      if (index !== undefined && annotation.status !== "unreviewed") statuses[index] = annotation.status;
    }
    return statuses;
  }, [current?.project.annotations, table, recordIndexes]);
  const completedRows = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const annotation of Object.values(current?.project.annotations ?? {})) {
      if (annotation.target.scope === "row" && annotation.status === "done")
        counts[annotation.target.tableId] = (counts[annotation.target.tableId] ?? 0) + 1;
    }
    return counts;
  }, [current?.project.annotations]);
  const owner =
    !current?.connection || current.connection.member.role === "owner";
  const canEdit = current?.connection?.member.role !== "viewer";
  const getLocal = (id = activeRef.current) => {
    const value = demoRef.current?.id === id ? demoRef.current : recordsRef.current.find((record) => record.id === id);
    if (!value) throw new Error("项目不存在");
    return value;
  };
  const report = (reason: unknown) =>
    setError(reason instanceof Error ? reason.message : String(reason));

  function putLocal(local: LocalProject): Promise<void> {
    if (local.id === demoRef.current?.id) {
      demoRef.current = local;
      setDemoLocal(local);
      return Promise.resolve();
    }
    const next = recordsRef.current.some((record) => record.id === local.id)
      ? recordsRef.current.map((record) =>
          record.id === local.id ? local : record,
        )
      : [local, ...recordsRef.current];
    recordsRef.current = next;
    setRecords(next);
    const revision = (revisions.current.get(local.id) ?? 0) + 1;
    revisions.current.set(local.id, revision);
    setSaving((previous) => ({ ...previous, [local.id]: "正在保存" }));
    const pending = (queues.current.get(local.id) ?? Promise.resolve())
      .catch(() => {})
      .then(() => saveProject(local));
    queues.current.set(local.id, pending);
    void pending.then(
      () => {
        if (revisions.current.get(local.id) === revision)
          setSaving((previous) => ({
            ...previous,
            [local.id]: "已保存到本机",
          }));
      },
      (error) => {
        setSaving((previous) => ({ ...previous, [local.id]: "保存失败" }));
        report(`本地保存失败，请立即导出项目备份。${String(error)}`);
      },
    );
    return pending;
  }
  function commit(operations: Operation[], id = activeRef.current) {
    const local = getLocal(id);
    const next = applyLocalOperations(
      local,
      operations,
      profileRef.current.name,
    );
    void putLocal(next).catch(() => {});
    return next;
  }
  function leaveProject() {
    setActiveId(undefined);
    setEntered(true);
    setDemoLocal(undefined);
    demoRef.current = undefined;
    setPanel(null);
    setError("");
  }
  function openExport(id?: string) {
    setExportTableId(id);
    setPanel("export");
  }
  function openBoard(labelId?: string) {
    setBoardLabelId(labelId);
    setPanel("board");
  }
  function openProject(local: LocalProject) {
    setEntered(true);
    if (demoRef.current?.id !== local.id) {
      demoRef.current = undefined;
      setDemoLocal(undefined);
    }
    setActiveId(local.id);
    setTableId(local.project.tables[0]?.id);
    setSelection(undefined);
    setReferences([]);
    setDiscussion(false);
    setPanel(null);
    setRailOpen(false);
  }
  async function run(action: () => Promise<void>) {
    setError("");
    try {
      await action();
    } catch (error) {
      report(error);
    }
  }
  function requestTableDelete(item: DataTable) {
    setError("");
    setDeleteTarget({ kind: "table", projectId: current!.id, table: item });
  }
  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setError("");
    try {
      const local = getLocal(deleteTarget.projectId);
      if (deleteTarget.kind === "project") {
        await queues.current.get(local.id);
        await deleteLocalProject(local.id);
        const next = recordsRef.current.filter((record) => record.id !== local.id);
        recordsRef.current = next;
        setRecords(next);
      } else if (deleteTarget.kind === "message") {
        const message = deleteTarget.message;
        const next = applyLocalOperations(local, [{ ...opFields(), kind: "message-delete", messageId: message.id, baseVersion: message.version, baseRevision: message.revisionId }], profileRef.current.name);
        await putLocal(next);
      } else {
        const item = deleteTarget.table;
        const next = applyLocalOperations(
          local,
          [{
            ...opFields(),
            kind: "table-remove",
            tableId: item.id,
            baseVersion: item.version,
            baseRevision: item.revisionId,
          }],
          profileRef.current.name,
        );
        await putLocal(next);
      }
      setDeleteTarget(undefined);
    } catch (error) {
      report(error);
    } finally {
      setDeleting(false);
    }
  }
  useEffect(() => {
    let active = true;
    void boot()
      .then(({ records, profile, migration }) => {
        if (!active) return;
        recordsRef.current = records;
        setRecords(records);
        setProfile(profile);
        setReady(true);
        const errors = (migration as { errors?: string[] })?.errors;
        if (errors?.length)
          setError(
            `旧存档有 ${errors.length} 项未迁移，原始存档仍保留：${errors.join("；")}`,
          );
        if (
          location.pathname === "/join" &&
          new URLSearchParams(location.hash.slice(1)).has("invite")
        ) {
          setJoinLink(location.href);
          setPanel("join");
        }
      })
      .catch((error) => {
        report(error);
        setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    localStorage.setItem("tagger-theme", theme);
  }, [theme]);
  useEffect(() => {
    cancelDeleteButton.current?.focus();
  }, [deleteTarget]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function sync(id: string) {
    const snapshot = recordsRef.current.find((record) => record.id === id);
    if (!snapshot?.connection || inFlight.current.has(id)) return;
    if (!navigator.onLine) {
      setSyncStatus((previous) => ({
        ...previous,
        [id]: "离线 · 修改已留在本机",
      }));
      return;
    }
    inFlight.current.add(id);
    setSyncStatus((previous) => ({ ...previous, [id]: "同步中…" }));
    try {
      await queues.current.get(id);
      const result = await synchronize(snapshot);
      const latest = recordsRef.current.find((record) => record.id === id);
      if (!latest || latest.connection?.token !== snapshot.connection.token)
        return;
      const merged = mergeSynchronization(
        latest,
        result,
        profileRef.current.name,
      );
      await putLocal(merged);
      setSyncStatus((previous) => ({
        ...previous,
        [id]: merged.conflicts.length
          ? `${merged.conflicts.length} 项冲突待处理`
          : merged.pending.length
            ? `${merged.pending.length} 项待同步`
            : "已同步",
      }));
    } catch (error) {
      setSyncStatus((previous) => ({
        ...previous,
        [id]:
          error instanceof Error ? error.message : "同步失败 · 本地修改保留",
      }));
    } finally {
      inFlight.current.delete(id);
    }
  }
  const syncRef = useRef(sync);
  syncRef.current = sync;
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible" && activeRef.current)
        void syncRef.current(activeRef.current);
    };
    const timer = setInterval(tick, 5000);
    window.addEventListener("online", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  useEffect(() => {
    if (activeId) void syncRef.current(activeId);
  }, [activeId, current?.connection?.token]);
  useEffect(() => {
    if (!current || table) return;
    const nextId = current.project.tables[0]?.id;
    if (tableId !== nextId) {
      setTableId(nextId);
      setSelection(undefined);
    }
  }, [current?.project.tables, tableId]);
  useEffect(() => {
    if (!current?.connection || !current.pending.length) return;
    const timer = setTimeout(() => void syncRef.current(current.id), 800);
    return () => clearTimeout(timer);
  }, [activeId, current?.pending.length]);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (
        [...revisions.current.keys()].some(
          (id) => saving[id] === "正在保存" || saving[id] === "保存失败",
        )
      ) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [saving]);

  function updateEditor(
    snapshot: WorkspaceSnapshot,
    id: string,
    tableId: string,
  ) {
    const local = getLocal(id);
    const operations = editorOperations(
      local.project,
      tableId,
      snapshot,
      projectActor(local, profileRef.current.name),
    );
    const view = { layout: snapshot.layout, filters: snapshot.filters };
    if (
      !operations.length &&
      JSON.stringify(local.views[tableId]) === JSON.stringify(view)
    )
      return;
    const next = applyLocalOperations(
      local,
      operations,
      profileRef.current.name,
    );
    void putLocal({
      ...next,
      views: { ...local.views, [tableId]: view },
    }).catch(() => {});
  }
  const snapshot = useMemo(
    () =>
      current && table
        ? editorSnapshot(current.project, table, tableView)
        : undefined,
    [current?.project.board, current?.project.annotations, table, tableView],
  );
  function addReference(reference: ContentReference) {
    const key = (item: ContentReference) => {
      const target = referenceTarget(item);
      return JSON.stringify([item.tableId, target.scope, target.recordIds, target.columnIds]);
    };
    const index = references.findIndex((item) => key(item) === key(reference));
    if (index < 0 && references.length >= 10) throw new Error("一条消息最多引用 10 处内容");
    setReferences(index < 0
      ? [...references, reference]
      : references.map((item, position) => position === index ? reference : item));
    setDiscussion(true);
  }
  function quote(scope: "selection" | "dataset") {
    const table = getLocal().project.tables.find((item) => item.id === tableId);
    if (!table) throw new Error("请先打开表格");
    if (scope === "dataset") {
      addReference(contentReference(table, "dataset"));
    } else {
      if (!selection || selection.scope === "dataset") throw new Error("请先选择要引用的内容");
      addReference(contentReference(table, selection.scope, selection.rows, selection.columns));
    }
  }
  function focus(reference: ContentReference) {
    const local = getLocal();
    const table = local.project.tables.find(
      (table) => table.id === reference.tableId,
    );
    const target = resolveReference(table, reference);
    if (!table || target.missing) {
      setNotice("原内容已移除，引用摘要仍保留在讨论中");
      return;
    }
    setTableId(table.id);
    if (table.id !== tableId) setSelection(undefined);
    setFocusedSelection({ ...target, tableId: table.id, sequence: Date.now(), reveal: true });
  }
  function nextRow(afterRow = selection?.rows[0] ?? -1) {
    const local = getLocal();
    const activeTable = local.project.tables.find(
      (table) => table.id === tableId,
    );
    if (!activeTable) return;
    const candidates =
      selection?.visibleRows ?? activeTable.rows.map((_, index) => index);
    const order = [
      ...candidates.filter((index) => index > afterRow),
      ...candidates.filter((index) => index <= afterRow),
    ];
    const index = order.find(
      (index) =>
        local.project.annotations[
          targetKey({
            tableId: activeTable.id,
            recordId: activeTable.rows[index].id,
            scope: "row",
          })
        ]?.status !== "done",
    );
    if (index === undefined) {
      setNotice("当前筛选范围内的行已全部复核");
      return;
    }
    setFocusedSelection({ tableId: activeTable.id, scope: "row", rows: [index], columns: [], sequence: Date.now() });
  }
  function reviewRow(row: number, status: "done" | "review", advance = false) {
    try {
      const local = getLocal();
      const activeTable = local.project.tables.find(item => item.id === tableId);
      if (!activeTable?.rows[row]) return;
      const target = { tableId: activeTable.id, recordId: activeTable.rows[row].id, scope: "row" as const };
      commit([annotationOperation(local.project, target, local.project.annotations[targetKey(target)]?.labelIds ?? [], status)]);
      if (advance) nextRow(row);
    } catch (error) {
      report(error);
    }
  }
  async function importTables(files: File[]) {
    if (!files.length) return;
    if (current && !owner) throw new Error("只有创建者可以导入表格");
    const destinationId = activeRef.current;
    setBusy("正在读取表格…");
    try {
      const tables = [];
      for (const file of files) {
        if (!/\.(csv|tsv)$/i.test(file.name))
          throw new Error("请选择 CSV 或 TSV 文件");
        const data = await readTableFile(file, (percent) =>
          setBusy(`${file.name} · ${percent}%`),
        );
        tables.push(
          createTable(
            file.name,
            data.headers,
            data.rows,
            file.name.toLowerCase().endsWith(".tsv") ? "\t" : ",",
          ),
        );
      }
      let local = destinationId
        ? getLocal(destinationId)
        : newLocalProject(
            createProject(
              files[0].name.replace(/\.(csv|tsv)$/i, ""),
              profileRef.current.id,
            ),
          );
      local = applyLocalOperations(
        local,
        tables.map((table) => ({ ...opFields(), kind: "table-add", table })),
        profileRef.current.name,
      );
      await putLocal(local);
      if (!destinationId) openProject(local);
      else if (activeRef.current === destinationId) setTableId(tables[0].id);
      setNotice(`已导入 ${tables.length} 张表`);
    } finally {
      setBusy("");
    }
  }
  async function importPackage(file: File) {
    setBusy("正在恢复…");
    try {
      if (/\.(csv|tsv)$/i.test(file.name)) {
        await importTables([file]);
        return;
      }
      if (file.name.toLowerCase().endsWith(".zip")) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const entries = unzipFiles(bytes);
        const local = entries.some((entry) => entry.name === "manifest.json")
          ? readProjectBundle(bytes, profileRef.current.id)
          : importLegacyBundle(
              bytes,
              profileRef.current.id,
              file.name.replace(/\.zip$/i, ""),
            );
        await putLocal(local);
        openProject(local);
        setNotice("已导入项目副本");
      } else {
        const content = await file.text(),
          input = JSON.parse(content);
        if (input.schema === "tagger.connection/v1") {
          if (
            recordsRef.current.find((record) => record.id === input.projectId)
              ?.pending.length
          )
            throw new Error(
              "本机项目还有待同步修改，请先导出备份并处理后再恢复连接",
            );
          const local = await recoverConnection(input);
          await putLocal(local);
          openProject(local);
        } else if (input.schema === "tagger.results/v1") {
          const local = getLocal();
          const operations = mergeOfflineResults(
            local.project,
            content,
            projectActor(local, profileRef.current.name),
          );
          commit(operations);
          setNotice(`已合并 ${operations.length} 项离线标注`);
        } else if (
          input.schema === "tagger.tags/v1" ||
          input.tags ||
          input.tag_definitions
        ) {
          const local = getLocal();
          if (local.connection && local.connection.member.role !== "owner")
            throw new Error("合并旧格式标注需要由创建者完成");
          const activeTable = local.project.tables.find(
            (item) => item.id === tableId,
          );
          if (!activeTable) throw new Error("请先打开这份标签对应的表");
          const parsed = parseTagExportContent(content);
          if (
            parsed.hasAnnotations &&
            !confirm(
              `将这份标签按原始行号合并到「${activeTable.name}」。请确认对应的是同一份、相同行顺序的数据。已有标签不会清空。`,
            )
          )
            return;
          const state = editorSnapshot(
            local.project,
            activeTable,
            local.views[activeTable.id],
          );
          for (const [name, tag] of Object.entries(parsed.tags))
            state.tags[name] = {
              ...state.tags[name],
              ...tag,
              id: state.tags[name]?.id ?? tag.id,
            };
          if (parsed.hasAnnotations)
            state.annotations = mergeAnnotations(
              state.annotations,
              parsed.annotations,
              state.data,
              state.tags,
            );
          if (parsed.hasLayout) state.layout = parsed.layout;
          updateEditor(state, local.id, activeTable.id);
          await queues.current.get(local.id);
          setNotice("标签与标注已合并到当前表");
        } else
          throw new Error(
            "请选择项目 ZIP、连接备份、标签 JSON 或离线结果 JSON",
          );
      }
    } finally {
      setBusy("");
    }
  }
  async function demo() {
    const project = createProject("产品反馈 · 示例项目", profileRef.current.id);
    project.board.instructions =
      "阅读反馈原文，判断用户态度。先选整行，再选择标签。信息不足时标为「待确认」，并引用该行说明原因。";
    project.board.labels = [
      {
        ...blankLabel("正向", 0),
        definition: "用户明确表达满意或认可。",
        include: "称赞效果、认可体验、愿意推荐。",
        exclude: "仅描述事实，没有表达态度。",
        examples: "正例：导出很方便，节省了很多时间。",
        group: "态度",
      },
      {
        ...blankLabel("负向", 1),
        definition: "用户遇到问题或表达不满。",
        include: "操作失败、使用困难、明确批评。",
        exclude: "单纯提出新想法，未否定现状。",
        examples: "正例：筛选以后不知道选中了哪些行。",
        group: "态度",
      },
      {
        ...blankLabel("待确认", 2),
        definition: "信息不足，需要补充上下文。",
        examples: "例：这个还行吧……（语气不明确）",
        group: "态度",
      },
    ];
    project.board.exclusiveGroups = ["态度"];
    project.tables = [
      createTable(
        "用户反馈.csv",
        ["编号", "反馈原文", "渠道"],
        [
          ["001", "新的导出功能很方便，节省了不少时间。", "访谈"],
          ["002", "筛选之后看不出哪些行被选中了，希望能明确显示范围。", "问卷"],
          ["003", "这个还行吧……需要再试试。", "访谈"],
          ["004", "如果能引用一行和同事讨论，就不用来回发截图了。", "工单"],
          ["005", "标签写了清楚的正例和反例，新同事也能快速上手。", "访谈"],
        ],
        ",",
      ),
      createTable(
        "补充访谈.tsv",
        ["编号", "上下文", "备注"],
        [
          [
            "I01",
            "用户希望多张表共用标注规范，邀请成员后仍由创建者维护标签。",
            "协作需求",
          ],
          [
            "I02",
            "标注时遇到无法确定的记录，需要保留判断依据供同事复核。",
            "复核需求",
          ],
        ],
        "\t",
      ),
    ];
    const local = newLocalProject(project);
    demoRef.current = local;
    setDemoLocal(local);
    openProject(local);
    setNotice("");
  }
  const unread =
    current?.project.messages.filter(
      (message) =>
        message.createdAt > current.lastReadAt &&
        message.authorId !== projectActor(current, profile.name).id,
    ).length ?? 0;
  useEffect(() => {
    if (
      discussion &&
      current &&
      current.project.messages.some(
        (message) => message.createdAt > current.lastReadAt,
      )
    )
      void putLocal({
        ...getLocal(current.id),
        lastReadAt: new Date().toISOString(),
      }).catch(() => {});
  }, [discussion, current?.project.messages]);

  return (
    <div className={`project-shell theme-${theme}`}>
      <input
        ref={tableInput}
        type="file"
        className="visually-hidden"
        data-testid="table-import"
        accept=".csv,.tsv"
        multiple
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void run(() => importTables(files));
        }}
      />
      <input
        ref={importInput}
        type="file"
        className="visually-hidden"
        data-testid="project-import"
        accept=".zip,.json,.csv,.tsv"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void run(() => importPackage(file));
        }}
      />
      <header className="project-header">
        <button
          className="project-brand"
          onClick={() => {
            if (current) leaveProject();
            else { setEntered(false); setPanel(null); }
          }}
          aria-label="返回项目首页"
        >
          <img src="/tagger-icon.svg" alt="" />
          <strong>Tagger</strong>
        </button>
        {current && (
          <div className="project-breadcrumb">
            <span>/</span>
            <strong>{current.project.name}</strong>
            <span
              className={`mode-badge ${current.connection ? "shared" : ""}`}
            >
              {isDemo ? "临时示范" : current.connection ? canEdit ? "协作项目" : "只读成员" : "本地项目"}
            </span>
          </div>
        )}
        <nav className="project-top-actions">
          <button className="p-button subtle" onClick={() => { setGuidePage("快速开始"); setPanel("guide"); }}>
            指南
          </button>
          <button
            className="p-icon"
            aria-label="切换主题"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? "☀" : "☾"}
          </button>
        </nav>
      </header>
      {error && (
        <div className="project-error" role="alert">
          <span>{error}</span>
          <button className="p-text" onClick={() => setError("")}>
            关闭
          </button>
        </div>
      )}
      {!ready ? (
        <main className="p-empty">正在读取本地项目…</main>
      ) : !current && !entered ? (
        <main className="project-welcome">
          <img src="/tagger-icon.svg" alt="Tagger" />
          <h1>Tagger</h1>
          <div>
            <button className="p-button primary" onClick={() => setEntered(true)}>进入标注</button>
            <button className="p-button" onClick={() => void run(demo)}>示范项目</button>
          </div>
        </main>
      ) : !current ? (
        <main className="project-home">
          <div className="home-toolbar">
            <h2>
              我的项目 <span>{records.length}</span>
            </h2>
            <div>
              <button
                className="p-button primary"
                onClick={() => {
                  setNameDraft("");
                  setPanel("create");
                }}
              >
                ＋ 创建项目
              </button>
              <button
                className="p-button"
                onClick={() => importInput.current?.click()}
              >
                导入项目
              </button>
              <button className="p-button" onClick={() => setPanel("join")}>
                加入项目
              </button>
            </div>
          </div>
          {!records.length ? (
            <div className="home-empty">
              暂无项目
            </div>
          ) : (
            <div className="project-cards">
              {records.map((local) => {
                const total = local.project.tables.reduce(
                  (sum, table) => sum + table.rows.length,
                  0,
                );
                const done = Object.values(local.project.annotations).filter(
                  (annotation) =>
                    annotation.target.scope === "row" &&
                    annotation.status === "done",
                ).length;
                return (
                  <article className="project-card" key={local.id}>
                    <button
                      className="project-card-open"
                      onClick={() => openProject(local)}
                    >
                      <div className="card-kicker">
                        <span>
                          {local.connection ? "共享协作" : "本地项目"}
                        </span>
                      </div>
                      <h3>{local.project.name}</h3>
                      {local.project.description && (
                        <p>{local.project.description}</p>
                      )}
                      <div className="card-stats">
                        <span>{local.project.tables.length} 张表</span>
                        <span>{total} 行</span>
                        <span>{local.project.board.labels.length} 个标签</span>
                      </div>
                      <progress max={Math.max(total, 1)} value={done} />
                      <footer>
                        <span>{done} 行已复核</span>
                        <time>
                          {new Date(
                            local.project.updatedAt,
                          ).toLocaleDateString()}
                        </time>
                      </footer>
                    </button>
                    <button
                      className="project-delete"
                      aria-label={`删除${local.connection ? "本机副本" : "项目"}：${local.project.name}`}
                      title={local.connection ? "删除本机副本" : "删除项目"}
                      onClick={() => {
                        setError("");
                        setDeleteTarget({
                          kind: "project",
                          projectId: local.id,
                          name: local.project.name,
                          shared: !!local.connection,
                        });
                      }}
                    >
                      ×
                    </button>
                  </article>
                );
              })}
            </div>
          )}
          <footer className="home-footer">
            <label>
              显示名称
              <input
                aria-label="我的显示名称"
                value={profile.name}
                maxLength={80}
                onChange={(event) => {
                  const next = { ...profile, name: event.target.value };
                  setProfile(next);
                  void saveProfile(next).catch(report);
                }}
              />
            </label>
            <button className="p-text" onClick={() => void run(demo)}>
              示范项目
            </button>
          </footer>
        </main>
      ) : (
        <>
          <div className="project-commandbar">
            <div className="command-status">
              <button
                className="p-icon rail-toggle"
                aria-label="展开项目表列表"
                onClick={() => setRailOpen(!railOpen)}
              >
                ☰
              </button>
              <span className="status-dot" />
              <span>{isDemo ? "临时体验 · 退出即清除" : saving[current.id] ?? "已保存到本机"}</span>
              {current.connection && (
                <button
                  className="sync-button"
                  onClick={() => void sync(current.id)}
                  title="立即同步"
                >
                  {syncStatus[current.id] ?? "等待同步"}
                  {current.pending.length
                    ? ` · ${current.pending.length} 项待提交`
                    : ""}
                </button>
              )}
              {current.conflicts.length > 0 && (
                <button
                  className="p-button danger"
                  onClick={() => setPanel("conflicts")}
                >
                  处理冲突 ({current.conflicts.length})
                </button>
              )}
            </div>
            <div className="command-actions">
              <button className="p-button" onClick={() => openBoard()}>
                标注台
              </button>
              <button
                className={`p-button ${discussion ? "selected" : ""}`}
                onClick={() => setDiscussion(!discussion)}
              >
                讨论{unread ? ` · ${unread}` : ""}
              </button>
              <button className="p-button" onClick={() => openExport()}>
                导出项目
              </button>
              {!isDemo && <button
                className="p-button"
                onClick={() => setPanel("share")}
              >
                {current.connection ? "共享与成员" : "分享协作"}
              </button>}
            </div>
          </div>
          <div className="project-workspace">
            <aside
              className={`project-rail ${railOpen ? "open" : ""}`}
              aria-label="项目表列表"
            >
              <div className="rail-heading">
                <span>项目数据</span>
                <small>{current.project.tables.length} 张表</small>
              </div>
              <nav>
                {current.project.tables.map((item) => {
                  const done = completedRows[item.id] ?? 0;
                  return (
                    <div className="project-table-item" key={item.id}>
                      <button
                        className={`project-table-open ${tableId === item.id ? "active" : ""}`}
                        onClick={() => {
                          setTableId(item.id);
                          setSelection(undefined);
                          setRailOpen(false);
                        }}
                      >
                        <span className="table-symbol">▦</span>
                        <span>
                          <strong>{item.name}</strong>
                          <small>
                            {done} / {item.rows.length} 行已复核
                          </small>
                        </span>
                      </button>
                      <TableActions name={item.name} onExport={() => openExport(item.id)} onDelete={owner ? () => requestTableDelete(item) : undefined} />
                    </div>
                  );
                })}
              </nav>
              {owner && (
                <button
                  className="p-button add-table"
                  onClick={() => tableInput.current?.click()}
                  disabled={!!busy}
                >
                  ＋ 导入表格
                </button>
              )}
              <div className="rail-bottom">
                {current.project.description && (
                  <p>{current.project.description}</p>
                )}
                <small>
                  {owner
                    ? "创建者"
                    : `${canEdit ? "可编辑" : "只读"} · ${current.connection?.member.name}`}
                </small>
                {owner && (
                  <button
                    className="p-text"
                    onClick={() => {
                      setNameDraft(current.project.name);
                      setDescriptionDraft(current.project.description);
                      setPanel("settings");
                    }}
                  >
                    项目设置
                  </button>
                )}
                <button
                  className="p-text"
                  onClick={() => importInput.current?.click()}
                  disabled={!canEdit}
                >
                  导入备份 / 标注结果
                </button>
              </div>
            </aside>
            <div className="project-editor">
              {table && snapshot ? (
                <Suspense
                  fallback={<div className="p-empty">正在打开标注台…</div>}
                >
                  <App
                    key={table.id}
                    projectEditor={{
                      tableId: table.id,
                      name: table.name,
                      delimiter: table.delimiter,
                      state: snapshot,
                      owner,
                      canEdit,
                      temporary: isDemo,
                      resetKey,
                      instructions: current.project.board.instructions,
                      exclusiveGroups: current.project.board.exclusiveGroups,
                      rowStatuses,
                      onReview: (row) => reviewRow(row, "review"),
                      onChange: (state) => {
                        try {
                          updateEditor(state, current.id, table.id);
                        } catch (error) {
                          report(error);
                          setResetKey((key) => key + 1);
                        }
                      },
                      onSave: async (state) => {
                        updateEditor(state, current.id, table.id);
                        await queues.current.get(current.id);
                      },
                      onSelection: setSelection,
                      onReference: (row) => {
                        try {
                          addReference(rowReference(table, table.rows[row].id));
                        } catch (error) {
                          report(error);
                        }
                      },
                      onEditBoard: openBoard,
                      onBack: leaveProject,
                      onExport: () => openExport(table.id),
                      onNext: nextRow,
                      onDone: (row) => reviewRow(row, "done"),
                      onDoneNext: (row) => reviewRow(row, "done", true),
                      onGuide: () => { setGuidePage("标注与复核"); setPanel("guide"); },
                      focusedSelection:
                        focusedSelection?.tableId === table.id
                          ? focusedSelection
                          : undefined,
                    }}
                  />
                </Suspense>
              ) : (
                <div className="workspace-empty">
                  {current.project.board.instructions && <section className="project-instructions"><h3>项目标注指引</h3><p>{current.project.board.instructions}</p></section>}
                  <p>暂无表格</p>
                  {owner && (
                    <div>
                      <button
                        className="p-button primary"
                        disabled={!!busy}
                        onClick={() => tableInput.current?.click()}
                      >
                        导入 CSV / TSV
                      </button>
                      <button
                        className="p-button"
                        onClick={() => openBoard()}
                      >
                        配置标注台
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
            {discussion && (
              <Discussion
                project={current.project}
                canEdit={canEdit}
                onDelete={owner ? message => setDeleteTarget({ kind: "message", projectId: current.id, message }) : undefined}
                references={references}
                onReferences={setReferences}
                canQuoteSelection={!!table && !!selection && (selection.rows.length > 0 || selection.columns.length > 0)}
                canQuoteTable={!!table}
                onQuote={quote}
                onFocus={focus}
                onClose={() => setDiscussion(false)}
                onSend={(body, replyTo) => {
                  commit([
                    {
                      ...opFields(),
                      kind: "message",
                      message: {
                        id: newId("message"),
                        body,
                        references,
                        ...(replyTo ? { replyTo } : {}),
                      },
                    },
                  ]);
                  setReferences([]);
                }}
              />
            )}
          </div>
        </>
      )}
      {busy && (
        <div className="busy-indicator" role="status">
          {busy}
        </div>
      )}
      {notice && (
        <div className="project-toast" role="status">
          {notice}
        </div>
      )}
      {panel === "create" && (
        <Modal title="创建项目" onClose={() => setPanel(null)}>
          {error && (
            <p className="p-error" role="alert">
              {error}
            </p>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const local = newLocalProject(
                  createProject(nameDraft, profile.id),
                );
                await putLocal(local);
                openProject(local);
              });
            }}
          >
            <label className="p-field">
              项目名称
              <input
                autoFocus
                required
                maxLength={160}
                value={nameDraft}
                onChange={(event) => setNameDraft(event.target.value)}
              />
            </label>
            <div className="dialog-actions">
              <span className="spacer" />
              <button className="p-button primary" disabled={!nameDraft.trim()}>
                创建
              </button>
            </div>
          </form>
        </Modal>
      )}
      {panel === "settings" && current && (
        <Modal title="项目设置" onClose={() => setPanel(null)}>
          {error && (
            <p className="p-error" role="alert">
              {error}
            </p>
          )}
          <label className="p-field">
            项目名称
            <input
              value={nameDraft}
              onChange={(event) => setNameDraft(event.target.value)}
            />
          </label>
          <label className="p-field">
            项目说明
            <textarea
              rows={3}
              value={descriptionDraft}
              onChange={(event) => setDescriptionDraft(event.target.value)}
            />
          </label>
          <button
            className="p-button primary"
            onClick={() => {
              try {
                const local = getLocal();
                commit([
                  {
                    ...opFields(),
                    kind: "project",
                    baseVersion: local.project.version,
                    baseRevision: local.project.revisionId,
                    name: nameDraft,
                    description: descriptionDraft,
                  },
                ]);
                setPanel(null);
              } catch (error) {
                report(error);
              }
            }}
          >
            保存项目信息
          </button>
          <h3>表格管理</h3>
          {current.project.tables.map((item) => (
            <div className="table-management" key={item.id}>
              <span>{item.name}</span>
              <button
                className="p-button danger"
                onClick={() => requestTableDelete(item)}
              >
                删除表格
              </button>
            </div>
          ))}
        </Modal>
      )}
      {deleteTarget && (
        <Modal
          title={deleteTarget.kind === "message" ? "删除讨论" : deleteTarget.kind === "table" ? "删除表格" : deleteTarget.shared ? "删除本机副本" : "删除项目"}
          onClose={() => { if (!deleting) setDeleteTarget(undefined); }}
        >
          <p className="delete-question">
            {deleteTarget.kind === "message" ? "确定删除这条讨论吗？" : `确定删除「${deleteTarget.kind === "table" ? deleteTarget.table.name : deleteTarget.name}」吗？`}
          </p>
          <p className="delete-detail">
            {deleteTarget.kind === "message" ? "删除后所有成员都将看不到这条消息，后续回复保留。" : deleteTarget.kind === "table"
              ? "该表及其标注将被删除，讨论引用保留。"
              : deleteTarget.shared
                ? "仅删除本机副本，共享项目仍会保留。"
                : "项目中的表格、标注和讨论将一并删除。"}
          </p>
          {error && <p className="p-error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <span className="spacer" />
            <button
              ref={cancelDeleteButton}
              className="p-button"
              disabled={deleting}
              onClick={() => setDeleteTarget(undefined)}
            >
              取消
            </button>
            <button
              className="p-button danger"
              disabled={deleting}
              onClick={() => void confirmDelete()}
            >
              {deleting ? "正在删除…" : "删除"}
            </button>
          </div>
        </Modal>
      )}
      {panel === "join" && (
        <Modal title="通过邀请链接加入" onClose={() => setPanel(null)}>
          {error && (
            <p className="p-error" role="alert">
              {error}
            </p>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                setBusy("正在加入项目…");
                try {
                  const url = new URL(joinLink);
                  const token = new URLSearchParams(url.hash.slice(1)).get(
                    "invite",
                  );
                  if (!token) throw new Error("链接缺少邀请信息");
                  const joined = await joinProject(
                    url.origin,
                    token,
                    joinName.trim() || profile.name,
                  );
                  const existing = recordsRef.current.find(
                    (record) => record.id === joined.id,
                  );
                  if (existing?.connection) {
                    openProject(existing);
                    setNotice("已打开本机已有的项目连接");
                  } else {
                    await putLocal(joined);
                    openProject(joined);
                  }
                  history.replaceState(null, "", "/");
                } finally {
                  setBusy("");
                }
              });
            }}
          >
            <label className="p-field">
              邀请链接
              <textarea
                required
                rows={3}
                value={joinLink}
                onChange={(event) => setJoinLink(event.target.value)}
              />
            </label>
            <label className="p-field">
              显示名称
              <input
                required
                maxLength={80}
                value={joinName}
                onChange={(event) => setJoinName(event.target.value)}
              />
            </label>
            <button className="p-button primary" disabled={!!busy}>
              加入项目
            </button>
          </form>
        </Modal>
      )}
      {panel === "board" && current && (
        <BoardDialog
          board={current.project.board}
          owner={owner}
          initialLabelId={boardLabelId}
          onClose={() => setPanel(null)}
          onSave={(board) => {
            commit([
              {
                ...opFields(),
                kind: "board",
                board,
                baseVersion: board.version,
                baseRevision: board.revisionId,
              },
            ]);
            setPanel(null);
          }}
        />
      )}
      {panel === "export" && current && (
        <ExportDialog
          local={current}
          tableId={exportTableId}
          selection={exportTableId === tableId ? selection : undefined}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "share" && current && !isDemo && (
        <ShareDialog
          local={current}
          name={profile.name}
          onPublished={putLocal}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "guide" && (
        <GuideDialog
          initialPage={guidePage}
          onClose={() => setPanel(null)}
          onDemo={() => void run(demo)}
        />
      )}
      {panel === "conflicts" && current && (
        <Modal title="比较并处理同步冲突" onClose={() => setPanel(null)} wide>
          {error && (
            <p className="p-error" role="alert">
              {error}
            </p>
          )}
          {current.conflicts
            .filter(
              (item, index, items) =>
                items.findIndex(
                  (other) =>
                    operationGroup(other.operation) ===
                    operationGroup(item.operation),
                ) === index,
            )
            .map((conflict) => {
              const same = current.pending.filter(
                (operation) =>
                  operationGroup(operation) ===
                  operationGroup(conflict.operation),
              );
              const candidate = same[same.length - 1] ?? conflict.operation;
              return (
                <article className="conflict-item" key={conflict.operation.id}>
                  <p className="p-error">{conflict.message}</p>
                  <ConflictComparison
                    operation={candidate}
                    project={current.base ?? current.project}
                  />
                  <div className="dialog-actions">
                    <button
                      className="p-button"
                      onClick={() =>
                        void run(async () => {
                          await putLocal(
                            resolveConflict(
                              getLocal(),
                              conflict.operation.id,
                              "shared",
                              profile.name,
                            ),
                          );
                        })
                      }
                    >
                      采用共享版本
                    </button>
                    <button
                      className="p-button primary"
                      disabled={!canEdit}
                      onClick={() =>
                        void run(async () => {
                          await putLocal(
                            resolveConflict(
                              getLocal(),
                              conflict.operation.id,
                              "local",
                              profile.name,
                            ),
                          );
                        })
                      }
                    >
                      以本地内容重新提交
                    </button>
                    <button
                      className="p-button"
                      onClick={() =>
                        void run(async () => {
                          await download(
                            `${safeName(current.project.name)}.pending.json`,
                            JSON.stringify(current.pending, null, 2),
                          );
                        })
                      }
                    >
                      备份待提交修改
                    </button>
                  </div>
                </article>
              );
            })}
          {!current.conflicts.length && (
            <p className="p-success">冲突已处理，等待下一次同步。</p>
          )}
        </Modal>
      )}
    </div>
  );
}
