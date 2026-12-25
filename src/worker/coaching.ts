import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { wordMatcher, type WordState } from "../shared/vocabulary";
import { procedure } from "./procedure";
import type { Ctx } from "./app";

export const baseline = `(fade_attempts,fade_correct)=(SELECT count(correct),coalesce(sum(correct),0) FROM quiz_attempts WHERE user_id=users.id)`;
const steps: Record<string, string> = {
  page: "section",
  section: "sentence",
  sentence: "paragraph",
  paragraph: "phrase",
  phrase: "word",
  word: "none",
};
async function readiness(c: Ctx) {
  const current = await c.env.DB.prepare(`
 SELECT count(q.correct) attempts, coalesce(sum(q.correct),0) correct, u.fade_attempts start, u.fade_correct initial,
 json_extract(u.support_defaults,'$.support') mode, json_extract(u.support_defaults,'$.fadeOut') enabled
 FROM users u LEFT JOIN quiz_attempts q ON q.user_id=u.id WHERE u.id=? GROUP BY u.id`)
    .bind(c.get("user").id)
    .first<{
      attempts: number;
      correct: number;
      start: number;
      initial: number;
      mode: string | null;
      enabled: number | null;
    }>();
  if (!current) throw new ORPCError("UNAUTHORIZED");
  const attempts = current.attempts - current.start,
    correct = current.correct - current.initial;
  const mode = current.mode ?? "none";
  const next =
    attempts >= 3 && correct / attempts >= 0.8 ? (steps[mode] ?? null) : null;
  return {
    attempts,
    correct,
    mode,
    next,
    enabled: !!current.enabled,
    start: current.start,
  };
}
export async function adjustSupport(c: Ctx, manual = false) {
  const status = await readiness(c);
  if (!status.next || (!manual && !status.enabled)) return null;
  const row = await c.env.DB.prepare(`
 UPDATE users SET support_defaults=json_set(support_defaults,'$.support',?1,'$.glosses',json('false')),
 fade_attempts=?2,fade_correct=(SELECT coalesce(sum(correct),0) FROM quiz_attempts WHERE user_id=users.id)
 WHERE id=?3 AND fade_attempts=?4 AND json_extract(support_defaults,'$.support')=?5
 AND (?6 OR json_extract(support_defaults,'$.fadeOut')=1)
 AND (SELECT count(correct) FROM quiz_attempts WHERE user_id=users.id)=?2 RETURNING id`)
    .bind(
      status.next,
      status.start + status.attempts,
      c.get("user").id,
      status.start,
      status.mode,
      Number(manual),
    )
    .first();
  return row ? status.next : null;
}
const reduceSupport = procedure
  .route({ method: "POST", path: "/me/support/reduce" })
  .handler(async ({ context: { c } }) => {
    const support = await adjustSupport(c, true);
    if (!support)
      throw new ORPCError("CONFLICT", {
        message: "最新の学習結果を確認してください。",
      });
    return { support };
  });
const recordSupport = procedure
  .route({ method: "POST", path: "/me/support/history" })
  .input(z.object({ passageId: z.string(), translated: z.boolean() }))
  .handler(async ({ context: { c }, input }) => {
    const row =
      await c.env.DB.prepare(`INSERT INTO support_history(user_id,day,passage_id,translated)
 SELECT ?,date('now','+9 hours'),p.id,? FROM passages p JOIN published d ON d.id=p.document_id WHERE p.kind='paragraph' AND p.id=?
 ON CONFLICT(user_id,day,passage_id) DO UPDATE SET translated=max(support_history.translated,excluded.translated) RETURNING day`)
        .bind(c.get("user").id, Number(input.translated), input.passageId)
        .first();
    if (!row) throw new ORPCError("NOT_FOUND");
    return { ok: true };
  });
const coaching = procedure
  .route({ method: "GET", path: "/me/support" })
  .handler(async ({ context: { c } }) => {
    const { results: weeks } =
      await c.env.DB.prepare(`WITH RECURSIVE weeks(week,n) AS (
 SELECT date('now','+9 hours','-6 days','weekday 1'),1 UNION ALL SELECT date(week,'-7 days'),n+1 FROM weeks WHERE n<4)
 SELECT week,count(h.day) total,count(h.day)-coalesce(sum(h.translated),0) independent FROM weeks
 LEFT JOIN support_history h ON user_id=? AND h.day>=week AND h.day<date(week,'+7 days')
 GROUP BY week ORDER BY week DESC`)
        .bind(c.get("user").id)
        .all<{ week: string; total: number; independent: number }>();
    return { ...(await readiness(c)), weeks };
  });
const recommendations = procedure
  .route({ method: "GET", path: "/recommendations" })
  .handler(async ({ context: { c } }) => {
    const user = c.get("user").id,
      db = c.env.DB;
    const [docs, terms] = await Promise.all([
      db
        .prepare(`WITH scores AS (
 SELECT dc.document_id,avg(m.score) mastery FROM document_concepts dc
 JOIN concepts c ON dc.concept_id=c.id
 LEFT JOIN concept_mastery m ON m.user_id=?1 AND m.concept_id IN (c.id,c.counterpart_concept_id)
 GROUP BY dc.document_id)
 SELECT d.id,d.title,d.service,cs.mastery,json_group_array(p.text ORDER BY p.ordinal) passages
 FROM published d JOIN passages p ON d.id=p.document_id AND p.kind!='code'
 LEFT JOIN scores cs ON cs.document_id=d.id
 WHERE NOT EXISTS(SELECT 1 FROM reading_progress r WHERE r.user_id=?1 AND r.document_id=d.id)
 GROUP BY d.id ORDER BY d.sort_order,d.id`)
        .bind(user)
        .all<{
          id: string;
          title: string;
          service: string;
          mastery: number | null;
          passages: string;
        }>(),
      db
        .prepare(
          "SELECT v.lemma,v.state FROM vocabulary v JOIN published d ON d.id=v.document_id WHERE user_id=?",
        )
        .bind(user)
        .all<{ lemma: string; state: WordState }>(),
    ]);
    const match = wordMatcher(terms.results);
    return docs.results
      .map(({ passages, ...doc }) => {
        let known = 0,
          total = 0;
        for (const text of JSON.parse(passages) as string[]) {
          const counts = match(text).counts;
          known += counts.known;
          total += counts.total;
        }
        const rate = total ? known / total : 0;
        const tentative = !known || doc.mastery === null;
        const reason = `既知語率 ${Math.round(rate * 100)}%（${known}/${total}語）・関連概念の習熟度 ${doc.mastery === null ? "未測定" : Math.round(doc.mastery * 100) + "%"}`;
        return { ...doc, rate, tentative, reason };
      })
      .sort(
        (a, b) =>
          Math.round(Math.abs(a.rate - 0.9) * 100) -
            Math.round(Math.abs(b.rate - 0.9) * 100) ||
          (b.mastery ?? -1) - (a.mastery ?? -1),
      )
      .slice(0, 3);
  });
export const coach = {
  coaching,
  reduceSupport,
  recordSupport,
  recommendations,
};
