import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { diagramSources } from "../src/shared/diagram";

const str = z.string().trim().min(1);
const key = z.string().regex(/^[a-zA-Z0-9_-]+$/);
const url = z.url({ protocol: /^https?$/ });
const n = z.int().nonnegative();
const provider = z.enum(["aws", "gcp", "other"]);
const hash = z.hash("sha256");
export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const catalogSchema = z.object({
  entries: z
    .array(
      z.object({
        id: key,
        provider,
        service: str,
        category: str,
        title: str,
        sourceUrl: url,
        status: z.enum(["published", "withdrawn"]),
        sortOrder: n,
        excerptParagraphs: n.positive().optional(),
      }),
    )
    .min(1),
  concepts: z.array(
    z.object({
      id: key,
      name: str,
      provider,
      category: str,
      counterpartConceptId: key.nullable(),
    }),
  ),
  paths: z.array(
    z.object({
      id: key,
      title: str,
      goal: str,
      items: z.array(
        z.object({
          catalogId: key,
          objective: str,
          prerequisiteConceptIds: z.array(key),
        }),
      ),
    }),
  ),
});
export type Entry = z.infer<typeof catalogSchema>["entries"][number];
const sentence = z.object({ id: str, ordinal: n, text: str, textHash: hash });
export const passageSchema = sentence.extend({
  kind: z.enum(["heading", "paragraph", "code", "table", "list"]),
  headingPath: z.array(str),
  anchor: str,
  sentences: z.array(sentence),
});
export type Passage = z.infer<typeof passageSchema>;
const cited = { id: str, citations: z.array(str).min(1) };
const choice = { choices: z.array(str).min(2), answerIndex: n };
export const question = z.object({
  ...cited,
  sectionHeadingPath: z.array(str),
  type: z.enum(["choice", "scenario", "free_text", "cloze"]),
  prompt: str,
  choices: choice.choices.optional(),
  answerIndex: n.optional(),
  explanation: str,
  conceptIds: z.array(key),
});
const artifact = z.object({
  ...cited,
  targetId: str,
  kind: z.enum([
    "translation",
    "summary",
    "explanation",
    "diagram",
    "code_explanation",
  ]),
  granularity: z.enum([
    "word",
    "phrase",
    "sentence",
    "paragraph",
    "section",
    "page",
  ]),
  detailLevel: z.enum(["one_line", "per_paragraph", "detailed"]),
  language: z.enum(["ja", "en"]),
  content: str,
});
export type Artifact = z.infer<typeof artifact>;
export const documentSchema = z.object({
  meta: z.object({
    catalogId: key,
    version: n.positive(),
    sourceUrl: url,
    fetchedAt: z.iso.datetime(),
    contentHash: hash,
    excerpt: str,
    provenance: z
      .array(
        z.object({
          tool: z.enum(["chatgpt-cli", "muse-cli"]),
          model: str,
          generatedAt: z.iso.datetime(),
          promptVersion: str,
          scope: str,
          passageIds: z.array(str).optional(),
        }),
      )
      .min(1),
  }),
  passages: z.array(passageSchema).min(1),
  artifacts: z.array(artifact).min(1),
  questions: z.array(question).min(1),
});
export type Doc = z.infer<typeof documentSchema>;
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}
function ids(rows: { id: string }[]) {
  const keys = new Set(rows.map((r) => r.id));
  check(keys.size === rows.length, "duplicate ID");
  return keys;
}
export function contentHash(ps: Passage[]) {
  return sha(ps.map((p) => p.text).join("\n"));
}
export async function validateDocument(
  input: unknown,
  entry: Entry,
  concepts: Set<string>,
) {
  const doc = documentSchema.parse(input);
  const { meta, passages, artifacts, questions } = doc;
  check(
    meta.catalogId === entry.id &&
      meta.sourceUrl === entry.sourceUrl &&
      meta.contentHash === contentHash(passages),
    "source mismatch",
  );
  const targets = new Map<string, string>();
  const refs = ids(passages);
  for (const [i, p] of passages.entries()) {
    check(
      p.id === entry.id + ":p" + i &&
        p.ordinal === i &&
        sha(p.text) === p.textHash,
      "invalid passage " + p.id,
    );
    targets.set(p.id, p.id);
    if (p.kind === "paragraph")
      check(
        p.sentences.length &&
          p.sentences
            .map((s) => s.text)
            .join("")
            .replace(/\s/g, "") === p.text.replace(/\s/g, ""),
        "sentence alignment",
      );
    for (const [j, s] of p.sentences.entries()) {
      check(
        s.id === p.id + ":s" + j &&
          s.ordinal === j &&
          sha(s.text) === s.textHash,
        "invalid sentence",
      );
      targets.set(s.id, p.id);
    }
  }
  ids([...artifacts, ...questions]);
  for (const item of [...artifacts, ...questions])
    check(
      item.citations.every((id) => refs.has(id)) &&
        new Set(item.citations).size === item.citations.length,
      "invalid citations " + item.id,
    );
  for (const q of questions) {
    check(
      q.conceptIds.every((x) => concepts.has(x)) &&
        passages.some(
          (p) =>
            JSON.stringify(p.headingPath) ===
            JSON.stringify(q.sectionHeadingPath),
        ),
      "invalid quiz context",
    );
    if (q.type !== "free_text")
      check(
        q.choices &&
          q.answerIndex !== undefined &&
          q.answerIndex < q.choices.length,
        "invalid choices",
      );
  }
  for (const a of artifacts) {
    check(
      a.targetId === entry.id ||
        a.citations.includes(targets.get(a.targetId) ?? ""),
      "invalid target " + a.id,
    );
    if (a.kind === "diagram") {
      diagramSources(a.content, a.citations);
      const { default: mermaid } = await import("mermaid");
      check(
        await mermaid.parse(a.content, { suppressErrors: true }),
        "invalid Mermaid",
      );
    }
  }
  const translations = artifacts.filter((a) => a.kind === "translation");
  for (const g of artifact.shape.granularity.options)
    check(
      translations.some((a) => a.granularity === g),
      "missing " + g,
    );
  for (const d of artifact.shape.detailLevel.options)
    check(
      artifacts.some((a) => a.kind === "summary" && a.detailLevel === d),
      "missing " + d,
    );
  for (const k of ["diagram", "explanation"])
    check(
      artifacts.some((a) => a.kind === k),
      "missing " + k,
    );
  for (const p of passages) {
    if (p.kind === "code")
      check(
        artifacts.some(
          (a) => a.kind === "code_explanation" && a.targetId === p.id,
        ),
        "missing code explanation",
      );
    if (p.kind !== "paragraph") continue;
    for (const t of [p, ...p.sentences])
      check(
        translations.some(
          (a) =>
            a.targetId === t.id &&
            a.granularity === (t === p ? "paragraph" : "sentence"),
        ),
        "missing translation " + t.id,
      );
  }
  check(
    questions.some((q) => q.type === "choice") &&
      questions.some((q) => q.type === "free_text"),
    "missing question type",
  );
  return doc;
}
export function read(file: string): unknown {
  return JSON.parse(readFileSync(file + ".json", "utf8"));
}
export async function load(root = "content") {
  const catalog = catalogSchema.parse(read(root + "/catalog"));
  const { terms } = z
    .object({
      terms: z.array(
        z.object({
          id: key,
          term: str,
          translation: str,
          definition: str,
          source: url,
        }),
      ),
    })
    .parse(read(root + "/glossary"));
  const { questions } = z
    .object({
      questions: z.array(
        z
          .object({
            id: key,
            type: z.enum(["vocabulary", "reading"]),
            prompt: str,
            ...choice,
            frequencyBand: str,
          })
          .refine((q) => q.answerIndex < q.choices.length),
      ),
    })
    .parse(read(root + "/diagnostic"));
  const entries = ids(catalog.entries),
    concepts = ids(catalog.concepts);
  ids(catalog.paths);
  ids(terms);
  ids(questions);
  check(
    questions.length === 10 && new Set(questions.map((q) => q.type)).size === 2,
    "expected ten reading and vocabulary questions",
  );
  for (const c of catalog.concepts)
    check(
      !c.counterpartConceptId || concepts.has(c.counterpartConceptId),
      "unknown counterpart",
    );
  for (const path of catalog.paths)
    for (const item of path.items)
      check(
        entries.has(item.catalogId) &&
          item.prerequisiteConceptIds.every((id) => concepts.has(id)),
        "unknown path item",
      );
  const documents: Doc[] = [];
  for (const entry of catalog.entries.filter((e) => e.status === "published")) {
    const dir = root + "/documents/" + entry.id + "/";
    const data = Object.fromEntries(
      ["passages", "artifacts", "questions"].map((k) => [
        k,
        z
          .record(z.string(), z.unknown())
          .parse(read(dir + (k === "questions" ? "quiz" : k)))[k],
      ]),
    );
    documents.push(
      await validateDocument(
        { ...data, meta: read(dir + "meta") },
        entry,
        concepts,
      ),
    );
  }
  return { catalog, terms, questions, documents };
}
