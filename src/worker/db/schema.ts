import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { ulid } from "ulid";

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => ulid());
const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;
const createdAt = () => text("created_at").notNull().default(now);
const updatedAt = () => text("updated_at").notNull().default(now);
const json = <T = Record<string, unknown>>(name: string) =>
  text(name, { mode: "json" }).$type<T>();
const provider = () =>
  text("provider", { enum: ["aws", "gcp", "other"] }).notNull();
const grades = ["again", "hard", "good", "easy"] as const;
const granularities = [
  "word",
  "phrase",
  "sentence",
  "paragraph",
  "section",
  "page",
] as const;
const detailLevels = ["one_line", "per_paragraph", "detailed"] as const;

export const users = sqliteTable(
  "users",
  {
    id: id(),
    googleSub: text("google_sub").notNull().unique(),
    email: text("email").notNull().unique(),
    displayName: text("display_name").notNull(),
    role: text("role", { enum: ["member", "operator"] })
      .notNull()
      .default("member"),
    levelBand: text("level_band"),
    fadeAttempts: integer("fade_attempts").notNull().default(0),
    fadeCorrect: integer("fade_correct").notNull().default(0),
    supportDefaults: json("support_defaults").notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [check("user_role", sql`${t.role} IN ('member','operator')`)],
);

const userId = () =>
  text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

export const allowlist = sqliteTable("allowlist", {
  email: text("email").primaryKey(),
  addedBy: text("added_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: createdAt(),
});

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: userId(),
    expiresAt: text("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user").on(t.userId)],
);

export const auditLog = sqliteTable("audit_log", {
  id: id(),
  actorUserId: text("actor_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  action: text("action").notNull(),
  target: text("target").notNull(),
  detail: json("detail").notNull().default({}),
  createdAt: createdAt(),
});

export const catalogEntries = sqliteTable(
  "catalog_entries",
  {
    id: id(),
    provider: provider(),
    service: text("service").notNull(),
    category: text("category").notNull(),
    title: text("title").notNull(),
    sourceUrl: text("source_url").notNull(),
    status: text("status", { enum: ["draft", "published", "withdrawn"] })
      .notNull()
      .default("draft"),
    sortOrder: integer("sort_order").notNull(),
    currentDocumentId: text("current_document_id").references(
      (): AnySQLiteColumn => documents.id,
      { onDelete: "set null" },
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("catalog_status_sort").on(t.status, t.sortOrder)],
);

export const documents = sqliteTable(
  "documents",
  {
    id: id(),
    catalogEntryId: text("catalog_entry_id")
      .notNull()
      .references(() => catalogEntries.id),
    version: integer("version").notNull(),
    sourceUrl: text("source_url").notNull(),
    fetchedAt: text("fetched_at").notNull(),
    contentHash: text("content_hash").notNull(),
    excerpt: text("excerpt").notNull().default(""),
    contentPath: text("content_path").notNull(),
    provenance: json<Record<string, unknown>[]>("provenance")
      .notNull()
      .default([]),
    status: text("status", { enum: ["current", "old"] }).notNull(),
  },
  (t) => [
    unique().on(t.catalogEntryId, t.version),
    uniqueIndex("current_document")
      .on(t.catalogEntryId)
      .where(sql`${t.status} = 'current'`),
  ],
);

const documentId = () =>
  text("document_id")
    .notNull()
    .references(() => documents.id);

export const passages = sqliteTable(
  "passages",
  {
    id: text("id").primaryKey(),
    documentId: documentId(),
    kind: text("kind", {
      enum: ["heading", "paragraph", "code", "table", "list"],
    }).notNull(),
    headingPath: json<string[]>("heading_path").notNull(),
    ordinal: integer("ordinal").notNull(),
    text: text("text").notNull(),
    textHash: text("text_hash").notNull(),
    anchor: text("anchor").notNull(),
  },
  (t) => [
    unique().on(t.documentId, t.ordinal),
    index("passages_hash").on(t.documentId, t.textHash),
  ],
);

const passageId = () => text("passage_id").references(() => passages.id);

export const sentences = sqliteTable(
  "sentences",
  {
    id: text("id").primaryKey(),
    passageId: passageId().notNull(),
    ordinal: integer("ordinal").notNull(),
    text: text("text").notNull(),
    textHash: text("text_hash").notNull(),
  },
  (t) => [unique().on(t.passageId, t.ordinal)],
);

export const concepts = sqliteTable("concepts", {
  id: id(),
  name: text("name").notNull(),
  provider: provider(),
  category: text("category").notNull(),
  description: text("description"),
  counterpartConceptId: text("counterpart_concept_id").references(
    (): AnySQLiteColumn => concepts.id,
    { onDelete: "set null" },
  ),
});

const conceptId = () => text("concept_id").references(() => concepts.id);

export const documentConcepts = sqliteTable(
  "document_concepts",
  {
    documentId: documentId(),
    conceptId: conceptId().notNull(),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.conceptId] })],
);

export const artifacts = sqliteTable(
  "artifacts",
  {
    id: id(),
    documentId: documentId(),
    passageId: passageId(),
    sentenceId: text("sentence_id").references(() => sentences.id),
    kind: text("kind", {
      enum: [
        "translation",
        "summary",
        "explanation",
        "diagram",
        "quiz",
        "code_explanation",
      ],
    }).notNull(),
    granularity: text("granularity", { enum: granularities }),
    detailLevel: text("detail_level", { enum: detailLevels }),
    language: text("language", { enum: ["ja", "en"] }).notNull(),
    content: text("content").notNull(),
    route: text("route", {
      enum: ["chatgpt-cli"],
    }).notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    glossaryVersion: text("glossary_version"),
    createdAt: createdAt(),
  },
  (t) => [
    index("artifacts_display").on(
      t.documentId,
      t.kind,
      t.granularity,
      t.detailLevel,
    ),
  ],
);

const artifactId = () =>
  text("artifact_id")
    .notNull()
    .references(() => artifacts.id, { onDelete: "cascade" });
export const artifactCitations = sqliteTable(
  "artifact_citations",
  {
    artifactId: artifactId(),
    passageId: passageId().notNull(),
  },
  (t) => [primaryKey({ columns: [t.artifactId, t.passageId] })],
);

export const artifactReports = sqliteTable(
  "artifact_reports",
  {
    id: id(),
    userId: userId(),
    artifactId: artifactId(),
    reason: text("reason").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("reports_artifact").on(t.artifactId)],
);

export const conversations = sqliteTable(
  "conversations",
  {
    id: id(),
    userId: userId(),
    selection: text("selection"),
    scope: text("scope", {
      enum: ["selection", "section", "document", "library"],
    }).notNull(),
    documentId: text("document_id").references(() => documents.id),
    passageId: passageId(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.userId, t.id)],
);

export const messages = sqliteTable(
  "messages",
  {
    id: id(),
    userId: userId(),
    conversationId: text("conversation_id").notNull(),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    citations: json<string[]>("citations").notNull().default([]),
    route: text("route", { enum: ["workers_ai"] }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      columns: [t.userId, t.conversationId],
      foreignColumns: [conversations.userId, conversations.id],
    }).onDelete("cascade"),
    index("message_history").on(t.conversationId, t.createdAt),
  ],
);

export const aiUsage = sqliteTable(
  "ai_usage",
  {
    id: id(),
    userId: userId(),
    route: text("route", { enum: ["workers_ai"] })
      .notNull()
      .default("workers_ai"),
    task: text("task", {
      enum: ["qa", "explain", "free_text_feedback", "proposal_wording"],
    }).notNull(),
    credits: integer("credits").notNull(),
    neurons: real("neurons").notNull().default(0),
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    createdAt: createdAt(),
    model: text("model").notNull().default(""),
    status: text("status", {
      enum: ["unknown", "pending", "success", "failed"],
    })
      .notNull()
      .default("unknown"),
    elapsedMs: integer("elapsed_ms"),
  },
  (t) => [
    index("ai_usage_by_user").on(t.userId, t.createdAt),
    index("ai_usage_global").on(t.createdAt),
    check("ai_usage_positive", sql`${t.credits} >= 0 AND ${t.neurons} >= 0`),
    check(
      "ai_usage_status",
      sql`${t.status} IN ('unknown','pending','success','failed')`,
    ),
  ],
);

export const aiAllocations = sqliteTable(
  "ai_allocations",
  {
    userId: userId().primaryKey(),
    dailyCredits: integer("daily_credits").notNull().default(50),
    monthlyCredits: integer("monthly_credits").notNull().default(500),
  },
  (t) => [
    check(
      "ai_limits_positive",
      sql`${t.dailyCredits} >= 0 AND ${t.monthlyCredits} >= 0`,
    ),
  ],
);

export const readingProgress = sqliteTable(
  "reading_progress",
  {
    userId: userId(),
    documentId: documentId(),
    lastPassageId: text("last_passage_id").references(() => passages.id),
    progressRatio: real("progress_ratio").notNull().default(0),
    status: text("status", { enum: ["reading", "completed"] })
      .notNull()
      .default("reading"),
    completedAt: text("completed_at"),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.documentId] }),
    check("progress_ratio_range", sql`${t.progressRatio} BETWEEN 0 AND 1`),
  ],
);

export const annotations = sqliteTable(
  "annotations",
  {
    id: id(),
    userId: userId(),
    passageId: passageId(),
    quote: text("quote").notNull(),
    note: text("note"),
    color: text("color").notNull(),
    orphanedContext: text("orphaned_context"),
    createdAt: createdAt(),
  },
  (t) => [
    index("annotations_by_user").on(t.userId, t.passageId),
    check(
      "annotation_source",
      sql`${t.passageId} IS NOT NULL OR ${t.orphanedContext} IS NOT NULL`,
    ),
  ],
);

export const vocabulary = sqliteTable(
  "vocabulary",
  {
    id: id(),
    userId: userId(),
    lemma: text("lemma").notNull(),
    surface: text("surface").notNull(),
    meaning: text("meaning"),
    sentenceId: text("sentence_id")
      .notNull()
      .references(() => sentences.id),
    documentId: documentId(),
    state: text("state", { enum: ["learning", "known"] })
      .notNull()
      .default("learning"),
    fsrsState: integer("fsrs_state").notNull().default(0),
    learningSteps: integer("learning_steps").notNull().default(0),
    scheduledDays: integer("scheduled_days").notNull().default(0),
    elapsedDays: integer("elapsed_days").notNull().default(0),
    lastReview: text("last_review"),
    fsrsDifficulty: real("fsrs_difficulty").notNull().default(0),
    fsrsStability: real("fsrs_stability").notNull().default(0),
    dueAt: text("due_at").notNull().default(now),
    reps: integer("reps").notNull().default(0),
    lapses: integer("lapses").notNull().default(0),
    lastGrade: text("last_grade", { enum: grades }),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.userId, t.id),
    uniqueIndex("vocabulary_lemma").on(t.userId, t.lemma),
    index("vocabulary_due").on(t.userId, t.dueAt),
  ],
);

export const reviewLog = sqliteTable(
  "review_log",
  {
    id: id(),
    userId: userId(),
    vocabularyId: text("vocabulary_id").notNull(),
    grade: text("grade", { enum: grades }).notNull(),
    reviewedAt: text("reviewed_at").notNull().default(now),
    elapsedDays: integer("elapsed_days").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.userId, t.vocabularyId],
      foreignColumns: [vocabulary.userId, vocabulary.id],
    }).onDelete("cascade"),
  ],
);

export const conceptMastery = sqliteTable(
  "concept_mastery",
  {
    userId: userId(),
    conceptId: conceptId().notNull(),
    score: real("score").notNull(),
    attempts: integer("attempts").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.conceptId] })],
);

export const quizAttempts = sqliteTable("quiz_attempts", {
  id: id(),
  userId: userId(),
  documentId: documentId(),
  passageId: passageId(),
  question: json("question").notNull(),
  answer: text("answer"),
  correct: integer("correct", { mode: "boolean" }),
  feedback: text("feedback"),
  conceptId: conceptId(),
  createdAt: createdAt(),
});

export const diagnosticQuestions = sqliteTable("diagnostic_questions", {
  id: id(),
  type: text("type", { enum: ["vocabulary", "reading"] }).notNull(),
  prompt: text("prompt").notNull(),
  choices: json<string[]>("choices").notNull(),
  answerIndex: integer("answer_index").notNull(),
  frequencyBand: text("frequency_band").notNull(),
});

export const diagnosticResults = sqliteTable("diagnostic_results", {
  id: id(),
  userId: userId(),
  answers: json<Record<string, number>>("answers").notNull(),
  levelBand: text("level_band").notNull(),
  createdAt: createdAt(),
});

export const glossary = sqliteTable("glossary", {
  active: integer("active").notNull().default(1),
  id: id(),
  term: text("term").notNull(),
  translation: text("translation").notNull(),
  definition: text("definition").notNull(),
  source: text("source").notNull(),
  updatedBy: text("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
  updatedAt: updatedAt(),
});

export const glossaryNotes = sqliteTable(
  "glossary_notes",
  {
    userId: userId(),
    glossaryId: text("glossary_id")
      .notNull()
      .references(() => glossary.id),
    note: text("note").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.glossaryId] })],
);

export const learningPaths = sqliteTable("learning_paths", {
  id: id(),
  title: text("title").notNull(),
  goal: text("goal").notNull(),
  createdBy: text("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
});

const pathId = () =>
  text("path_id")
    .notNull()
    .references(() => learningPaths.id);

export const pathItems = sqliteTable(
  "path_items",
  {
    id: id(),
    pathId: pathId(),
    catalogEntryId: text("catalog_entry_id")
      .notNull()
      .references(() => catalogEntries.id),
    ordinal: integer("ordinal").notNull(),
    objective: text("objective").notNull(),
    prerequisiteConceptIds: json<string[]>("prerequisite_concept_ids")
      .notNull()
      .default([]),
  },
  (t) => [unique().on(t.pathId, t.ordinal)],
);

export const pathProgress = sqliteTable(
  "path_progress",
  {
    userId: userId(),
    pathId: pathId(),
    currentItemId: text("current_item_id").references(() => pathItems.id, {
      onDelete: "set null",
    }),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.pathId] })],
);

export const pathProposals = sqliteTable("path_proposals", {
  id: id(),
  userId: userId(),
  kind: text("kind", { enum: ["review", "extra_reading"] }).notNull(),
  catalogEntryId: text("catalog_entry_id").references(() => catalogEntries.id),
  conceptId: conceptId(),
  reason: text("reason").notNull(),
  status: text("status", { enum: ["pending", "accepted", "deferred"] })
    .notNull()
    .default("pending"),
  createdAt: createdAt(),
});

export const dailySessions = sqliteTable(
  "daily_sessions",
  {
    id: id(),
    userId: userId(),
    date: text("date").notNull(),
    plan: json("plan").notNull(),
    completedAt: text("completed_at"),
  },
  (t) => [unique().on(t.userId, t.date)],
);

export const supportHistory = sqliteTable(
  "support_history",
  {
    userId: userId(),
    day: text("day").notNull(),
    passageId: passageId().notNull(),
    translated: integer("translated", { mode: "boolean" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day, t.passageId] })],
);

export const anonymousUsage = sqliteTable("anonymous_usage", {
  day: text("day").primaryKey(),
  neurons: real("neurons").notNull(),
});
