import { load } from "./schema";
import { words } from "../src/shared/search";
import { mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

function value(v: unknown): string {
  if (v == null) return "NULL";
  if (typeof v === "number") return String(v);
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return "'" + s.replaceAll("'", "''").replaceAll("\n", "'||char(10)||'") + "'";
}
type Document = Awaited<ReturnType<typeof load>>["documents"][number];
function versioned(source: Document) {
  const { catalogId, version } = source.meta;
  if (version === 1) return { documentId: catalogId, doc: source };
  const documentId = catalogId + "@" + version;
  const ref = (id: string) =>
    id === catalogId
      ? documentId
      : documentId + ":" + id.replace(new RegExp("^" + catalogId + ":"), "");
  const doc = structuredClone(source);
  for (const origin of doc.meta.provenance)
    if (origin.passageIds) origin.passageIds = origin.passageIds.map(ref);
  for (const p of doc.passages) {
    p.id = ref(p.id);
    for (const s of p.sentences) s.id = ref(s.id);
  }
  for (const a of doc.artifacts) {
    a.targetId = ref(a.targetId);
    if (a.kind === "diagram")
      a.content = a.content.replace(/%% sources .+$/, (line) =>
        line.replaceAll('"' + catalogId + ":p", '"' + documentId + ":p"),
      );
  }
  for (const item of [...doc.artifacts, ...doc.questions]) {
    item.id = ref(item.id);
    item.citations = item.citations.map(ref);
  }
  return { documentId, doc };
}
export function seed({
  catalog,
  documents,
  terms,
  questions,
}: Awaited<ReturnType<typeof load>>) {
  const sql: string[] = [];
  function insert(table: string, row: Record<string, unknown>, update = false) {
    const keys = Object.keys(row).map((k) =>
      k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()),
    );
    const cols = keys.slice(1);
    const conflict = update
      ? "UPDATE SET " +
        cols.map((k) => k + "=excluded." + k).join(",") +
        " WHERE " +
        cols.map((k) => k + " IS NOT excluded." + k).join(" OR ")
      : "NOTHING";
    sql.push(
      "INSERT INTO " +
        table +
        " (" +
        keys.join(",") +
        ") VALUES (" +
        Object.values(row).map(value).join(",") +
        ") ON CONFLICT DO " +
        conflict +
        ";",
    );
  }
  const active = catalog.entries
    .filter((e) => e.status === "published")
    .map((e) => value(e.id));
  sql.push(
    "UPDATE catalog_entries SET status='withdrawn' WHERE status='published' AND id NOT IN (" +
      active.join(",") +
      ");",
  );
  for (const {
    excerptParagraphs: _excerptParagraphs,
    ...entry
  } of catalog.entries)
    insert("catalog_entries", entry, true);
  for (const {
    counterpartConceptId: _counterpartConceptId,
    ...c
  } of catalog.concepts)
    insert("concepts", c, true);
  for (const c of catalog.concepts)
    sql.push(
      "UPDATE concepts SET counterpart_concept_id=" +
        value(c.counterpartConceptId) +
        " WHERE id=" +
        value(c.id) +
        " AND counterpart_concept_id IS NOT " +
        value(c.counterpartConceptId) +
        ";",
    );
  for (const { items, ...path } of catalog.paths) {
    insert("learning_paths", path, true);
    items.forEach(({ catalogId, ...item }, ordinal) =>
      insert(
        "path_items",
        {
          id: path.id + ":" + ordinal,
          pathId: path.id,
          catalogEntryId: catalogId,
          ordinal,
          ...item,
        },
        true,
      ),
    );
  }
  sql.push(
    "UPDATE glossary SET active=0 WHERE active=1 AND id NOT IN (" +
      terms.map((t) => value(t.id)).join(",") +
      ");",
  );
  for (const term of terms) insert("glossary", { ...term, active: 1 }, true);
  for (const q of questions) insert("diagnostic_questions", q, true);
  for (const source of documents) {
    const { doc, documentId } = versioned(source);
    const { catalogId, ...meta } = doc.meta;
    insert("documents", {
      id: documentId,
      catalogEntryId: catalogId,
      ...meta,
      contentPath: "content/documents/" + catalogId,
      status: "old",
    });
    for (const conceptId of new Set(doc.questions.flatMap((q) => q.conceptIds)))
      insert("document_concepts", { documentId, conceptId });
    for (const { sentences, ...passage } of doc.passages) {
      insert("passages", { ...passage, documentId });
      for (const s of sentences)
        insert("sentences", { ...s, passageId: passage.id });
      const translation = doc.artifacts
        .filter(
          (a) =>
            a.kind === "translation" &&
            a.granularity === "paragraph" &&
            a.targetId === passage.id,
        )
        .map((a) => a.content)
        .join(" ");
      const segmented = words(translation).join(" ");
      sql.push(
        "DELETE FROM passages_fts WHERE passage_id=" +
          value(passage.id) +
          " AND translation IS NOT " +
          value(segmented) +
          ";",
      );
      sql.push(
        "INSERT INTO passages_fts(passage_id,original,translation) SELECT " +
          [passage.id, passage.text, segmented].map(value).join(",") +
          " WHERE NOT EXISTS (SELECT 1 FROM passages_fts WHERE passage_id=" +
          value(passage.id) +
          ");",
      );
    }
    const scenarioSource = meta.provenance.find((p) => p.scope === "scenario");
    const sourceFor = (pid: string) =>
      meta.provenance.find((p) => p.passageIds?.includes(pid)) ??
      meta.provenance[0];
    for (const a of [
      ...doc.artifacts.map((a) => ({
        ...a,
        provenance:
          a.granularity === "page" || a.granularity === "section"
            ? meta.provenance[0]
            : sourceFor(a.citations[0]),
      })),
      ...doc.questions.map((q) => ({
        id: q.id,
        provenance:
          q.type === "scenario" && scenarioSource
            ? scenarioSource
            : q.type === "choice"
              ? sourceFor(q.citations[0])
              : meta.provenance[0],
        kind: "quiz",
        targetId: q.citations[0],
        content: JSON.stringify(q),
        citations: q.citations,
        language: "ja",
      })),
    ]) {
      const { targetId, citations, provenance, ...artifact } = a;
      const { tool, model, promptVersion, generatedAt } = provenance;
      const sentence = targetId.includes(":s");
      insert(
        "artifacts",
        {
          ...artifact,
          documentId,
          passageId: targetId === documentId ? null : targetId.split(":s")[0],
          sentenceId: sentence ? targetId : null,
          route: tool,
          model,
          promptVersion,
          createdAt: generatedAt,
        },
        a.kind === "diagram" || a.kind === "quiz",
      );
      if (a.kind === "diagram" || a.kind === "quiz")
        sql.push(
          "DELETE FROM artifact_citations WHERE artifact_id=" +
            value(a.id) +
            " AND passage_id NOT IN (" +
            citations.map(value).join(",") +
            ");",
        );
      for (const passageId of citations)
        insert("artifact_citations", { artifactId: a.id, passageId });
    }
    sql.push(
      "UPDATE catalog_entries SET current_document_id=" +
        value(documentId) +
        " WHERE id=" +
        value(catalogId) +
        " AND current_document_id IS NOT " +
        value(documentId) +
        ";",
    );
  }
  sql.push(
    "DELETE FROM passages_fts WHERE passage_id IN (SELECT p.id FROM passages p JOIN documents d ON d.id=p.document_id JOIN catalog_entries e ON e.id=d.catalog_entry_id WHERE e.status='withdrawn' OR d.status='old');",
  );
  return sql.join("\n") + "\n";
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const sql = seed(await load());
  mkdirSync("dist", { recursive: true });
  writeFileSync("dist/content.sql", sql);
}
