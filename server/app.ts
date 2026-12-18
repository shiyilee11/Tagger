import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { z } from "zod";
import { operationSchema, ProjectError } from "../src/domain/project.js";
import type { Operation } from "../src/domain/project.js";
import { SharedStore } from "./store.js";

export interface ServerOptions {
  database?: string;
  staticRoot?: string;
  publicUrl?: string;
  origins?: string[];
  logger?: boolean;
}

export async function createServer(options: ServerOptions = {}) {
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 64 * 1024 * 1024,
  });
  const store = new SharedStore(options.database ?? ":memory:");
  const origins = new Set([
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
    ...(options.origins ?? []),
  ]);
  if (options.publicUrl) origins.add(new URL(options.publicUrl).origin);
  await app.register(cors, {
    origin: (origin, callback) =>
      callback(null, !origin || origins.has(origin)),
    methods: ["GET", "POST", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
  });
  await app.register(rateLimit, { max: 600, timeWindow: "1 minute" });
  app.addHook("onClose", async () => store.close());
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ProjectError)
      return reply
        .code(
          error.code === "forbidden"
            ? 403
            : error.code === "conflict"
              ? 409
              : 400,
        )
        .send({ error: error.message, code: error.code });
    if (error instanceof z.ZodError)
      return reply
        .code(400)
        .send({
          error: "提交格式不符合项目约定",
          details: error.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .slice(0, 10),
        });
    const httpError = error as { statusCode?: number; message?: string };
    const status =
      typeof httpError.statusCode === "number" && httpError.statusCode < 500
        ? httpError.statusCode
        : 500;
    if (status === 500) app.log.error(error);
    return reply
      .code(status)
      .send({
        error:
          status === 500
            ? "服务保存失败，请稍后重试；本地修改仍保留"
            : (httpError.message ?? "请求失败"),
      });
  });
  const actor = (projectId: string, authorization?: string) =>
    store.authenticate(
      projectId,
      authorization?.startsWith("Bearer ") ? authorization.slice(7) : "",
    );
  const owner = (projectId: string, authorization?: string) => {
    const member = actor(projectId, authorization);
    if (member.role !== "owner")
      throw new ProjectError("forbidden", "只有创建者可以管理共享项目");
    return member;
  };

  app.get("/api/health", async () => ({
    name: "Tagger",
    schema: "tagger.project/v1",
    online: true,
  }));
  app.post(
    "/api/projects",
    { config: { rateLimit: { max: 20, timeWindow: "1 hour" } } },
    async (request) => {
      const body = z
        .object({
          project: z.unknown(),
          name: z.string().trim().min(1).max(80),
        })
        .strict()
        .parse(request.body);
      return {
        ...store.publish(body.project, body.name),
        publicUrl: options.publicUrl ?? null,
      };
    },
  );
  app.post(
    "/api/join",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request) => {
      const body = z
        .object({
          inviteToken: z.string().min(20).max(200),
          name: z.string().trim().min(1).max(80),
        })
        .strict()
        .parse(request.body);
      return store.join(body.inviteToken, body.name);
    },
  );
  app.get<{ Params: { id: string } }>("/api/projects/:id", async (request) => {
    const member = actor(request.params.id, request.headers.authorization);
    return {
      project: store.read(request.params.id),
      member,
      cursor: store.cursor(request.params.id),
    };
  });
  app.get<{ Params: { id: string }; Querystring: { after?: string } }>(
    "/api/projects/:id/changes",
    async (request) => {
      const member = actor(request.params.id, request.headers.authorization);
      const after = z.coerce
        .number()
        .int()
        .nonnegative()
        .parse(request.query.after ?? 0);
      const changes = store.changes(request.params.id, after);
      return {
        changes,
        member,
        more: changes.length === 500,
        cursor: changes[changes.length - 1]?.cursor ?? after,
      };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/operations",
    async (request) => {
      const member = actor(request.params.id, request.headers.authorization);
      const body = z
        .object({ operations: z.array(operationSchema).min(1).max(100) })
        .strict()
        .parse(request.body);
      const results = [];
      for (const operation of body.operations) {
        try {
          results.push({
            ...store.submit(request.params.id, operation as Operation, member),
            status: "accepted",
          });
        } catch (error) {
          if (!(error instanceof ProjectError)) throw error;
          results.push({
            id: operation.id,
            status: error.code,
            error: error.message,
          });
        }
      }
      return { results };
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/projects/:id/invitation",
    async (request) => {
      owner(request.params.id, request.headers.authorization);
      return {
        ...store.invite(request.params.id),
        publicUrl: options.publicUrl ?? null,
      };
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/api/projects/:id/invitation",
    async (request) => {
      owner(request.params.id, request.headers.authorization);
      store.closeInvitation(request.params.id);
      return { closed: true };
    },
  );
  app.get<{ Params: { id: string } }>(
    "/api/projects/:id/members",
    async (request) => {
      actor(request.params.id, request.headers.authorization);
      return { members: store.listMembers(request.params.id) };
    },
  );
  app.delete<{ Params: { id: string; memberId: string } }>(
    "/api/projects/:id/members/:memberId",
    async (request) => {
      owner(request.params.id, request.headers.authorization);
      store.revokeMember(request.params.id, request.params.memberId);
      return { removed: true };
    },
  );
  app.post<{ Params: { id: string; memberId: string } }>(
    "/api/projects/:id/members/:memberId/permission",
    async (request) => {
      owner(request.params.id, request.headers.authorization);
      const { role } = z.object({ role: z.enum(["member", "viewer"]) }).strict().parse(request.body);
      store.setMemberRole(request.params.id, request.params.memberId, role);
      return { updated: true };
    },
  );
  if (options.staticRoot && existsSync(options.staticRoot)) {
    await app.register(fastifyStatic, {
      root: options.staticRoot,
      index: "index.html",
      list: false,
    });
    app.setNotFoundHandler((request, reply) =>
      request.url.startsWith("/api/") || request.method !== "GET"
        ? reply.code(404).send({ error: "入口不存在" })
        : reply.sendFile("index.html"),
    );
  }
  return { app, store };
}
