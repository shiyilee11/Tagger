import {
  annotationOperation,
  applyOperation,
  newId,
  parseProject,
  targetKey,
} from "../domain/project";
import type { Actor, Operation, Project } from "../domain/project";
import {
  applyLocalOperations,
  newLocalProject,
  projectActor,
} from "./projectStore";
import type { Connection, LocalProject } from "./projectStore";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export function serverAddress(value: string) {
  const url = new URL(value.trim());
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
    throw new Error("共享服务请使用 HTTPS 地址；本机开发可以使用 HTTP");
  if (
    url.username ||
    url.password ||
    (url.pathname !== "/" && url.pathname !== "")
  )
    throw new Error("请填写服务根地址，例如 https://tagger.example.com");
  return url.origin;
}
export async function api<T>(
  url: string,
  path: string,
  token?: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetcher(`${url}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    const result = await response
      .json()
      .catch(() => ({ error: "服务没有返回可识别的数据" }));
    if (!response.ok)
      throw new ApiError(
        result.error ?? `服务请求失败 (${response.status})`,
        response.status,
      );
    return result as T;
  } finally {
    clearTimeout(timeout);
  }
}
interface SessionResult {
  project: Project;
  token: string;
  member: Actor;
  cursor: number;
}
export interface InvitationResult {
  inviteToken: string;
  expiresAt: string;
  publicUrl?: string | null;
}

export async function publishProject(
  local: LocalProject,
  address: string,
  name: string,
) {
  const url = serverAddress(address);
  const result = await api<SessionResult & InvitationResult>(
    url,
    "/api/projects",
    undefined,
    { project: local.project, name },
  );
  const project = parseProject(result.project);
  return {
    local: {
      ...local,
      project,
      base: project,
      connection: {
        url,
        token: result.token,
        member: result.member,
        cursor: result.cursor,
      },
      pending: [],
      conflicts: [],
    } satisfies LocalProject,
    invitation: result,
  };
}
export async function joinProject(
  address: string,
  inviteToken: string,
  name: string,
) {
  const url = serverAddress(address);
  const result = await api<SessionResult>(url, "/api/join", undefined, {
    inviteToken,
    name,
  });
  const project = parseProject(result.project);
  return {
    ...newLocalProject(project),
    base: project,
    connection: {
      url,
      token: result.token,
      member: result.member,
      cursor: result.cursor,
    },
  } satisfies LocalProject;
}
export function invitationLink(address: string, invitation: InvitationResult) {
  const url = new URL("/join", invitation.publicUrl || address);
  url.hash = new URLSearchParams({ invite: invitation.inviteToken }).toString();
  return url.toString();
}
export async function recoverConnection(input: {
  projectId: string;
  url: string;
  token: string;
}) {
  const url = serverAddress(input.url);
  const result = await api<{ project: Project; member: Actor; cursor: number }>(
    url,
    `/api/projects/${encodeURIComponent(input.projectId)}`,
    input.token,
  );
  const project = parseProject(result.project);
  return {
    ...newLocalProject(project),
    base: project,
    connection: {
      url,
      token: input.token,
      member: result.member,
      cursor: result.cursor,
    },
  } satisfies LocalProject;
}

interface Change {
  cursor: number;
  operation: Operation;
  actor: Actor;
  time: string;
}
interface OperationResult {
  id: string;
  status: "accepted" | "conflict" | "invalid" | "forbidden";
  error?: string;
}
export interface SyncResult {
  base: Project;
  member?: Actor;
  cursor: number;
  acceptedIds: string[];
  failed: Array<{ id: string; message: string }>;
}

export async function synchronize(
  local: LocalProject,
  fetcher: typeof fetch = fetch,
): Promise<SyncResult> {
  if (!local.connection || !local.base) throw new Error("项目尚未共享");
  const connection = local.connection;
  const path = `/api/projects/${encodeURIComponent(local.id)}`;
  const accepted = new Set<string>();
  const failed: SyncResult["failed"] = [];
  const conflicted = new Set(
    local.conflicts.map((conflict) => conflict.operation.id),
  );
  const pending = local.pending.filter(
    (operation) => !conflicted.has(operation.id),
  );
  for (let offset = 0; offset < pending.length; offset += 100) {
    const result = await api<{ results: OperationResult[] }>(
      connection.url,
      `${path}/operations`,
      connection.token,
      { operations: pending.slice(offset, offset + 100) },
      "POST",
      fetcher,
    );
    for (const item of result.results) {
      if (item.status === "accepted") accepted.add(item.id);
      else failed.push({ id: item.id, message: item.error ?? "修改需要复核" });
    }
  }
  let base = local.base;
  let member = connection.member;
  let cursor = connection.cursor;
  let more = true;
  while (more) {
    const result = await api<{
      changes: Change[];
      cursor: number;
      more: boolean;
      member: Actor;
    }>(
      connection.url,
      `${path}/changes?after=${cursor}`,
      connection.token,
      undefined,
      "GET",
      fetcher,
    );
    member = result.member ?? member;
    for (const change of result.changes) {
      if (change.cursor <= cursor) continue;
      base = applyOperation(base, change.operation, change.actor, change.time);
      if (change.actor.id === connection.member.id)
        accepted.add(change.operation.id);
      cursor = change.cursor;
    }
    more = result.more;
    if (more && !result.changes.length)
      throw new Error("同步游标未推进，请重新连接项目");
  }
  return { base, member, cursor, acceptedIds: [...accepted], failed };
}

export function mergeSynchronization(
  current: LocalProject,
  result: SyncResult,
  name: string,
): LocalProject {
  const accepted = new Set(result.acceptedIds);
  const pending = current.pending.filter(
    (operation) => !accepted.has(operation.id),
  );
  const errors = new Map([
    ...current.conflicts.map(
      (conflict) => [conflict.operation.id, conflict.message] as const,
    ),
    ...result.failed.map((failure) => [failure.id, failure.message] as const),
  ]);
  let project = result.base;
  const conflicts = [];
  const actor = result.member ?? projectActor(current, name);
  for (const operation of pending) {
    try {
      if (errors.has(operation.id)) throw new Error(errors.get(operation.id));
      project = applyOperation(project, operation, actor, operation.createdAt);
    } catch (error) {
      conflicts.push({
        operation,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return {
    ...current,
    project,
    base: result.base,
    connection: { ...current.connection!, member: actor, cursor: result.cursor },
    pending,
    conflicts,
  };
}

export function operationGroup(operation: Operation) {
  if (operation.kind === "annotation")
    return `annotation:${targetKey(operation.target)}`;
  if (operation.kind === "table-add" || operation.kind === "table-replace")
    return `table:${operation.table.id}`;
  if (operation.kind === "table-remove") return `table:${operation.tableId}`;
  if (operation.kind === "message") return `message:${operation.message.id}`;
  if (operation.kind === "message-edit" || operation.kind === "message-delete")
    return `message:${operation.messageId}`;
  return operation.kind;
}

export function resolveConflict(
  local: LocalProject,
  operationId: string,
  choice: "shared" | "local",
  name: string,
) {
  const conflict = local.conflicts.find(
    (conflict) => conflict.operation.id === operationId,
  );
  if (!conflict || !local.base || !local.connection) return local;
  const group = operationGroup(conflict.operation);
  const same = local.pending.filter(
    (operation) => operationGroup(operation) === group,
  );
  const candidate = same[same.length - 1] ?? conflict.operation;
  const remaining = {
    ...local,
    pending: local.pending.filter(
      (operation) => operationGroup(operation) !== group,
    ),
    conflicts: local.conflicts.filter(
      (item) => operationGroup(item.operation) !== group,
    ),
  };
  let next = mergeSynchronization(
    remaining,
    {
      base: local.base,
      cursor: local.connection.cursor,
      acceptedIds: [],
      failed: [],
    },
    name,
  );
  if (choice === "shared") return next;
  const project = next.project;
  let rebased: Operation;
  const fields = { id: newId("op"), createdAt: new Date().toISOString() };
  if (candidate.kind === "annotation")
    rebased = annotationOperation(
      project,
      candidate.target,
      candidate.labelIds,
      candidate.status,
      candidate.origin,
    );
  else if (candidate.kind === "board")
    rebased = {
      ...candidate,
      ...fields,
      baseVersion: project.board.version,
      baseRevision: project.board.revisionId,
    };
  else if (candidate.kind === "project")
    rebased = {
      ...candidate,
      ...fields,
      baseVersion: project.version,
      baseRevision: project.revisionId,
    };
  else if (
    candidate.kind === "table-replace" ||
    candidate.kind === "table-remove"
  ) {
    const id =
      candidate.kind === "table-replace"
        ? candidate.table.id
        : candidate.tableId;
    const table = project.tables.find((table) => table.id === id);
    if (!table) throw new Error("该表已经移除；请导出本地副本后重新导入");
    rebased = {
      ...candidate,
      ...fields,
      baseVersion: table.version,
      baseRevision: table.revisionId,
    };
  } else if (candidate.kind === "message-edit" || candidate.kind === "message-delete") {
    const message = project.messages.find(
      (message) => message.id === candidate.messageId,
    );
    if (!message) throw new Error("该说明已经不存在");
    rebased = {
      ...candidate,
      ...fields,
      baseVersion: message.version,
      baseRevision: message.revisionId,
    };
  } else rebased = { ...candidate, ...fields };
  return applyLocalOperations(next, [rebased], name);
}
