import Dexie, { type Table } from "dexie";
import type { LegacyAiBatch } from "../domain/legacyAiTasks";
import type { ArchiveSlot } from "../editorModel";
import { migrateArchive, type TableView } from "../domain/editor";
import { applyOperation, newId, parseProject } from "../domain/project";
import type { Actor, DataTable, Operation, Project } from "../domain/project";

export interface Connection {
  url: string;
  token: string;
  member: Actor;
  cursor: number;
}
export interface Conflict {
  operation: Operation;
  message: string;
}
export interface LocalProject {
  id: string;
  project: Project;
  base?: Project;
  forkSource?: Project;
  connection?: Connection;
  pending: Operation[];
  conflicts: Conflict[];
  views: Record<string, TableView>;
  lastReadAt: string;
  aiBatches: LegacyAiBatch[];
}
interface StoredProject extends LocalProject {
  tableIds: string[];
  baseTableIds: string[];
  forkTableIds?: string[];
}
interface StoredTable {
  key: string;
  projectId: string;
  table: DataTable;
}

class ProjectDatabase extends Dexie {
  projects!: Table<StoredProject, string>;
  tableData!: Table<StoredTable, string>;
  metadata!: Table<{ key: string; value: unknown }, string>;
  constructor() {
    super("tagger-projects-v1");
    this.version(1).stores({
      projects: "id",
      tableData: "key,projectId",
      metadata: "key",
    });
  }
}
export const projectDatabase = new ProjectDatabase();
const tableCache = new Map<string, DataTable>();

export function newLocalProject(
  project: Project,
  views: Record<string, TableView> = {},
): LocalProject {
  return {
    id: project.id,
    project,
    pending: [],
    conflicts: [],
    views,
    lastReadAt: "",
    aiBatches: [],
  };
}

export async function saveProject(record: LocalProject) {
  const writes: StoredTable[] = [];
  const keys: string[] = [];
  for (const [kind, tables] of [
    ["local", record.project.tables],
    ["base", record.base?.tables ?? []],
    ["fork", record.forkSource?.tables ?? []],
  ] as const) {
    for (const table of tables) {
      const key = `${record.id}:${kind}:${table.id}`;
      keys.push(key);
      if (tableCache.get(key) !== table)
        writes.push({ key, projectId: record.id, table });
    }
  }
  let removedKeys: string[] = [];
  await projectDatabase.transaction(
    "rw",
    projectDatabase.projects,
    projectDatabase.tableData,
    async () => {
      const oldKeys = await projectDatabase.tableData
        .where("projectId")
        .equals(record.id)
        .primaryKeys();
      removedKeys = oldKeys.filter((key) => !keys.includes(key));
      if (removedKeys.length)
        await projectDatabase.tableData.bulkDelete(removedKeys);
      if (writes.length) await projectDatabase.tableData.bulkPut(writes);
      await projectDatabase.projects.put({
        ...record,
        project: { ...record.project, tables: [] },
        ...(record.base ? { base: { ...record.base, tables: [] } } : {}),
        ...(record.forkSource
          ? { forkSource: { ...record.forkSource, tables: [] } }
          : {}),
        tableIds: record.project.tables.map((table) => table.id),
        baseTableIds: record.base?.tables.map((table) => table.id) ?? [],
        forkTableIds: record.forkSource?.tables.map((table) => table.id) ?? [],
      });
    },
  );
  for (const key of removedKeys) tableCache.delete(key);
  for (const write of writes) tableCache.set(write.key, write.table);
}

export async function loadProjects(): Promise<LocalProject[]> {
  const records = await projectDatabase.projects.toArray();
  return Promise.all(
    records.map(async (record) => {
      const storedTables = await projectDatabase.tableData
        .where("projectId")
        .equals(record.id)
        .toArray();
      const byKey = new Map(storedTables.map((item) => [item.key, item.table]));
      const hydrate = (kind: string, ids: string[]) =>
        ids.map((id) => {
          const key = `${record.id}:${kind}:${id}`;
          const table = byKey.get(key);
          if (!table)
            throw new Error(
              `项目“${record.project.name}”缺少表数据，请从备份恢复`,
            );
          tableCache.set(key, table);
          return table;
        });
      const { tableIds, baseTableIds, forkTableIds, ...local } = record;
      local.project = parseProject({
        ...record.project,
        tables: hydrate("local", tableIds),
      });
      if (record.base)
        local.base = parseProject({
          ...record.base,
          tables: hydrate("base", baseTableIds),
        });
      if (record.forkSource)
        local.forkSource = parseProject({
          ...record.forkSource,
          tables: forkTableIds
            ? hydrate("fork", forkTableIds)
            : record.forkSource.tables,
        });
      return local;
    }),
  );
}

export async function deleteLocalProject(id: string) {
  await projectDatabase.transaction(
    "rw",
    projectDatabase.projects,
    projectDatabase.tableData,
    async () => {
      await projectDatabase.projects.delete(id);
      await projectDatabase.tableData.where("projectId").equals(id).delete();
    },
  );
  for (const key of tableCache.keys())
    if (key.startsWith(`${id}:`)) tableCache.delete(key);
}

export async function readProfile(): Promise<{ id: string; name: string }> {
  const existing = await projectDatabase.metadata.get("profile");
  if (existing) return existing.value as { id: string; name: string };
  const profile = { id: newId("person"), name: "项目创建者" };
  await projectDatabase.metadata.put({ key: "profile", value: profile });
  return profile;
}
export async function saveProfile(profile: { id: string; name: string }) {
  await projectDatabase.metadata.put({ key: "profile", value: profile });
}

export function projectActor(local: LocalProject, name: string): Actor {
  return (
    local.connection?.member ?? {
      id: local.project.ownerId,
      name,
      role: "owner",
    }
  );
}

export function applyLocalOperations(
  local: LocalProject,
  operations: Operation[],
  name: string,
): LocalProject {
  let project = local.project;
  const actor = projectActor(local, name);
  for (const operation of operations)
    project = applyOperation(project, operation, actor, operation.createdAt);
  return {
    ...local,
    project,
    pending: local.connection
      ? [...local.pending, ...operations]
      : local.pending,
  };
}

async function readLegacyIndexedArchives() {
  return new Promise<unknown>((resolve, reject) => {
    const request = indexedDB.open("tagger-storage-v1", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("archives")) {
        db.close();
        resolve(null);
        return;
      }
      const read = db
        .transaction("archives", "readonly")
        .objectStore("archives")
        .get("all");
      read.onsuccess = () => {
        db.close();
        resolve(read.result);
      };
      read.onerror = () => {
        db.close();
        reject(read.error);
      };
    };
  });
}

export async function migrateLegacyArchives(ownerId: string) {
  if (await projectDatabase.metadata.get("migration-v1")) return;
  let archives: unknown;
  try {
    archives = JSON.parse(localStorage.getItem("tagger-archives-v1") ?? "null");
  } catch {
    await projectDatabase.metadata.put({
      key: "migration-v1",
      value: {
        migrated: 0,
        errors: ["旧存档 JSON 无法读取，原始数据保留在本机存储中"],
      },
    });
    return;
  }
  if (localStorage.getItem("tagger-archives-idb-v1") === "1")
    archives = await readLegacyIndexedArchives();
  if (!Array.isArray(archives)) {
    await projectDatabase.metadata.put({
      key: "migration-v1",
      value: { migrated: 0, errors: [] },
    });
    return;
  }
  // Keep both the old storage and an explicit backup until the user removes them.
  await projectDatabase.metadata.put({
    key: "legacy-archives-backup",
    value: archives,
  });
  const errors: string[] = [];
  let migrated = 0;
  for (let index = 0; index < archives.length; index++) {
    const slot = archives[index] as ArchiveSlot | null;
    if (!slot) continue;
    const marker = `migrated-slot-${index}`;
    if (await projectDatabase.metadata.get(marker)) continue;
    try {
      const result = migrateArchive(slot, ownerId);
      parseProject(result.project);
      await saveProject(newLocalProject(result.project, result.views));
      await projectDatabase.metadata.put({
        key: marker,
        value: result.project.id,
      });
      migrated++;
    } catch (error) {
      errors.push(`${slot.fileName}: ${String(error)}`);
    }
  }
  await projectDatabase.metadata.put({
    key: "migration-v1",
    value: { migrated, errors },
  });
}
