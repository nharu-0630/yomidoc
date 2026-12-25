import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { procedure } from "./procedure";
import { adjustments } from "./proposals";
import { today } from "./today";

type Row = {
  pathId: string;
  pathTitle: string;
  goal: string;
  id: string;
  ordinal: number;
  objective: string;
  prerequisites: string;
  documentId: string;
  title: string;
  category: string;
  service: string;
  completedAt: string | null;
  progressRatio: number;
  counterpartId: string | null;
  counterpartTitle: string | null;
};
async function loadPaths(
  db: D1Database,
  user: string,
  id: string | null = null,
) {
  const { results } = await db
    .prepare(
      `SELECT l.id pathId,l.title pathTitle,l.goal,i.id,i.ordinal,i.objective,
     (SELECT json_group_array(c.name) FROM json_each(i.prerequisite_concept_ids) j JOIN concepts c ON c.id=j.value) prerequisites,
     d.id documentId,d.title,d.category,d.service,r.completed_at completedAt,coalesce(r.progress_ratio,0) progressRatio,
     peer.id counterpartId,peer.title counterpartTitle
   FROM learning_paths l JOIN path_items i ON i.path_id=l.id
   JOIN catalog_entries e ON e.id=i.catalog_entry_id JOIN published d ON d.id=e.current_document_id
   LEFT JOIN reading_progress r ON r.user_id=?1 AND r.document_id=d.id
   LEFT JOIN published peer ON peer.id=(
     SELECT other.document_id FROM document_concepts dc JOIN concepts c ON c.id=dc.concept_id
     JOIN document_concepts other ON other.concept_id=c.counterpart_concept_id
     JOIN published valid ON valid.id=other.document_id WHERE dc.document_id=d.id LIMIT 1
   )
   WHERE (?2 IS NULL OR l.id=?2) ORDER BY l.id='intro' DESC,l.id,i.ordinal`,
    )
    .bind(user, id)
    .all<Row>();
  return [...new Set(results.map((row) => row.pathId))].map((pathId) => {
    const rows = results.filter((row) => row.pathId === pathId);
    const items = rows.map(
      ({
        pathId: _path,
        pathTitle: _title,
        goal: _goal,
        prerequisites,
        ...item
      }) => ({ ...item, prerequisites: JSON.parse(prerequisites) as string[] }),
    );
    const total = items.length,
      completed = items.filter((i) => i.completedAt).length;
    return {
      id: pathId,
      title: rows[0].pathTitle,
      goal: rows[0].goal,
      items,
      total,
      completed,
      completionRate: completed / total,
      next: items.find((i) => !i.completedAt) ?? null,
    };
  });
}
const learningPaths = procedure
  .route({ method: "GET", path: "/paths" })
  .handler(({ context: { c } }) => loadPaths(c.env.DB, c.get("user").id));
const learningPath = procedure
  .route({ method: "GET", path: "/paths/{id}" })
  .input(z.object({ id: z.string() }))
  .handler(async ({ context: { c }, input }) => {
    const [path] = await loadPaths(c.env.DB, c.get("user").id, input.id);
    if (!path) throw new ORPCError("NOT_FOUND");
    return path;
  });
type Concept = {
  id: string;
  name: string;
  documentId: string;
  score: number;
  attempts: number;
  passageId: string | null;
};
const dashboard = procedure
  .route({ method: "GET", path: "/dashboard" })
  .handler(async ({ context: { c } }) => {
    const { DB } = c.env,
      user = c.get("user").id;
    const counts = await DB.prepare(`
    SELECT count(*) total,count(r.completed_at) completed FROM published d
    LEFT JOIN reading_progress r ON r.document_id=d.id AND r.user_id=?`)
      .bind(user)
      .first<{ total: number; completed: number }>();
    const { results: mastery } = await DB.prepare(
      `SELECT m.concept_id id,c.name,dc.document_id documentId,m.score,m.attempts,
      (SELECT passage_id FROM quiz_attempts q WHERE q.user_id=m.user_id
       AND q.document_id=dc.document_id AND q.concept_id=m.concept_id AND q.correct=0 ORDER BY q.rowid DESC LIMIT 1) passageId
     FROM concept_mastery m JOIN concepts c ON c.id=m.concept_id JOIN document_concepts dc ON dc.concept_id=c.id
     JOIN published d ON d.id=dc.document_id WHERE m.user_id=? ORDER BY m.score,c.name`,
    )
      .bind(user)
      .all<Concept>();
    const { completed, total } = counts!;
    return {
      completed,
      total,
      completionRate: total ? completed / total : 0,
      mastery,
    };
  });

export const paths = {
  dashboard,
  learningPaths,
  ...adjustments,
  learningPath,
  today,
};
