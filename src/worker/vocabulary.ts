import { ORPCError } from "@orpc/server";
import { fsrs, Rating, State, type CardInput } from "ts-fsrs";
import { ulid } from "ulid";
import { z } from "zod";
import {
  normalizeTerm,
  wordMatcher,
  type WordState,
} from "../shared/vocabulary";
import { procedure } from "./procedure";

const state = z.enum(["learning", "known"]);
const saveWord = procedure
  .route({ method: "POST", path: "/vocabulary", successStatus: 201 })
  .input(
    z.object({
      sentenceId: z.string().min(1),
      surface: z.string().trim().min(1).max(160),
      meaning: z.string().trim().max(500).optional(),
    }),
  )
  .handler(
    async ({ context: { c }, input: { sentenceId, surface, meaning } }) => {
      const lemma = normalizeTerm(surface);
      if (!lemma)
        throw new ORPCError("BAD_REQUEST", {
          message: "英単語かフレーズを選んでください。",
        });
      const id = ulid();
      const { meta } = await c.env.DB.prepare(
        `
      INSERT INTO vocabulary (id,user_id,lemma,surface,meaning,sentence_id,document_id)
      SELECT ?,?,?,?,?,s.id,d.id FROM sentences s JOIN passages p ON p.id=s.passage_id
      JOIN published d ON d.id=p.document_id WHERE s.id=? AND instr(s.text,?)>0
      ON CONFLICT(user_id,lemma) DO NOTHING`,
      )
        .bind(
          id,
          c.get("user").id,
          lemma,
          surface,
          meaning || null,
          sentenceId,
          surface,
        )
        .run();
      if (!meta.changes) {
        const existing = await c.env.DB.prepare(
          "SELECT id FROM vocabulary WHERE user_id=? AND lemma=?",
        )
          .bind(c.get("user").id, lemma)
          .first();
        if (existing)
          throw new ORPCError("CONFLICT", {
            message: "この語はすでに語彙帳にあります。",
          });
        throw new ORPCError("BAD_REQUEST", {
          message: "本文の同じ文から語句を選んでください。",
        });
      }
      return { id };
    },
  );

type WordRow = {
  id: string;
  surface: string;
  meaning: string | null;
  state: WordState;
  lemma: string;
  sentenceId: string;
  sentence: string;
  translation: string | null;
  passageId: string;
  documentId: string;
  previousVersion: number | null;
  title: string;
  dueAt: string;
  reps: number;
};
const cards = `
  SELECT v.id,v.surface,v.meaning,v.state,v.lemma,v.sentence_id AS sentenceId,
    s.text AS sentence,s.passage_id AS passageId,d.current_document_id AS documentId,CASE WHEN d.status='old' THEN d.version END AS previousVersion,d.title,v.due_at AS dueAt,v.reps,
    (SELECT a.content FROM artifacts a WHERE a.document_id=d.id AND a.sentence_id=s.id AND a.kind='translation' AND a.language='ja' LIMIT 1) AS translation
  FROM vocabulary v JOIN accessible_versions d ON d.id=v.document_id JOIN sentences s ON s.id=v.sentence_id
  WHERE v.user_id=?`;

const listWords = procedure
  .route({ method: "GET", path: "/vocabulary" })
  .input(z.object({ state: state.optional() }))
  .handler(
    async ({ context: { c }, input }) =>
      (
        await c.env.DB.prepare(
          cards +
            " AND (?2 IS NULL OR v.state=?2) ORDER BY v.created_at DESC,v.id DESC",
        )
          .bind(c.get("user").id, input.state ?? null)
          .all<WordRow>()
      ).results,
  );

const setWordState = procedure
  .route({ method: "PATCH", path: "/vocabulary/{id}" })
  .input(z.object({ id: z.string(), state }))
  .handler(async ({ context: { c }, input }) => {
    const { meta } = await c.env.DB.prepare(
      `UPDATE vocabulary SET state=? WHERE id=? AND user_id=?
      AND document_id IN (SELECT id FROM accessible_versions)`,
    )
      .bind(input.state, input.id, c.get("user").id)
      .run();
    if (!meta.changes) throw new ORPCError("NOT_FOUND");
    return { state: input.state };
  });
const reviewQueue = procedure
  .route({ method: "GET", path: "/review/queue" })
  .handler(
    async ({ context: { c } }) =>
      (
        await c.env.DB.prepare(
          cards + " AND v.due_at<=? ORDER BY v.due_at,v.id",
        )
          .bind(c.get("user").id, new Date().toISOString())
          .all<WordRow>()
      ).results,
  );

const ratings = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
} as const;
const scheduler = fsrs({ enable_fuzz: false });
const gradeWord = procedure
  .route({ method: "POST", path: "/review/{vocabularyId}/grade" })
  .input(
    z.object({
      vocabularyId: z.string(),
      grade: z.enum(["again", "hard", "good", "easy"]),
    }),
  )
  .handler(async ({ context: { c }, input: { vocabularyId, grade } }) => {
    const db = c.env.DB;
    const userId = c.get("user").id;
    const previous = await db
      .prepare(
        `
      SELECT v.due_at AS due,v.fsrs_stability AS stability,v.fsrs_difficulty AS difficulty,
        v.scheduled_days,v.elapsed_days,v.learning_steps,v.reps,v.lapses,v.fsrs_state AS state,v.last_review
      FROM vocabulary v JOIN accessible_versions d ON d.id=v.document_id WHERE v.id=? AND v.user_id=?`,
      )
      .bind(vocabularyId, userId)
      .first<CardInput>();
    if (!previous) throw new ORPCError("NOT_FOUND");
    const now = new Date();
    if (new Date(previous.due) > now)
      throw new ORPCError("CONFLICT", {
        message: "この語はまだ復習期限前です。",
      });
    const { card, log } = scheduler.next(previous, now, ratings[grade]);
    const state: WordState = card.state === State.Review ? "known" : "learning";
    const dueAt = card.due.toISOString();
    const [result] = await db.batch([
      db
        .prepare(
          `
        INSERT INTO review_log(id,user_id,vocabulary_id,grade,reviewed_at,elapsed_days)
        SELECT ?,user_id,id,?,?,? FROM vocabulary WHERE id=? AND user_id=? AND reps=? AND document_id IN (SELECT id FROM accessible_versions)`,
        )
        .bind(
          ulid(),
          grade,
          now.toISOString(),
          log.elapsed_days,
          vocabularyId,
          userId,
          previous.reps,
        ),
      db
        .prepare(
          `UPDATE vocabulary SET state=?,fsrs_stability=?,fsrs_difficulty=?,scheduled_days=?,elapsed_days=?,
        learning_steps=?,reps=?,lapses=?,fsrs_state=?,last_review=?,last_grade=?,due_at=?
        WHERE id=? AND user_id=? AND reps=? AND document_id IN (SELECT id FROM accessible_versions)`,
        )
        .bind(
          state,
          card.stability,
          card.difficulty,
          card.scheduled_days,
          card.elapsed_days,
          card.learning_steps,
          card.reps,
          card.lapses,
          card.state,
          now.toISOString(),
          grade,
          dueAt,
          vocabularyId,
          userId,
          previous.reps,
        ),
    ]);
    if (!result.meta.changes)
      throw new ORPCError("CONFLICT", {
        message: "このカードは評価済みです。",
      });
    return { dueAt, state };
  });

const knownRate = procedure
  .route({ method: "GET", path: "/documents/{id}/known-rate" })
  .input(z.object({ id: z.string() }))
  .handler(async ({ context: { c }, input }) => {
    const [body, terms] = await Promise.all([
      c.env.DB.prepare(
        `SELECT p.id,p.text FROM published d LEFT JOIN passages p ON d.id=p.document_id AND p.kind!='code'
        WHERE d.id=? ORDER BY p.ordinal`,
      )
        .bind(input.id)
        .all<{ id: string; text: string } | { id: null }>(),
      c.env.DB.prepare(
        `SELECT v.lemma,v.state FROM vocabulary v JOIN accessible_versions d ON d.id=v.document_id
        WHERE v.user_id=?`,
      )
        .bind(c.get("user").id)
        .all<{ lemma: string; state: WordState }>(),
    ]);
    if (!body.results.length) throw new ORPCError("NOT_FOUND");
    const match = wordMatcher(terms.results);
    const used = new Set<string>();
    const totals = { known: 0, learning: 0, unknown: 0, total: 0 };
    const passages = body.results
      .filter((p) => p.id !== null)
      .map((p) => {
        const { matches, counts } = match(p.text);
        for (const m of matches) used.add(m.lemma);
        for (const key of ["known", "learning", "unknown", "total"] as const)
          totals[key] += counts[key];
        return {
          passageId: p.id,
          ...counts,
          rate: counts.total ? counts.known / counts.total : 0,
        };
      });
    return {
      ...totals,
      rate: totals.total ? totals.known / totals.total : 0,
      passages,
      terms: terms.results.filter((t) => used.has(t.lemma)),
    };
  });

export const vocabulary = {
  saveWord,
  listWords,
  setWordState,
  reviewQueue,
  gradeWord,
  knownRate,
};
