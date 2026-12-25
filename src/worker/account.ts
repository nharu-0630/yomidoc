import { ORPCError } from "@orpc/server";
import { ulid } from "ulid";
import { z } from "zod";
import { procedure } from "./procedure";

const collections = {
  vocabulary: `SELECT t.*,s.text AS sentence,p.title,d.source_url FROM vocabulary t
    LEFT JOIN accessible_versions p ON p.id=t.document_id LEFT JOIN documents d ON d.id=p.id
    LEFT JOIN sentences s ON s.id=t.sentence_id AND p.id IS NOT NULL`,
  review_log: "SELECT t.* FROM review_log t",
  annotations: `SELECT t.id,t.passage_id,p.document_id,t.note,t.color,t.created_at,d.title,doc.source_url,
    CASE WHEN d.id IS NOT NULL THEN t.quote END AS quote,
    CASE WHEN d.id IS NOT NULL THEN t.orphaned_context END AS orphaned_context FROM annotations t
    LEFT JOIN passages p ON p.id=t.passage_id LEFT JOIN accessible_versions d ON d.id=p.document_id
    LEFT JOIN documents doc ON doc.id=d.id`,
  glossary_notes: `SELECT t.*,g.term,g.translation FROM glossary_notes t
    LEFT JOIN glossary g ON g.id=t.glossary_id AND g.active=1`,
  conversations: `SELECT t.id,t.scope,t.document_id,t.passage_id,t.created_at,
    CASE WHEN d.id IS NOT NULL THEN t.selection END AS selection
    FROM conversations t LEFT JOIN accessible_versions d ON d.id=t.document_id`,
  messages: `SELECT t.id,t.conversation_id,t.role,t.created_at,t.route,t.citations,
    CASE WHEN t.role='user' OR NOT EXISTS (
      SELECT 1 FROM json_each(t.citations) j LEFT JOIN passages p ON p.id=j.value
      LEFT JOIN accessible_versions d ON d.id=p.document_id WHERE d.id IS NULL
    ) THEN t.content END AS content FROM messages t`,
  reading_progress: `SELECT t.*,d.title,d.source_url FROM reading_progress t
    LEFT JOIN published d ON d.id=t.document_id`,
  concept_mastery: `SELECT t.*,c.name FROM concept_mastery t LEFT JOIN concepts c ON c.id=t.concept_id`,
  quiz_attempts: `SELECT t.id,t.document_id,t.passage_id,t.concept_id,t.created_at,t.answer,t.correct,
    CASE WHEN d.id IS NOT NULL THEN t.feedback END AS feedback,
    CASE WHEN d.id IS NOT NULL THEN json_extract(t.question,'$.prompt') END AS prompt,
    CASE WHEN d.id IS NOT NULL THEN json_extract(t.question,'$.choices') END AS choices
    FROM quiz_attempts t LEFT JOIN accessible_versions d ON d.id=t.document_id`,
  diagnostic_results: "SELECT t.* FROM diagnostic_results t",
  path_progress: `SELECT t.*,p.title FROM path_progress t LEFT JOIN learning_paths p ON p.id=t.path_id`,
  path_proposals: "SELECT t.* FROM path_proposals t",
  daily_sessions: "SELECT t.* FROM daily_sessions t",
  fade_progress:
    "SELECT t.fade_attempts,t.fade_correct FROM (SELECT id AS user_id, rowid,fade_attempts,fade_correct FROM users) t",
  support_history: "SELECT t.* FROM support_history t",
  artifact_reports: "SELECT t.* FROM artifact_reports t",
  ai_usage: "SELECT t.* FROM ai_usage t",
  ai_allocations: "SELECT t.* FROM ai_allocations t",
};

function decode(row: Record<string, unknown>) {
  const parsed = { ...row };
  for (const key of ["citations", "choices", "feedback", "answers", "plan"]) {
    if (typeof row[key] === "string") parsed[key] = JSON.parse(row[key]);
  }
  if (row.role === "assistant" && typeof row.content === "string")
    parsed.content = JSON.parse(row.content);
  return parsed;
}

const exportLearning = procedure
  .route({ method: "GET", path: "/me/export" })
  .handler(async ({ context: { c } }) => {
    const { DB } = c.env;
    const { id, email, displayName, levelBand, settings } = c.get("user");
    const entries = Object.entries(collections);
    const results = await DB.batch<Record<string, unknown>>(
      entries.map(([, query]) =>
        DB.prepare(query + " WHERE t.user_id=? ORDER BY t.rowid").bind(id),
      ),
    );
    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      profile: { email, displayName, levelBand, settings },
      data: Object.fromEntries(
        entries.map(([name], i) => [name, results[i].results.map(decode)]),
      ),
    };
  });

const deleteAccount = procedure
  .route({ method: "DELETE", path: "/me" })
  .input(z.strictObject({}).optional())
  .handler(async ({ context: { c } }) => {
    const { DB } = c.env;
    const { id, email, authMode } = c.get("user");
    const actionId = ulid();
    const [approval] = await DB.batch([
      DB.prepare(`INSERT INTO audit_log(id,actor_user_id,action,target,detail)
        SELECT ?,u.id,'allowlist.remove',u.email,'{}'
        FROM users u JOIN allowlist a ON a.email=u.email
        WHERE u.id=? AND u.email=? AND (?='access' OR EXISTS (
          SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.id=? AND s.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        )) AND (u.role!='operator' OR EXISTS (
          SELECT 1 FROM users JOIN allowlist USING(email) WHERE role='operator' AND id<>u.id
        ))`).bind(actionId, id, email, authMode, c.get("session") ?? null),
      DB.prepare(
        "DELETE FROM allowlist WHERE email=(SELECT target FROM audit_log WHERE id=?)",
      ).bind(actionId),
      DB.prepare(
        "DELETE FROM users WHERE id=(SELECT actor_user_id FROM audit_log WHERE id=?)",
      ).bind(actionId),
      DB.prepare(
        "UPDATE audit_log SET target='削除済み' WHERE target=? AND EXISTS (SELECT 1 FROM audit_log WHERE id=?)",
      ).bind(email, actionId),
    ]);
    if (!approval.meta.changes)
      throw new ORPCError("CONFLICT", {
        message:
          "削除できません。最後の運営者は別の利用者に運営権限を付与してから削除してください。",
      });
    return { deleted: true };
  });

export const account = { exportLearning, deleteAccount };
