import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { procedure } from "./procedure";

const revision = procedure
  .route({ method: "GET", path: "/documents/{id}/revision" })
  .input(z.object({ id: z.string() }))
  .handler(async ({ context: { c }, input: { id } }) => {
    const db = c.env.DB;
    const doc = await db
      .prepare(
        `SELECT d.version, (SELECT prev.id FROM documents prev
       WHERE prev.catalog_entry_id=d.catalog_entry_id AND prev.version<d.version
       ORDER BY prev.version DESC LIMIT 1) AS previous
       FROM accessible_versions d WHERE d.id=? AND d.status='current'`,
      )
      .bind(id)
      .first<{ version: number; previous: string | null }>();
    if (!doc) throw new ORPCError("NOT_FOUND");
    if (!doc.previous) return { version: doc.version, changes: [] };
    const { results } = await db
      .prepare(
        `WITH numbered AS (
        SELECT id,document_id,ordinal,text,text_hash,kind,
          row_number() OVER (PARTITION BY document_id,text_hash,kind ORDER BY ordinal) AS occurrence
        FROM passages WHERE document_id IN (?1,?2)
      )
      SELECT p.id,p.ordinal,p.text FROM numbered p
      WHERE p.document_id=?1 AND NOT EXISTS (
        SELECT 1 FROM numbered old WHERE old.document_id=?2 AND old.text_hash=p.text_hash
          AND old.kind=p.kind AND old.occurrence=p.occurrence
      ) ORDER BY p.ordinal`,
      )
      .bind(id, doc.previous)
      .all<{ id: string; ordinal: number; text: string }>();
    return { version: doc.version, changes: results };
  });

export const revisions = { revision };
