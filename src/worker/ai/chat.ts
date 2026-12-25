import { procedure } from "../procedure";
import { ORPCError } from "@orpc/server";

import { ulid } from "ulid";
import { z } from "zod";
import { words } from "../../shared/search";
import { generate, type Source } from "./model";
import { denied } from "./routes";

const section = { documentId: z.string(), passageId: z.string() };
const schema = z.discriminatedUnion("scope", [
  z.object({
    scope: z.literal("selection"),
    ...section,
    selection: z.string().trim().min(1).max(3000).optional(),
  }),
  z.object({ scope: z.literal("section"), ...section }),
  z.object({ scope: z.literal("document"), documentId: z.string() }),
  z.object({ scope: z.literal("library") }),
]);
type Chat = {
  id: string;
  documentId: string | null;
  passageId: string | null;
  scope: z.infer<typeof schema>["scope"];
  title: string | null;
  question: string;
  selection: string | null;
};
const query = `SELECT c.id,c.document_id AS documentId,c.passage_id AS passageId,c.scope,c.selection,c.created_at AS createdAt,d.title,
(SELECT content FROM messages WHERE conversation_id=c.id AND role='user' ORDER BY rowid LIMIT 1) AS question
FROM conversations c LEFT JOIN accessible_versions d ON c.document_id=d.id
WHERE c.user_id=? AND (c.scope='library' OR d.id IS NOT NULL)
AND NOT EXISTS (SELECT 1 FROM messages m JOIN json_each(m.citations) j
LEFT JOIN passages p ON p.id=j.value LEFT JOIN accessible_versions src ON src.id=p.document_id
WHERE m.conversation_id=c.id AND src.id IS NULL)`;
const createConversation = procedure
  .route({ method: "POST", path: "/conversations", successStatus: 201 })
  .input(schema)
  .handler(async ({ context: { c }, input }) => {
    const id = ulid();
    const doc = "documentId" in input ? input.documentId : null;
    const passage = "passageId" in input ? input.passageId : null;
    const selection =
      input.scope === "selection" ? (input.selection ?? null) : null;
    const { meta } = await c.env.DB.prepare(
      `INSERT INTO conversations(id,user_id,scope,document_id,passage_id,selection)
SELECT ?1,?2,?3,?4,?5,?6 WHERE ?3='library' OR EXISTS(
SELECT 1 FROM published d JOIN passages p ON d.id=p.document_id WHERE d.id=?4 AND (?5 IS NULL OR p.id=?5) AND (?6 IS NULL OR instr(p.text,?6)>0))`,
    )
      .bind(id, c.get("user").id, input.scope, doc, passage, selection)
      .run();
    if (!meta.changes) throw new ORPCError("NOT_FOUND");
    return { id };
  });
const conversations = procedure
  .route({ method: "GET", path: "/conversations" })
  .handler(
    async ({ context: { c } }) =>
      (
        await c.env.DB.prepare(
          query +
            " AND EXISTS(SELECT 1 FROM messages WHERE conversation_id=c.id) ORDER BY c.created_at DESC",
        )
          .bind(c.get("user").id)
          .all<Chat>()
      ).results,
  );
const conversation = procedure
  .route({ method: "GET", path: "/conversations/{id}" })
  .input(z.object({ id: z.string() }))
  .handler(async ({ context: { c }, input }) => {
    const { DB } = c.env,
      uid = c.get("user").id,
      id = input.id;
    const conversation = await DB.prepare(query + " AND c.id=?")
      .bind(uid, id)
      .first<Chat>();
    if (!conversation) throw new ORPCError("NOT_FOUND");
    const { results } = await DB.prepare(
      `SELECT role,content,citations FROM messages WHERE user_id=? AND conversation_id=? ORDER BY rowid`,
    )
      .bind(uid, id)
      .all<{ role: string; content: string; citations: string }>();
    const messages = results.map((m) => {
      if (m.role === "user") return { ...m, citations: [], inference: "" };
      const { answer, inference } = JSON.parse(m.content);
      return {
        role: m.role,
        content: answer,
        inference,
        citations: JSON.parse(m.citations),
      };
    });
    const references = new Set<string>(messages.flatMap((m) => m.citations));
    if (conversation.passageId) references.add(conversation.passageId);
    const archived = references.size
      ? (
          await DB.prepare(
            `SELECT p.id,p.text,d.version,d.title FROM passages p JOIN accessible_versions d ON d.id=p.document_id
      WHERE d.status='old' AND p.id IN (SELECT value FROM json_each(?))`,
          )
            .bind(JSON.stringify([...references]))
            .all<{ id: string; text: string; version: number; title: string }>()
        ).results
      : [];
    return { ...conversation, messages, archived };
  });
async function context(db: D1Database, chat: Chat, question: string) {
  const { documentId, passageId, selection, scope } = chat;
  const base =
    "SELECT p.id,p.text FROM passages p JOIN published d ON p.document_id=d.id ";
  if (scope === "library") {
    const terms = words(question)
      .filter((w) => w.length > 1)
      .slice(0, 16);
    const match = terms
      .map((t) => '"' + t.replaceAll('"', '""') + '"')
      .join(" OR ");
    const ranked = match
      ? (
          await db
            .prepare(
              base +
                " JOIN passages_fts ON passages_fts.passage_id=p.id WHERE passages_fts MATCH ? ORDER BY rank LIMIT 10",
            )
            .bind(match)
            .all<Source>()
        ).results
      : [];
    const overview = (
      await db
        .prepare(base + " WHERE p.ordinal=1 ORDER BY d.sort_order")
        .all<Source>()
    ).results;
    return [
      ...new Map([...ranked, ...overview].map((p) => [p.id, p])).values(),
    ].slice(0, 16);
  }
  const filter =
    scope === "selection"
      ? " AND p.id=?2"
      : scope === "section"
        ? " AND p.heading_path=(SELECT heading_path FROM passages WHERE id=?2)"
        : "";
  const { results } = await db
    .prepare(base + " WHERE d.id=?1" + filter + " ORDER BY p.ordinal")
    .bind(documentId, ...(passageId ? [passageId] : []))
    .all<Source>();
  return selection ? results.map((p) => ({ ...p, text: selection })) : results;
}
const message = procedure
  .route({ method: "POST", path: "/conversations/{id}/messages" })
  .input(
    z.object({ id: z.string(), question: z.string().trim().min(1).max(1500) }),
  )
  .handler(async ({ context: { c }, input }) => {
    const { question } = input;
    const { DB } = c.env,
      uid = c.get("user").id,
      id = input.id;
    const conversation = await DB.prepare(query + " AND c.id=?")
      .bind(uid, id)
      .first<Chat>();
    if (!conversation) throw new ORPCError("NOT_FOUND");
    const sources = await context(DB, conversation, question);
    if (!sources.length) throw new ORPCError("NOT_FOUND");
    const result = await generate(c, "qa", sources, question);
    if (typeof result === "string") return denied(c, result);
    const insert = DB.prepare(
      "INSERT INTO messages(id,user_id,conversation_id,role,content,citations,route) VALUES(?,?,?,?,?,?,?)",
    );
    await DB.batch([
      insert.bind(ulid(), uid, id, "user", question, "[]", null),
      insert.bind(
        ulid(),
        uid,
        id,
        "assistant",
        JSON.stringify({ answer: result.answer, inference: result.inference }),
        JSON.stringify(result.citations),
        "workers_ai",
      ),
    ]);
    return (async function* () {
      for (const text of result.answer.match(/.{1,60}/gs) ?? [])
        yield { type: "text" as const, text };
      yield { type: "answer" as const, result };
    })();
  });
export const chat = {
  createConversation,
  conversations,
  conversation,
  message,
};
