import { afterEach, describe, expect, it } from "vitest";
import {
  annotationOperation,
  applyOperation,
  blankLabel,
  createProject,
  createTable,
  contentReference,
  newId,
  rowReference,
  targetKey,
} from "../src/domain/project";
import type { Operation, Project } from "../src/domain/project";
import { createServer } from "./app";
import {
  applyLocalOperations,
  newLocalProject,
} from "../src/services/projectStore";
import { mergeSynchronization, synchronize } from "../src/services/sync";

const apps: Awaited<ReturnType<typeof createServer>>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map(({ app }) => app.close()));
});

async function setup() {
  const server = await createServer();
  apps.push(server);
  const project = createProject("两张表的研究项目", "owner_1");
  project.board.labels = [blankLabel("keep"), blankLabel("review", 1)];
  project.tables = [
    createTable(
      "sample.csv",
      ["id", "text"],
      [
        ["1", "first"],
        ["2", "second"],
      ],
      ",",
    ),
    createTable("sample.csv", ["id", "text"], [["1", "another table"]], ","),
  ];
  const publish = await server.app.inject({
    method: "POST",
    url: "/api/projects",
    payload: { project, name: "创建者" },
  });
  expect(publish.statusCode).toBe(200);
  const owner = publish.json();
  const join = await server.app.inject({
    method: "POST",
    url: "/api/join",
    payload: { inviteToken: owner.inviteToken, name: "成员甲" },
  });
  expect(join.statusCode).toBe(200);
  const member = join.json();
  const send = async (token: string, operations: Operation[]) => {
    const response = await server.app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/operations`,
      headers: { authorization: `Bearer ${token}` },
      payload: { operations },
    });
    expect(response.statusCode).toBe(200);
    return response.json().results;
  };
  const target = {
    tableId: project.tables[0].id,
    recordId: project.tables[0].rows[0].id,
    scope: "row" as const,
  };
  return { ...server, project, owner, member, target, send };
}

describe("shared project permissions and concurrency", () => {
  it("enforces owner-managed read-only access and keeps rejected offline edits recoverable", async () => {
    const { app, project, owner, member, target, send, store } = await setup();
    const permission = (token: string, memberId: string, role: string) => app.inject({
      method: "POST", url: `/api/projects/${project.id}/members/${memberId}/permission`,
      headers: { authorization: `Bearer ${token}` }, payload: { role },
    });
    expect((await permission(member.token, member.member.id, "viewer")).statusCode).toBe(403);
    expect((await permission(owner.token, owner.member.id, "viewer")).statusCode).toBe(400);
    expect((await permission(owner.token, member.member.id, "owner")).statusCode).toBe(400);
    const pending = annotationOperation(project, target, [project.board.labels[0].id]);
    const local = applyLocalOperations({ ...newLocalProject(project), base: project, connection: {
      url: "http://127.0.0.1:4317", token: member.token, member: member.member, cursor: 0,
    } }, [pending], "成员甲");
    expect((await permission(owner.token, member.member.id, "viewer")).statusCode).toBe(200);
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const response = await app.inject({ method: (init?.method ?? "GET") as "GET" | "POST", url: url.pathname + url.search,
        headers: init?.headers as Record<string, string>, payload: init?.body as string | undefined });
      return new Response(response.body, { status: response.statusCode });
    };
    const merged = mergeSynchronization(local, await synchronize(local, fetcher), "成员甲");
    expect(merged.connection?.member.role).toBe("viewer");
    expect(merged.pending).toEqual([pending]);
    expect(merged.conflicts[0].message).toContain("只读");
    expect(merged.project.annotations).toEqual({});
    expect(store.read(project.id).annotations).toEqual({});
    expect(() => applyLocalOperations(merged, [pending], "成员甲")).toThrow("只读");
    const message: Operation = { kind: "message", id: newId("op"), baseVersion: 0, baseRevision: "", createdAt: new Date().toISOString(),
      message: { id: newId("message"), body: "forbidden", references: [] } };
    expect((await send(member.token, [message]))[0].status).toBe("forbidden");
    expect((await permission(owner.token, member.member.id, "member")).statusCode).toBe(200);
    expect((await send(member.token, [pending]))[0].status).toBe("accepted");
  });
  it("only lets the owner delete discussions, checks revisions and retains replies", async () => {
    const { app, project, owner, member, send, store } = await setup();
    const message: Operation = { kind: "message", id: newId("op"), baseVersion: 0, baseRevision: "", createdAt: new Date().toISOString(),
      message: { id: newId("message"), body: "需要核对", references: [contentReference(project.tables[0], "cell", [0], [1])] } };
    await send(member.token, [message]);
    const original = store.read(project.id).messages[0];
    const reply: Operation = { ...message, id: newId("op"), message: { id: newId("message"), body: "我来核对", references: [], replyTo: original.id } };
    await send(member.token, [reply]);
    const remove: Operation = { kind: "message-delete", id: newId("op"), messageId: original.id, baseVersion: original.version, baseRevision: original.revisionId, createdAt: new Date().toISOString() };
    expect((await send(member.token, [remove]))[0].status).toBe("forbidden");
    expect((await send(owner.token, [{ ...remove, id: newId("op"), baseRevision: "stale" }]))[0].status).toBe("conflict");
    expect((await send(owner.token, [remove]))[0].status).toBe("accepted");
    expect((await send(owner.token, [remove]))[0].status).toBe("accepted");
    const snapshot = (await app.inject({ method: "GET", url: `/api/projects/${project.id}`, headers: { authorization: `Bearer ${member.token}` } })).json();
    expect(snapshot.project.messages).toHaveLength(1);
    expect(snapshot.project.messages[0].replyTo).toBe(original.id);
    expect(snapshot.project.messages[0].body).toBe("我来核对");
    expect(store.changes(project.id, 0).at(-1)?.operation.kind).toBe("message-delete");
  });
  it("shares multiple tables and protects the creator's board and invitations", async () => {
    const { app, project, member, send } = await setup();
    expect(member.project.tables).toHaveLength(2);
    const operation: Operation = {
      id: newId("op"),
      kind: "board",
      board: { ...project.board, instructions: "malicious edit" },
      baseVersion: project.board.version,
      baseRevision: project.board.revisionId,
      createdAt: new Date().toISOString(),
    };
    expect((await send(member.token, [operation]))[0].status).toBe("forbidden");
    const response = await app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/invitation`,
      headers: { authorization: `Bearer ${member.token}` },
    });
    expect(response.statusCode).toBe(403);
  });
  it("deduplicates retries and never confuses the same row number in different tables", async () => {
    const { store, project, member, target, send } = await setup();
    const operation = annotationOperation(
      project,
      target,
      [project.board.labels[0].id],
      "done",
    );
    const first = await send(member.token, [operation]);
    const second = await send(member.token, [operation]);
    expect(second[0].cursor).toBe(first[0].cursor);
    expect(store.changes(project.id, 0)).toHaveLength(1);
    const saved = store.read(project.id);
    expect(saved.annotations[targetKey(target)].authorId).toBe(
      member.member.id,
    );
    expect(Object.keys(saved.annotations)).toHaveLength(1);
    expect(saved.tables[1].id).not.toBe(target.tableId);
  });
  it("rejects both a stale change and its offline successor even if version numbers coincide", async () => {
    const { store, project, owner, member, target, send } = await setup();
    const localFirst = annotationOperation(project, target, [
      project.board.labels[0].id,
    ]);
    const optimistic = applyOperation(project, localFirst, member.member);
    const localSecond = annotationOperation(optimistic, target, [], "done");
    const remote = annotationOperation(project, target, [
      project.board.labels[1].id,
    ]);
    await send(owner.token, [remote]);
    const results = await send(member.token, [localFirst, localSecond]);
    expect(results.map((result: { status: string }) => result.status)).toEqual([
      "conflict",
      "conflict",
    ]);
    expect(
      store.read(project.id).annotations[targetKey(target)].labelIds,
    ).toEqual([project.board.labels[1].id]);
  });
  it("stores row, cell, range and table references and binds authors to members", async () => {
    const { app, store, project, member, send } = await setup();
    const operation: Operation = {
      id: newId("op"),
      kind: "message",
      baseVersion: 0,
      baseRevision: "",
      createdAt: new Date().toISOString(),
      message: {
        id: newId("msg"),
        body: "请核对这一条",
        references: [
          rowReference(project.tables[1], project.tables[1].rows[0].id),
          contentReference(project.tables[0], "cell", [0], [1]),
          contentReference(project.tables[0], "range", [0, 1], [0, 1]),
          contentReference(project.tables[0], "dataset"),
        ],
      },
    };
    await send(member.token, [operation]);
    expect(store.read(project.id).messages[0].authorId).toBe(member.member.id);
    expect(store.read(project.id).messages[0].references).toEqual(operation.message.references);
    expect(store.read(project.id).messages[0].references[0].tableId).toBe(
      project.tables[1].id,
    );
    const forged = await app.inject({
      method: "POST",
      url: `/api/projects/${project.id}/operations`,
      headers: { authorization: `Bearer ${member.token}` },
      payload: {
        operations: [
          {
            ...operation,
            message: { ...operation.message, authorId: "owner_1" },
          },
        ],
      },
    });
    expect(forged.statusCode).toBe(400);
  });
  it("rejects submissions based on an outdated label definition", async () => {
    const { project, owner, member, target, send } = await setup();
    const old = annotationOperation(project, target, [
      project.board.labels[0].id,
    ]);
    await send(owner.token, [
      {
        id: newId("op"),
        kind: "board",
        baseVersion: project.board.version,
        baseRevision: project.board.revisionId,
        createdAt: new Date().toISOString(),
        board: { ...project.board, instructions: "新规则" },
      },
    ]);
    expect((await send(member.token, [old]))[0].status).toBe("conflict");
  });
  it("closes invitations and revokes member sessions without exposing credentials", async () => {
    const { app, project, owner, member } = await setup();
    const headers = { authorization: `Bearer ${owner.token}` };
    await app.inject({
      method: "DELETE",
      url: `/api/projects/${project.id}/invitation`,
      headers,
    });
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/join",
          payload: { inviteToken: owner.inviteToken, name: "迟到者" },
        })
      ).statusCode,
    ).toBe(403);
    await app.inject({
      method: "DELETE",
      url: `/api/projects/${project.id}/members/${member.member.id}`,
      headers,
    });
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/projects/${project.id}`,
          headers: { authorization: `Bearer ${member.token}` },
        })
      ).statusCode,
    ).toBe(403);
    const snapshot = await app.inject({
      method: "GET",
      url: `/api/projects/${project.id}`,
      headers,
    });
    expect(snapshot.body).not.toContain(owner.token);
    expect(snapshot.body).not.toContain(member.token);
  });
});

describe("offline synchronization", () => {
  it("keeps edits made during a request, then synchronizes them without duplicates", async () => {
    const { app, project, member, target, store } = await setup();
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const response = await app.inject({
        method: (init?.method ?? "GET") as "GET" | "POST",
        url: url.pathname + url.search,
        headers: init?.headers as Record<string, string>,
        payload: init?.body as string | undefined,
      });
      return new Response(response.body, {
        status: response.statusCode,
        headers: { "Content-Type": "application/json" },
      });
    };
    let local = {
      ...newLocalProject(project),
      base: project,
      connection: {
        url: "http://127.0.0.1:4317",
        token: member.token,
        member: member.member,
        cursor: 0,
      },
    };
    local = applyLocalOperations(
      local,
      [
        annotationOperation(local.project, target, [
          project.board.labels[0].id,
        ]),
      ],
      "成员甲",
    ) as typeof local;
    const inFlight = synchronize(local, fetcher);
    const other = {
      tableId: project.tables[1].id,
      recordId: project.tables[1].rows[0].id,
      scope: "row" as const,
    };
    local = applyLocalOperations(
      local,
      [annotationOperation(local.project, other, [project.board.labels[1].id])],
      "成员甲",
    ) as typeof local;
    local = mergeSynchronization(
      local,
      await inFlight,
      "成员甲",
    ) as typeof local;
    expect(local.pending).toHaveLength(1);
    local = mergeSynchronization(
      local,
      await synchronize(local, fetcher),
      "成员甲",
    ) as typeof local;
    expect(local.pending).toHaveLength(0);
    expect(local.conflicts).toHaveLength(0);
    expect(Object.keys(store.read(project.id).annotations)).toHaveLength(2);
  });
});
