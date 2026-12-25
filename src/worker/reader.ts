import { ORPCError } from "@orpc/server";
import { ulid } from "ulid";
import { z } from "zod";
import type { Entry, Passage } from "../../preprocess/schema";
import { words } from "../shared/search";
import { procedure } from "./procedure";

const catalogQuery = z.object({
  provider: z.string().trim().optional(),
  service: z.string().trim().optional(),
  category: z.string().trim().optional(),
  q: z.string().trim().default(""),
});

function catalogFilters(query: z.infer<typeof catalogQuery>) {
  const fields = (["provider", "service", "category"] as const).filter(
    (key) => query[key],
  );
  return {
    sql:
      fields.map((key) => `d.${key} = ? COLLATE NOCASE`).join(" AND ") || "1",
    params: fields.map((key) => query[key]),
  };
}

type DocumentRow = Pick<
  Entry,
  "id" | "provider" | "service" | "category" | "title" | "sourceUrl"
> & {
  fetchedAt: string;
  excerpt: string;
  progressRatio: number;
  status: "reading" | "completed";
  lastPassageId: string | null;
};

const documentQuery = `
  SELECT d.id, d.provider, d.service, d.category, d.title, d.source_url AS sourceUrl,
         d.fetched_at AS fetchedAt, d.excerpt, coalesce(r.progress_ratio, 0) AS progressRatio,
         coalesce(r.status,'reading') AS status, r.last_passage_id AS lastPassageId
  FROM published d
  LEFT JOIN reading_progress r ON r.document_id = d.id AND r.user_id = ?`;

const catalog = procedure
  .route({ method: "GET", path: "/catalog" })
  .input(catalogQuery)
  .handler(async ({ context: { c }, input }) => {
    const { sql, params } = catalogFilters(input);
    const { results } = await c.env.DB.prepare(
      `${documentQuery}
    WHERE ${sql} AND instr(lower(d.title || ' ' || d.service || ' ' || d.category || ' ' || d.provider), lower(?)) > 0
    ORDER BY d.sort_order, d.id`,
    )
      .bind(c.get("user").id, ...params, input.q)
      .all<DocumentRow>();
    return results;
  });

const headingPath = z.array(z.string());
const document = procedure
  .route({ method: "GET", path: "/documents/{id}" })
  .input(z.object({ id: z.string() }))
  .handler(async ({ context: { c }, input }) => {
    const row = await c.env.DB.prepare(
      `SELECT doc.*, (
         SELECT json_group_array(json(p.heading_path) ORDER BY p.ordinal)
         FROM passages p WHERE p.document_id = doc.id AND p.kind = 'heading'
       ) AS sections FROM (${documentQuery} WHERE d.id = ?) doc`,
    )
      .bind(c.get("user").id, input.id)
      .first<DocumentRow & { sections: string }>();
    if (!row) throw new ORPCError("NOT_FOUND");
    return {
      ...row,
      sections: z.array(headingPath).parse(JSON.parse(row.sections)),
    };
  });

const sentences = z.array(
  z.object({ id: z.string(), text: z.string(), ordinal: z.number() }),
);
type PassageRow = Pick<Passage, "id" | "kind" | "text" | "ordinal"> & {
  headingPath: string;
  sentences: string;
};
const passages = procedure
  .route({ method: "GET", path: "/documents/{id}/passages" })
  .input(z.object({ id: z.string(), section: z.string().default("") }))
  .handler(async ({ context: { c }, input: { id, section } }) => {
    const { results } = await c.env.DB.prepare(
      `
    SELECT p.id, p.kind, p.text, p.heading_path AS headingPath, p.ordinal,
           (SELECT json_group_array(json_object('id',s.id,'text',s.text,'ordinal',s.ordinal) ORDER BY s.ordinal)
            FROM sentences s WHERE s.passage_id = p.id) AS sentences
    FROM published d LEFT JOIN passages p ON p.document_id = d.id
      AND (? = '' OR ? IN (SELECT value FROM json_each(p.heading_path)))
    WHERE d.id = ? ORDER BY p.ordinal`,
    )
      .bind(section, section, id)
      .all<PassageRow | { id: null }>();
    if (!results.length) throw new ORPCError("NOT_FOUND");
    return results
      .filter((row) => row.id !== null)
      .map((row) => ({
        ...row,
        headingPath: headingPath.parse(JSON.parse(row.headingPath)),
        sentences: sentences.parse(JSON.parse(row.sentences)),
      }));
  });

const progress = procedure
  .route({ method: "PUT", path: "/documents/{id}/progress" })
  .input(
    z
      .object({
        id: z.string(),
        lastPassageId: z.string().min(1).optional(),
        progressRatio: z.number().min(0).max(1).optional(),
        status: z.enum(["reading", "completed"]).optional(),
      })
      .refine(({ lastPassageId, progressRatio, status }) =>
        lastPassageId === undefined
          ? progressRatio === undefined && !!status
          : progressRatio !== undefined,
      ),
  )
  .handler(
    async ({
      context: { c },
      input: { id, lastPassageId, progressRatio, status },
    }) => {
      const { DB } = c.env,
        user = c.get("user").id;
      const save = DB.prepare(
        `INSERT INTO reading_progress (user_id, document_id, last_passage_id, progress_ratio, status, completed_at)
          SELECT ?1,d.id,?6,coalesce(?2,0),coalesce(?3,'reading'),CASE WHEN ?3='completed' THEN ?4 END
          FROM published d WHERE d.id=?5 AND (?6 IS NULL OR EXISTS(
            SELECT 1 FROM passages p WHERE p.document_id=d.id AND p.id=?6))
          ON CONFLICT(user_id,document_id) DO UPDATE SET
            last_passage_id=coalesce(?6,reading_progress.last_passage_id),
            progress_ratio=coalesce(?2,reading_progress.progress_ratio),
            updated_at=excluded.updated_at,status=coalesce(?3,reading_progress.status),
            completed_at=CASE ?3
              WHEN 'completed' THEN coalesce(reading_progress.completed_at,excluded.completed_at)
              WHEN 'reading' THEN NULL ELSE reading_progress.completed_at END`,
      ).bind(
        user,
        progressRatio ?? null,
        status ?? null,
        new Date().toISOString(),
        id,
        lastPassageId ?? null,
      );
      const statements = [save];
      if (status)
        statements.push(
          DB.prepare(
            `INSERT INTO path_progress(user_id,path_id,current_item_id)
          SELECT DISTINCT ?1, item.path_id, (
            SELECT pi.id FROM path_items pi
            JOIN catalog_entries e ON e.id=pi.catalog_entry_id JOIN published d ON d.id=e.current_document_id
            LEFT JOIN reading_progress r ON r.document_id=d.id AND r.user_id=?1
            WHERE pi.path_id=item.path_id AND r.completed_at IS NULL ORDER BY pi.ordinal LIMIT 1
          ) FROM path_items item JOIN catalog_entries ce ON ce.id=item.catalog_entry_id
          JOIN published current ON current.id=ce.current_document_id
          WHERE current.id=?2 AND (?3 IS NULL OR EXISTS(
              SELECT 1 FROM passages WHERE document_id=?2 AND id=?3))
          ON CONFLICT(user_id,path_id) DO UPDATE SET current_item_id=excluded.current_item_id,updated_at=excluded.updated_at`,
          ).bind(user, id, lastPassageId ?? null),
        );
      const [{ meta }] = await DB.batch(statements);
      if (!meta.changes) throw new ORPCError("NOT_FOUND");
      return { ok: true };
    },
  );

const annotation = z.object({
  passageId: z.string().min(1),
  quote: z.string().trim().min(1),
  note: z.string().default(""),
  color: z.string().trim().min(1).max(32).default("yellow"),
});

const annotate = procedure
  .route({ method: "POST", path: "/annotations", successStatus: 201 })
  .input(annotation)
  .handler(
    async ({ context: { c }, input: { passageId, quote, note, color } }) => {
      const id = ulid();
      const { meta } = await c.env.DB.prepare(
        `
    INSERT INTO annotations (id, user_id, passage_id, quote, note, color)
    SELECT ?, ?, p.id, ?, ?, ? FROM passages p JOIN published d ON d.id = p.document_id
    WHERE p.id = ? AND instr(p.text, ?) > 0`,
      )
        .bind(id, c.get("user").id, quote, note, color, passageId, quote)
        .run();
      if (!meta.changes)
        throw new ORPCError("invalid_quote", {
          status: 400,
          message: "原文の一部を選択してください。",
        });
      return { id };
    },
  );

type AnnotationRow = z.infer<typeof annotation> & {
  id: string;
  documentId: string;
  title: string;
  previousText?: string;
};
const annotations = procedure
  .route({ method: "GET", path: "/annotations" })
  .input(catalogQuery.pick({ q: true }))
  .handler(async ({ context: { c }, input }) => {
    const { results } = await c.env.DB.prepare(
      `
    SELECT a.id, d.current_document_id AS documentId, a.orphaned_context AS previousText, a.passage_id AS passageId, a.quote, coalesce(a.note,'') AS note,
           a.color, d.title
    FROM annotations a JOIN passages p ON p.id = a.passage_id JOIN accessible_versions d ON d.id = p.document_id
    WHERE a.user_id = ? AND instr(lower(coalesce(a.note,'') || ' ' || a.quote || ' ' || d.title), lower(?)) > 0
    ORDER BY a.created_at DESC, a.id DESC`,
    )
      .bind(c.get("user").id, input.q)
      .all<AnnotationRow>();
    return results.map<AnnotationRow>(({ previousText, ...row }) =>
      previousText ? { ...row, previousText } : row,
    );
  });

const deleteAnnotation = procedure
  .route({ method: "DELETE", path: "/annotations/{id}" })
  .input(z.object({ id: z.string() }))
  .handler(async ({ context: { c }, input }) => {
    const { meta } = await c.env.DB.prepare(
      `
    DELETE FROM annotations WHERE id = ? AND user_id = ? AND EXISTS (
      SELECT 1 FROM passages p JOIN accessible_versions d ON d.id = p.document_id
      WHERE p.id = annotations.passage_id)`,
    )
      .bind(input.id, c.get("user").id)
      .run();
    if (!meta.changes) throw new ORPCError("NOT_FOUND");
    return { ok: true };
  });

type SearchRow = {
  passageId: string;
  documentId: string;
  title: string;
  text: string;
  translation: string | null;
};
const search = procedure
  .route({ method: "GET", path: "/search" })
  .input(catalogQuery)
  .handler(async ({ context: { c }, input }) => {
    const tokens = words(input.q.slice(0, 200)).slice(0, 12);
    if (!tokens.length) return [];
    const { sql, params } = catalogFilters(input);
    const match = tokens
      .map((t) => '"' + t.replaceAll('"', '""') + '"')
      .join(" AND ");
    const { results } = await c.env.DB.prepare(
      `SELECT p.id AS passageId,d.id AS documentId,d.title,p.text,
(SELECT content FROM artifacts WHERE passage_id=p.id AND kind='translation' AND granularity='paragraph') AS translation
FROM passages_fts JOIN passages p ON p.id=passages_fts.passage_id JOIN published d ON d.id=p.document_id
WHERE passages_fts MATCH ? AND ${sql} ORDER BY rank,d.sort_order,p.ordinal LIMIT 100`,
    )
      .bind(match, ...params)
      .all<SearchRow>();
    return results;
  });

export const reader = {
  catalog,
  document,
  passages,
  progress,
  annotations,
  annotate,
  deleteAnnotation,
  search,
};
