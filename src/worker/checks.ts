import { adjustSupport } from "./coaching";
import { ORPCError } from "@orpc/server";
import { ulid } from "ulid";
import { z } from "zod";
import type { question } from "../../preprocess/schema";
import { generate, type Source } from "./ai/model";
import { denied } from "./ai/routes";
import { procedure } from "./procedure";

type Question = z.infer<typeof question>;
type Mastery = {
  id: string;
  name: string;
  score: number;
  attempts: number;
};

async function mastery(db: D1Database, user: string, document: string) {
  const { results } = await db
    .prepare(
      `SELECT m.concept_id AS id, c.name, m.score, m.attempts
     FROM concept_mastery m JOIN concepts c ON c.id=m.concept_id
     JOIN document_concepts dc ON dc.concept_id=m.concept_id
     WHERE m.user_id=? AND dc.document_id=? ORDER BY m.score, c.name`,
    )
    .bind(user, document)
    .all<Mastery>();
  return results;
}

const quiz = procedure
  .route({ method: "POST", path: "/quiz" })
  .input(z.object({ documentId: z.string(), section: z.string().min(1) }))
  .handler(async ({ context: { c }, input: { documentId, section } }) => {
    const { DB } = c.env,
      user = c.get("user").id;
    const row = await DB.prepare(
      `SELECT p.heading_path AS path, d.source_url AS sourceUrl FROM published d
       JOIN passages p ON p.document_id=d.id WHERE d.id=? AND p.id=?`,
    )
      .bind(documentId, section)
      .first<{ path: string; sourceUrl: string }>();
    if (!row) throw new ORPCError("NOT_FOUND");
    const path: string[] = JSON.parse(row.path);
    const { results } = await DB.prepare(
      "SELECT content FROM artifacts WHERE document_id=? AND kind='quiz' ORDER BY rowid",
    )
      .bind(documentId)
      .all<{ content: string }>();
    const questions = results
      .map(({ content }): Question => JSON.parse(content))
      .filter((q) => path.every((h, i) => q.sectionHeadingPath[i] === h))
      .map((q) => ({ attemptId: ulid(), q }));
    if (questions.length)
      await DB.batch(
        questions.map(({ attemptId, q }) =>
          DB.prepare(
            "INSERT INTO quiz_attempts(id,user_id,document_id,passage_id,question,concept_id) VALUES(?,?,?,?,?,?)",
          ).bind(
            attemptId,
            user,
            documentId,
            q.citations[0],
            JSON.stringify(q),
            q.conceptIds[0] ?? null,
          ),
        ),
      );
    return {
      title: path.at(-1),
      sourceUrl: row.sourceUrl,
      mastery: await mastery(DB, user, documentId),
      questions: questions.map(
        ({ attemptId, q: { type, prompt, choices } }) => ({
          attemptId,
          type,
          prompt,
          choices,
        }),
      ),
    };
  });

const answerQuiz = procedure
  .route({ method: "POST", path: "/quiz/{attemptId}/answer" })
  .input(
    z.object({
      attemptId: z.string(),
      answer: z.union([
        z.number().int().nonnegative(),
        z.string().trim().min(1).max(1000),
      ]),
    }),
  )
  .handler(async ({ context: { c }, input: { attemptId, answer } }) => {
    const { DB } = c.env,
      user = c.get("user").id;
    const attempt = await DB.prepare(
      `SELECT a.question, a.document_id AS documentId FROM quiz_attempts a
       JOIN published d ON d.id=a.document_id
       WHERE a.id=? AND a.user_id=? AND a.answer IS NULL`,
    )
      .bind(attemptId, user)
      .first<{ question: string; documentId: string }>();
    if (!attempt) throw new ORPCError("NOT_FOUND");
    const { documentId } = attempt;
    const q: Question = JSON.parse(attempt.question);
    if (
      q.type === "free_text"
        ? typeof answer !== "string"
        : typeof answer !== "number" || !q.choices?.[answer]
    ) {
      throw new ORPCError("BAD_REQUEST");
    }
    const { results: sources } = await DB.prepare(
      `SELECT id,text FROM passages WHERE document_id=? AND id IN (SELECT value FROM json_each(?)) ORDER BY ordinal`,
    )
      .bind(documentId, JSON.stringify(q.citations))
      .all<Source>();
    if (!sources.length) throw new ORPCError("NOT_FOUND");
    const claim = await DB.prepare(
      "UPDATE quiz_attempts SET answer='' WHERE id=? AND user_id=? AND answer IS NULL",
    )
      .bind(attemptId, user)
      .run();
    if (!claim.meta.changes) throw new ORPCError("CONFLICT");
    try {
      const correct =
        typeof answer === "number" ? answer === q.answerIndex : null;
      const result =
        typeof answer === "string"
          ? await generate(c, "free_text_feedback", sources, {
              prompt: q.prompt,
              rubric: q.explanation,
              learnerAnswer: answer,
            })
          : null;
      if (typeof result === "string") return await denied(c, result);
      const feedback = {
        correct,
        answerIndex: q.answerIndex,
        explanation: q.explanation,
        citations: sources.map((s) => s.id),
        ai: result,
      };
      const statements = [
        DB.prepare(
          "UPDATE quiz_attempts SET answer=?,correct=?,feedback=? WHERE id=? AND user_id=?",
        ).bind(
          String(answer),
          correct === null ? null : Number(correct),
          JSON.stringify(feedback),
          attemptId,
          user,
        ),
      ];
      if (correct !== null)
        for (const id of new Set(q.conceptIds)) {
          statements.push(
            DB.prepare(
              `INSERT INTO concept_mastery(user_id,concept_id,score,attempts) VALUES(?,?,?,1)
           ON CONFLICT(user_id,concept_id) DO UPDATE SET
           score=(score*attempts+excluded.score)/(attempts+1),attempts=attempts+1,updated_at=CURRENT_TIMESTAMP`,
            ).bind(user, id, Number(correct)),
          );
        }
      await DB.batch(statements);
      const support =
        correct === null ? null : await adjustSupport(c).catch(() => null);
      return {
        ...feedback,
        support,
        mastery: await mastery(DB, user, documentId),
      };
    } catch (error) {
      await DB.prepare(
        "UPDATE quiz_attempts SET answer=NULL WHERE id=? AND user_id=? AND answer=''",
      )
        .bind(attemptId, user)
        .run();
      throw error;
    }
  });

export const checks = { quiz, answerQuiz };
