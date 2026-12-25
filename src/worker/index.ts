import { RPCHandler } from "@orpc/server/fetch";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { call, ORPCError } from "@orpc/server";
import { streamSSE } from "hono/streaming";
import { router } from "./router";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import { error, type Env } from "./app";
import { auth, requireUser } from "./auth";
import { usesAccess } from "./access";
const rpc = new RPCHandler(router);
const rest = new OpenAPIHandler(router);
const app = new Hono<Env>();
app.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Auth-Mode", usesAccess(c) ? "access" : "google");
  c.header("Referrer-Policy", "no-referrer");
  if (
    !["GET", "HEAD"].includes(c.req.method) &&
    (!c.env?.APP_ORIGIN || c.req.header("Origin") !== c.env.APP_ORIGIN)
  )
    return error(c, 403, "origin", "送信元が一致しません。");
  await next();
});
app.route("/auth", auth);
app.use("/api/*", requireUser);
app.post("/api/conversations/:id/messages", async (c) => {
  try {
    const { question } = await c.req.json();
    const events = await call(
      router.message,
      { id: c.req.param("id"), question },
      { context: { c } },
    );
    return streamSSE(c, async (stream) => {
      for await (const e of events)
        await stream.writeSSE({
          event: e.type,
          data: JSON.stringify(e.type === "text" ? e.text : e.result),
        });
    });
  } catch (e) {
    if (e instanceof ORPCError)
      return Response.json(
        { error: { code: e.code, message: e.message }, ...e.data },
        { status: e.status },
      );
    throw e;
  }
});
app.all("/api/*", async (c) => {
  const native = c.req.path.startsWith("/api/rpc/");
  const handler = native ? rpc : rest;
  const result = await handler.handle(c.req.raw, {
    prefix: native ? "/api/rpc" : "/api",
    context: { c },
  });
  if (!result.matched) return c.notFound();
  if (!native && !result.response.ok) {
    const { code, message, data } = (await result.response.json()) as {
      code: string;
      message: string;
      data?: { usage?: unknown };
    };
    return Response.json(
      { error: { code, message }, usage: data?.usage },
      { status: result.response.status },
    );
  }
  return result.response;
});
app.notFound((c) => error(c, 404, "not_found", "ページが見つかりません。"));
app.onError((e, c) =>
  e instanceof ZodError ||
  e instanceof SyntaxError ||
  e instanceof HTTPException
    ? error(c, 400, "invalid", "入力を確認してください。")
    : error(c, 500, "internal", "処理できませんでした。"),
);
export default app;
