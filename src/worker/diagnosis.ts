import { baseline } from "./coaching";
import { ORPCError } from "@orpc/server";
import { ulid } from "ulid";
import { z } from "zod";
import { procedure } from "./procedure";
const band = z.enum(["beginner", "intermediate", "advanced"]);
const presets = {
  beginner: {
    support: "sentence",
    summary: "detailed",
    glosses: true,
    language: "ja",
  },
  intermediate: {
    support: "paragraph",
    summary: "per_paragraph",
    glosses: false,
    language: "en",
  },
  advanced: {
    support: "none",
    summary: "one_line",
    glosses: false,
    language: "en",
  },
} as const;
const diagnosticQuestions = procedure
  .route({ method: "GET", path: "/me/diagnostic" })
  .handler(async ({ context: { c } }) => {
    const { results } = await c.env.DB.prepare(
      "SELECT id,type,prompt,choices FROM diagnostic_questions ORDER BY id",
    ).all<{ id: string; type: string; prompt: string; choices: string }>();
    return results.map((q) => ({
      ...q,
      choices: z.array(z.string()).parse(JSON.parse(q.choices)),
    }));
  });
const diagnose = procedure
  .route({ method: "POST", path: "/me/diagnostic" })
  .input(
    z.union([
      z.strictObject({ levelBand: band }),
      z.strictObject({ answers: z.record(z.string(), z.int().nonnegative()) }),
    ]),
  )
  .handler(async ({ context: { c }, input }) => {
    const db = c.env.DB,
      id = c.get("user").id;
    let levelBand: z.infer<typeof band>,
      score: number | null = null;
    const batch: D1PreparedStatement[] = [];
    if ("answers" in input) {
      const { results } = await db
        .prepare(
          "SELECT id,answer_index,json_array_length(choices) AS n FROM diagnostic_questions",
        )
        .all<{ id: string; answer_index: number; n: number }>();
      const { answers } = input;
      if (
        results.length !== 10 ||
        Object.keys(answers).length !== results.length ||
        results.some(
          (q) => !Object.hasOwn(answers, q.id) || answers[q.id] >= q.n,
        )
      )
        throw new ORPCError("BAD_REQUEST");
      score = results.filter((q) => answers[q.id] === q.answer_index).length;
      levelBand =
        score < 5 ? "beginner" : score < 8 ? "intermediate" : "advanced";
      batch.push(
        db
          .prepare(
            "INSERT INTO diagnostic_results(id,user_id,answers,level_band) VALUES(?,?,?,?)",
          )
          .bind(ulid(), id, JSON.stringify(answers), levelBand),
      );
    } else levelBand = input.levelBand;
    const settings = presets[levelBand];
    batch.push(
      db
        .prepare(
          `UPDATE users SET ${baseline},level_band=?,support_defaults=json_patch(support_defaults,?) WHERE id=?`,
        )
        .bind(levelBand, JSON.stringify(settings), id),
    );
    await db.batch(batch);
    return { levelBand, score, settings };
  });
export const diagnosis = { diagnosticQuestions, diagnose };
