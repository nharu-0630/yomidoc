import { ORPCError } from "@orpc/server";
import { procedure } from "../procedure";
import { z } from "zod";
import type { Ctx } from "../app";
import { generate, type Source } from "./model";
import { usage } from "./quota";
export async function denied(
  c: Ctx,
  reason: "limit" | "unavailable",
): Promise<never> {
  if (reason === "unavailable")
    throw new ORPCError("SERVICE_UNAVAILABLE", {
      message: "現在 AI を利用できません。読書と履歴の閲覧は続けられます。",
    });
  throw new ORPCError("TOO_MANY_REQUESTS", {
    message: "AI の利用上限に達しました。",
    data: { usage: await usage(c.env.DB, c.get("user").id) },
  });
}
const me = procedure
  .route({ method: "GET", path: "/me" })
  .handler(async ({ context: { c } }) => ({
    ...c.get("user"),
    usage: await usage(c.env.DB, c.get("user").id),
  }));
const explain = procedure
  .route({ method: "POST", path: "/explain" })
  .input(
    z.object({
      documentId: z.string(),
      passageId: z.string().optional(),
      selection: z.string().trim().min(1).max(3000),
    }),
  )
  .handler(
    async ({ context: { c }, input: { documentId, passageId, selection } }) => {
      const row = await c.env.DB.prepare(
        `SELECT p.id,p.text FROM published d JOIN passages p ON p.document_id=d.id
WHERE d.id=?1 AND (?2 IS NULL OR p.id=?2) AND instr(p.text,?3)>0 ORDER BY p.ordinal LIMIT 1`,
      )
        .bind(documentId, passageId ?? null, selection)
        .first<Source>();
      if (!row) throw new ORPCError("NOT_FOUND");
      const result = await generate(c, "explain", [row], selection);
      return typeof result === "string" ? denied(c, result) : result;
    },
  );

export const ai = { me, explain };
