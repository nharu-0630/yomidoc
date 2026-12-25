import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { generate, type Answer } from "./ai/model";
import { denied } from "./ai/routes";
import { procedure } from "./procedure";

const signals = `WITH latest_quiz AS (
    SELECT q.*,row_number() OVER(PARTITION BY q.concept_id ORDER BY q.rowid DESC) position
    FROM quiz_attempts q WHERE q.user_id=?1 AND q.correct IS NOT NULL
  ), candidates AS (
    SELECT 'review' kind,'quiz_miss' code,q.id event,q.concept_id concept,
           d.id target,q.passage_id passage
    FROM latest_quiz q JOIN published d ON d.id=q.document_id
    WHERE q.position=1 AND q.correct=0
    UNION ALL
    SELECT 'review','vocabulary_difficulty',v.id||':'||v.reps,dc.concept_id,d.id,
      CASE WHEN v.document_id=d.id THEN s.passage_id END
    FROM vocabulary v JOIN accessible_versions av ON v.document_id=av.id
    JOIN published d ON d.id=av.current_document_id
    JOIN sentences s ON s.id=v.sentence_id JOIN document_concepts dc ON dc.document_id=d.id
    WHERE v.user_id=?1 AND v.state='learning' AND v.last_grade IN ('again','hard')
    UNION ALL
    SELECT 'extra_reading','compare_after_reading',r.document_id,c.counterpart_concept_id,peer.id,NULL
    FROM reading_progress r JOIN published d ON d.id=r.document_id
    JOIN document_concepts dc ON dc.document_id=d.id JOIN concepts c ON c.id=dc.concept_id
    JOIN document_concepts peer_concept ON peer_concept.concept_id=c.counterpart_concept_id
    JOIN published peer ON peer.id=peer_concept.document_id
    WHERE r.user_id=?1 AND r.completed_at IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM reading_progress other WHERE other.user_id=?1 AND other.document_id=peer.id AND other.completed_at IS NOT NULL)
  ), ranked AS (
    SELECT *,row_number() OVER(PARTITION BY concept ORDER BY CASE code
      WHEN 'quiz_miss' THEN 1 WHEN 'vocabulary_difficulty' THEN 2 ELSE 3 END,event DESC) priority
    FROM candidates
  ), active AS (
    SELECT r.*,e.id entry,coalesce(r.passage,(
      SELECT id FROM passages p WHERE p.document_id=r.target AND p.kind='paragraph' ORDER BY ordinal LIMIT 1
    )) source FROM ranked r JOIN catalog_entries e ON e.current_document_id=r.target WHERE priority=1
  )`;
type Proposal = {
  id: string;
  kind: "review" | "extra_reading";
  status: "pending" | "accepted";
  concept: string;
  title: string;
  documentId: string;
  passageId: string;
  sourceUrl: string;
  code: "quiz_miss" | "vocabulary_difficulty" | "compare_after_reading";
  wording: string | null;
  text: string;
};
async function active(db: D1Database, user: string, id: string | null = null) {
  return (
    await db
      .prepare(
        signals +
          `
    SELECT p.id,p.kind,p.status,c.name concept,d.title,d.id documentId,s.id passageId,
           d.source_url sourceUrl,a.code,s.text,json_extract(p.reason,'$.wording') wording
    FROM active a JOIN path_proposals p ON p.user_id=?1 AND p.concept_id=a.concept
      AND p.catalog_entry_id=a.entry AND json_extract(p.reason,'$.event')=a.event AND json_extract(p.reason,'$.source')=a.source
    JOIN published d ON d.id=a.target JOIN passages s ON s.id=a.source AND s.document_id=d.id
    JOIN concepts c ON c.id=a.concept WHERE p.status!='deferred' AND (?2 IS NULL OR p.id=?2)
    ORDER BY p.status,p.kind DESC,d.sort_order`,
      )
      .bind(user, id)
      .all<Proposal>()
  ).results;
}

const proposals = procedure
  .route({ method: "GET", path: "/paths/proposals" })
  .handler(async ({ context: { c } }) => {
    const { DB } = c.env,
      user = c.get("user").id;
    await DB.prepare(
      signals +
        `
      INSERT INTO path_proposals(id,user_id,kind,catalog_entry_id,concept_id,reason)
      SELECT lower(hex(randomblob(16))),?1,a.kind,a.entry,a.concept,json_object('code',a.code,'event',a.event,'source',a.source)
      FROM active a WHERE a.source IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM path_proposals p WHERE p.user_id=?1 AND p.concept_id=a.concept AND p.catalog_entry_id=a.entry
        AND json_extract(p.reason,'$.event')=a.event AND json_extract(p.reason,'$.source')=a.source)`,
    )
      .bind(user)
      .run();
    return (await active(DB, user)).map(({ text: _text, wording, ...p }) => ({
      ...p,
      wording: wording ? (JSON.parse(wording) as Answer) : null,
    }));
  });
const item = z.object({ id: z.string() });
function decide(action: "accept" | "defer") {
  const status = action === "accept" ? "accepted" : "deferred";
  return procedure
    .route({ method: "POST", path: `/paths/proposals/{id}/${action}` })
    .input(item)
    .handler(async ({ context: { c }, input }) => {
      const { DB } = c.env,
        user = c.get("user").id;
      const [proposal] = await active(DB, user, input.id);
      if (!proposal) throw new ORPCError("NOT_FOUND");
      const { meta } = await DB.prepare(
        "UPDATE path_proposals SET status=? WHERE user_id=? AND id=? AND status='pending'",
      )
        .bind(status, user, input.id)
        .run();
      if (!meta.changes) throw new ORPCError("CONFLICT");
      return { status };
    });
}

const wordProposal = procedure
  .route({ method: "POST", path: "/paths/proposals/{id}/reason" })
  .input(item)
  .handler(async ({ context: { c }, input }) => {
    const { DB } = c.env,
      user = c.get("user").id;
    const [p] = await active(DB, user, input.id);
    if (!p) throw new ORPCError("NOT_FOUND");
    if (p.wording) return JSON.parse(p.wording) as Answer;
    const lock =
      await DB.prepare(`UPDATE path_proposals SET reason=json_set(reason,'$.started',unixepoch())
      WHERE user_id=? AND id=? AND json_extract(reason,'$.wording') IS NULL
      AND coalesce(json_extract(reason,'$.started'),0)<unixepoch()-120`)
        .bind(user, p.id)
        .run();
    if (!lock.meta.changes) throw new ORPCError("CONFLICT");
    try {
      const result = await generate(
        c,
        "proposal_wording",
        [{ id: p.passageId, text: p.text }],
        { concept: p.concept, reasonCode: p.code },
      );
      if (typeof result === "string") return await denied(c, result);
      await DB.prepare(
        `UPDATE path_proposals SET reason=json_set(json_remove(reason,'$.started'),'$.wording',json(?)) WHERE user_id=? AND id=?`,
      )
        .bind(JSON.stringify(result), user, p.id)
        .run();
      return result;
    } catch (error) {
      await DB.prepare(
        "UPDATE path_proposals SET reason=json_remove(reason,'$.started') WHERE user_id=? AND id=?",
      )
        .bind(user, p.id)
        .run();
      throw error;
    }
  });
export const adjustments = {
  proposals,
  acceptProposal: decide("accept"),
  deferProposal: decide("defer"),
  wordProposal,
};
