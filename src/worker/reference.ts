import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { procedure } from "./procedure";

type Term = {
  id: string;
  term: string;
  translation: string;
  definition: string;
  source: string;
  note: string;
};

const glossary = procedure
  .route({ method: "GET", path: "/glossary" })
  .handler(async ({ context: { c } }) => {
    const { results } = await c.env.DB.prepare(
      `SELECT g.id, g.term, g.translation, g.definition, g.source, coalesce(n.note, '') AS note
       FROM glossary g LEFT JOIN glossary_notes n ON n.glossary_id=g.id AND n.user_id=?
       WHERE g.active=1 ORDER BY g.term COLLATE NOCASE, g.id`,
    )
      .bind(c.get("user").id)
      .all<Term>();
    return results;
  });

const glossaryNote = procedure
  .route({ method: "PUT", path: "/glossary/{id}/note" })
  .input(z.strictObject({ id: z.string(), note: z.string().trim().max(2000) }))
  .handler(async ({ context: { c }, input: { id, note } }) => {
    const user = c.get("user").id;
    const result = note
      ? await c.env.DB.prepare(
          `INSERT INTO glossary_notes(user_id,glossary_id,note)
           SELECT ?,id,? FROM glossary WHERE id=? AND active=1
           ON CONFLICT(user_id,glossary_id) DO UPDATE SET note=excluded.note
           RETURNING glossary_id`,
        )
          .bind(user, note, id)
          .first()
      : (
          await c.env.DB.batch([
            c.env.DB.prepare(
              "SELECT id FROM glossary WHERE id=? AND active=1",
            ).bind(id),
            c.env.DB.prepare(
              "DELETE FROM glossary_notes WHERE user_id=? AND glossary_id IN (SELECT id FROM glossary WHERE id=? AND active=1)",
            ).bind(user, id),
          ])
        )[0].results[0];
    if (!result) throw new ORPCError("NOT_FOUND");
    return { id, note };
  });
export const reference = { glossary, glossaryNote };
