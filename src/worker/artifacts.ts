import { baseline } from "./coaching";
import { ORPCError } from "@orpc/server";
import { ulid } from "ulid";
import { z } from "zod";
import type { Artifact } from "../../preprocess/schema";
import { procedure } from "./procedure";

type ArtifactRow = Omit<Artifact, "citations"> & { citations: string };
const citations = z.array(z.string());
const list = procedure
  .route({ method: "GET", path: "/documents/{id}/artifacts" })
  .input(
    z.object({
      id: z.string(),
      kind: z.string().default(""),
      granularity: z.string().default(""),
      detailLevel: z.string().default(""),
    }),
  )
  .handler(
    async ({
      context: { c },
      input: { id, kind, granularity, detailLevel },
    }) => {
      const { results } = await c.env.DB.prepare(
        `SELECT a.id,coalesce(a.sentence_id,a.passage_id,a.document_id) AS targetId,a.kind,a.granularity,a.detail_level AS detailLevel,a.language,a.content,
(SELECT json_group_array(passage_id) FROM artifact_citations WHERE artifact_id=a.id) citations
FROM artifacts a JOIN published d ON d.id=a.document_id
WHERE d.id=?1 AND a.kind!='quiz' AND (?2='' OR a.kind=?2) AND (?3='' OR a.granularity=?3) AND (?4='' OR a.detail_level=?4) ORDER BY a.rowid`,
      )
        .bind(id, kind, granularity, detailLevel)
        .all<ArtifactRow>();
      return results.map((a) => ({
        ...a,
        citations: citations.parse(JSON.parse(a.citations)),
      }));
    },
  );

const report = procedure
  .route({ method: "POST", path: "/artifacts/{id}/report", successStatus: 201 })
  .input(
    z.object({ id: z.string(), reason: z.string().trim().min(1).max(2000) }),
  )
  .handler(async ({ context: { c }, input }) => {
    const { meta } = await c.env.DB.prepare(
      "INSERT INTO artifact_reports(id,user_id,artifact_id,reason) SELECT ?,?,a.id,? FROM artifacts a JOIN published d ON d.id=a.document_id WHERE a.id=?",
    )
      .bind(ulid(), c.get("user").id, input.reason, input.id)
      .run();
    if (!meta.changes) throw new ORPCError("NOT_FOUND");
    return { ok: true };
  });

const preferences = z.strictObject({
  support: z
    .enum([
      "none",
      "word",
      "phrase",
      "sentence",
      "paragraph",
      "section",
      "page",
      "one_line",
      "per_paragraph",
      "detailed",
      "explanation",
    ])
    .optional(),
  language: z.enum(["ja", "en"]).optional(),
  summary: z.enum(["one_line", "per_paragraph", "detailed"]).optional(),
  glosses: z.boolean().optional(),
  fadeOut: z.boolean().optional(),
});

const settings = procedure
  .route({ method: "PATCH", path: "/me/settings" })
  .input(preferences)
  .handler(async ({ context: { c }, input }) => {
    const row = await c.env.DB.prepare(
      `UPDATE users SET ${input.support !== undefined ? baseline + "," : ""}support_defaults=json_patch(support_defaults,?) WHERE id=? RETURNING support_defaults`,
    )
      .bind(JSON.stringify(input), c.get("user").id)
      .first<string>("support_defaults");
    if (!row) throw new ORPCError("NOT_FOUND");
    return preferences.parse(JSON.parse(row));
  });

export const artifacts = { artifacts: list, report, settings };
