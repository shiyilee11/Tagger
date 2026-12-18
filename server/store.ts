import Database from "better-sqlite3";
import { createHash, randomBytes } from "node:crypto";
import {
  applyOperation,
  newId,
  parseProject,
  ProjectError,
} from "../src/domain/project.js";
import type { Actor, Operation, Project } from "../src/domain/project.js";

export interface Change {
  cursor: number;
  operation: Operation;
  actor: Actor;
  time: string;
}
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const secret = () => randomBytes(32).toString("base64url");

export class SharedStore {
  readonly db: Database.Database;
  private cache = new Map<string, Project>();
  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS project_tables (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(project_id,id));
      CREATE TABLE IF NOT EXISTS annotations (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(project_id,id));
      CREATE TABLE IF NOT EXISTS messages (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(project_id,id));
      CREATE TABLE IF NOT EXISTS members (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, revoked INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(project_id,id));
      CREATE TABLE IF NOT EXISTS invitations (token_hash TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (cursor INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, json TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_project_cursor ON events(project_id,cursor);
      CREATE TABLE IF NOT EXISTS receipts (project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, operation_id TEXT NOT NULL, actor_id TEXT NOT NULL, fingerprint TEXT NOT NULL, cursor INTEGER NOT NULL, PRIMARY KEY(project_id,operation_id));
    `);
  }
  close() {
    this.db.close();
  }

  read(id: string): Project {
    const cached = this.cache.get(id);
    if (cached) return cached;
    const row = this.db
      .prepare("SELECT json FROM projects WHERE id=?")
      .get(id) as { json: string } | undefined;
    if (!row) throw new ProjectError("invalid", "共享项目不存在");
    const project = JSON.parse(row.json) as Project;
    project.tables = (
      this.db
        .prepare(
          "SELECT json FROM project_tables WHERE project_id=? ORDER BY rowid",
        )
        .all(id) as Array<{ json: string }>
    ).map((item) => JSON.parse(item.json));
    project.annotations = Object.fromEntries(
      (
        this.db
          .prepare("SELECT id,json FROM annotations WHERE project_id=?")
          .all(id) as Array<{ id: string; json: string }>
      ).map((item) => [item.id, JSON.parse(item.json)]),
    );
    project.messages = (
      this.db
        .prepare("SELECT json FROM messages WHERE project_id=? ORDER BY rowid")
        .all(id) as Array<{ json: string }>
    ).map((item) => JSON.parse(item.json));
    if (this.cache.size >= 50)
      this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(id, project);
    return project;
  }

  private write(project: Project, old?: Project) {
    this.db
      .prepare(
        "INSERT INTO projects(id,json) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json",
      )
      .run(
        project.id,
        JSON.stringify({
          ...project,
          tables: [],
          annotations: {},
          messages: [],
        }),
      );
    const updateCollection = (
      tableName: string,
      before: Record<string, unknown>,
      after: Record<string, unknown>,
    ) => {
      const put = this.db.prepare(
        `INSERT INTO ${tableName}(project_id,id,json) VALUES(?,?,?) ON CONFLICT(project_id,id) DO UPDATE SET json=excluded.json`,
      );
      const remove = this.db.prepare(
        `DELETE FROM ${tableName} WHERE project_id=? AND id=?`,
      );
      for (const [id, value] of Object.entries(after))
        if (before[id] !== value)
          put.run(project.id, id, JSON.stringify(value));
      for (const id of Object.keys(before))
        if (!(id in after)) remove.run(project.id, id);
    };
    updateCollection(
      "project_tables",
      Object.fromEntries(old?.tables.map((table) => [table.id, table]) ?? []),
      Object.fromEntries(project.tables.map((table) => [table.id, table])),
    );
    updateCollection(
      "annotations",
      old?.annotations ?? {},
      project.annotations,
    );
    updateCollection(
      "messages",
      Object.fromEntries(
        old?.messages.map((message) => [message.id, message]) ?? [],
      ),
      Object.fromEntries(
        project.messages.map((message) => [message.id, message]),
      ),
    );
  }

  publish(input: unknown, name: string) {
    const project = parseProject(input);
    if (this.db.prepare("SELECT 1 FROM projects WHERE id=?").get(project.id))
      throw new ProjectError(
        "conflict",
        "项目已发布；请恢复已有管理连接，或复制为新项目后发布",
      );
    const token = secret();
    const member: Actor = { id: project.ownerId, name, role: "owner" };
    const inviteToken = secret();
    const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
    this.db.transaction(() => {
      this.write(project);
      this.db
        .prepare(
          "INSERT INTO members(project_id,id,name,role,token_hash) VALUES(?,?,?,?,?)",
        )
        .run(project.id, member.id, name, member.role, hash(token));
      this.db
        .prepare(
          "INSERT INTO invitations(token_hash,project_id,expires_at) VALUES(?,?,?)",
        )
        .run(hash(inviteToken), project.id, expiresAt);
    })();
    this.cache.set(project.id, project);
    return {
      project,
      member,
      token,
      inviteToken,
      expiresAt,
      cursor: this.cursor(project.id),
    };
  }

  authenticate(projectId: string, token: string): Actor {
    const member = this.db
      .prepare(
        "SELECT id,name,role FROM members WHERE project_id=? AND token_hash=? AND revoked=0",
      )
      .get(projectId, hash(token)) as Actor | undefined;
    if (!member)
      throw new ProjectError(
        "forbidden",
        "共享连接已失效或没有访问权限；本地修改仍保留",
      );
    return member;
  }

  join(inviteToken: string, name: string) {
    const invitation = this.db
      .prepare(
        "SELECT project_id,expires_at FROM invitations WHERE token_hash=?",
      )
      .get(hash(inviteToken)) as
      | { project_id: string; expires_at: string }
      | undefined;
    if (!invitation || invitation.expires_at < new Date().toISOString())
      throw new ProjectError(
        "forbidden",
        "邀请已过期或已被关闭，请联系项目创建者",
      );
    const member: Actor = { id: newId("member"), name, role: "member" };
    const token = secret();
    this.db
      .prepare(
        "INSERT INTO members(project_id,id,name,role,token_hash) VALUES(?,?,?,?,?)",
      )
      .run(invitation.project_id, member.id, name, member.role, hash(token));
    return {
      project: this.read(invitation.project_id),
      member,
      token,
      cursor: this.cursor(invitation.project_id),
    };
  }

  invite(projectId: string) {
    const inviteToken = secret();
    const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
    this.db.transaction(() => {
      this.db
        .prepare("DELETE FROM invitations WHERE project_id=?")
        .run(projectId);
      this.db
        .prepare(
          "INSERT INTO invitations(token_hash,project_id,expires_at) VALUES(?,?,?)",
        )
        .run(hash(inviteToken), projectId, expiresAt);
    })();
    return { inviteToken, expiresAt };
  }
  closeInvitation(projectId: string) {
    this.db
      .prepare("DELETE FROM invitations WHERE project_id=?")
      .run(projectId);
  }
  listMembers(projectId: string) {
    return this.db
      .prepare("SELECT id,name,role,revoked FROM members WHERE project_id=?")
      .all(projectId) as Array<Actor & { revoked: number }>;
  }
  revokeMember(projectId: string, memberId: string) {
    const result = this.db
      .prepare(
        "UPDATE members SET revoked=1 WHERE project_id=? AND id=? AND role!='owner'",
      )
      .run(projectId, memberId);
    if (!result.changes)
      throw new ProjectError("invalid", "成员不存在或不能移除创建者");
  }
  setMemberRole(projectId: string, memberId: string, role: "member" | "viewer") {
    const result = this.db.prepare(
      "UPDATE members SET role=? WHERE project_id=? AND id=? AND role!='owner' AND revoked=0",
    ).run(role, projectId, memberId);
    if (!result.changes)
      throw new ProjectError("invalid", "成员不存在或不能修改所有者权限");
  }
  cursor(projectId: string) {
    return (
      this.db
        .prepare(
          "SELECT COALESCE(MAX(cursor),0) AS cursor FROM events WHERE project_id=?",
        )
        .get(projectId) as { cursor: number }
    ).cursor;
  }
  changes(projectId: string, after: number) {
    return (
      this.db
        .prepare(
          "SELECT cursor,json FROM events WHERE project_id=? AND cursor>? ORDER BY cursor LIMIT 500",
        )
        .all(projectId, after) as Array<{ cursor: number; json: string }>
    ).map((row) => ({
      ...JSON.parse(row.json),
      cursor: row.cursor,
    })) as Change[];
  }

  submit(projectId: string, operation: Operation, actor: Actor) {
    const fingerprint = hash(JSON.stringify(operation));
    const prior = this.db
      .prepare(
        "SELECT actor_id,fingerprint,cursor FROM receipts WHERE project_id=? AND operation_id=?",
      )
      .get(projectId, operation.id) as
      | { actor_id: string; fingerprint: string; cursor: number }
      | undefined;
    if (prior) {
      if (prior.actor_id !== actor.id || prior.fingerprint !== fingerprint)
        throw new ProjectError("invalid", "操作 ID 已被另一份提交使用");
      return { id: operation.id, cursor: prior.cursor };
    }
    const before = this.read(projectId);
    const time = new Date().toISOString();
    const after = applyOperation(before, operation, actor, time);
    const cursor = this.db.transaction(() => {
      this.write(after, before);
      const result = this.db
        .prepare("INSERT INTO events(project_id,json) VALUES(?,?)")
        .run(projectId, JSON.stringify({ operation, actor, time }));
      const cursor = Number(result.lastInsertRowid);
      this.db
        .prepare(
          "INSERT INTO receipts(project_id,operation_id,actor_id,fingerprint,cursor) VALUES(?,?,?,?,?)",
        )
        .run(projectId, operation.id, actor.id, fingerprint, cursor);
      return cursor;
    })();
    this.cache.set(projectId, after);
    return { id: operation.id, cursor };
  }
}
