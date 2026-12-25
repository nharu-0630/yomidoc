import { procedure } from "./procedure";
const day = "date('now','+9 hours')";

type Target = {
  documentId: string;
  title: string;
  read: number;
  checks: number;
};
type Reviews = { due: number; reviewed: number; nextDue: string | null };

export const today = procedure
  .route({ method: "GET", path: "/session/today" })
  .handler(async ({ context: { c } }) => {
    const { DB } = c.env,
      user = c.get("user").id;
    const [targetResult, reviewsResult] = await DB.batch([
      DB.prepare(`SELECT d.id documentId,d.title,
      (r.completed_at IS NOT NULL AND date(r.updated_at,'+9 hours')=${day}) read,
      (SELECT count(*) FROM quiz_attempts q WHERE q.user_id=?1 AND q.document_id=d.id
      AND q.answer IS NOT NULL AND q.answer!='' AND date(q.created_at,'+9 hours')=${day}) checks
      FROM path_items i JOIN catalog_entries e ON e.id=i.catalog_entry_id
      JOIN published d ON d.id=e.current_document_id
      LEFT JOIN reading_progress r ON r.user_id=?1 AND r.document_id=d.id
      LEFT JOIN daily_sessions s ON s.user_id=?1 AND s.date=${day}
      ORDER BY coalesce(json_extract(s.plan,'$.reading')=d.id,0) DESC,
        coalesce(date(r.completed_at,'+9 hours')=${day},0) DESC,
        r.completed_at IS NULL DESC, r.updated_at DESC, d.sort_order,i.ordinal LIMIT 1`).bind(
        user,
      ),
      DB.prepare(`SELECT count(*) FILTER (WHERE v.due_at<=?2) due,min(v.due_at) nextDue,
      (SELECT count(*) FROM review_log l JOIN vocabulary w ON l.vocabulary_id=w.id JOIN accessible_versions d ON d.id=w.document_id
      WHERE l.user_id=?1 AND date(l.reviewed_at,'+9 hours')=${day}) reviewed
      FROM vocabulary v JOIN accessible_versions av ON av.id=v.document_id WHERE v.user_id=?1`).bind(
        user,
        new Date().toISOString(),
      ),
    ]);
    const target = targetResult.results[0] as Target | undefined;
    const reviews = reviewsResult.results[0] as Reviews;
    const complete = !!(
      target?.read &&
      target.checks &&
      (!reviews.due || reviews.reviewed)
    );
    if (target) {
      await DB.prepare(`INSERT INTO daily_sessions(id,user_id,date,plan,completed_at)
      VALUES(lower(hex(randomblob(16))),?1,${day},json_object('reading',?2,'review','due','check',?2),?3)
      ON CONFLICT(user_id,date) DO UPDATE SET plan=excluded.plan,completed_at=CASE
        WHEN excluded.completed_at IS NOT NULL THEN coalesce(daily_sessions.completed_at,excluded.completed_at)
        WHEN ?4=0 THEN NULL ELSE daily_sessions.completed_at END`)
        .bind(
          user,
          target.documentId,
          complete ? new Date().toISOString() : null,
          target.read,
        )
        .run();
    }
    const { results: week } = await DB.prepare(
      `WITH RECURSIVE week(day) AS (SELECT date('now','+9 hours','-6 days') UNION ALL
     SELECT date(day,'+1 day') FROM week WHERE day<${day})
     SELECT day AS date,s.completed_at IS NOT NULL AS complete FROM week LEFT JOIN daily_sessions s ON s.date=week.day AND s.user_id=? ORDER BY day`,
    )
      .bind(user)
      .all<{ date: string; complete: number }>();
    return { target: target ?? null, reviews, week };
  });
