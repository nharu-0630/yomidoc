import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Miniflare } from "miniflare";
import { load, sha } from "../preprocess/schema";
import { seed } from "../preprocess/seed";
import app from "../src/worker/index";

const id = "fixture";
const passageId = id + ":p0";
const sentenceId = passageId + ":s0";
const text = "The lantern signals the train.";
const translation = "ランタンで列車に合図を送ります。";
const sourceUrl = "https://example.test/lantern";
const fetchedAt = "2020-01-01T00:00:00Z";

function writeFixture(root: string) {
  const dir = join(root, "documents", id);
  mkdirSync(dir, { recursive: true });
  const write = (folder: string, name: string, data: unknown) =>
    writeFileSync(join(folder, name + ".json"), JSON.stringify(data), {
      flag: "wx",
    });
  write(root, "catalog", {
    entries: [
      {
        id,
        title: "灯りと列車",
        provider: "other",
        service: "Lantern",
        category: "交通",
        status: "published",
        sortOrder: 0,
        sourceUrl,
      },
    ],
    concepts: [
      {
        id,
        name: "合図",
        provider: "other",
        category: "交通",
        counterpartConceptId: null,
      },
    ],
    paths: [
      {
        id,
        title: "列車の英語",
        goal: "動作を読み取る",
        items: [
          {
            catalogId: id,
            objective: "合図を理解する",
            prerequisiteConceptIds: [],
          },
        ],
      },
    ],
  });
  write(root, "glossary", {
    terms: [
      {
        id: "lantern",
        term: "lantern",
        translation: "ランタン",
        definition: "持ち運べる灯り",
        source: sourceUrl,
      },
    ],
  });
  write(root, "diagnostic", {
    questions: Array.from({ length: 10 }, (_, i) => ({
      id: "test-" + i,
      type: i % 2 ? "reading" : "vocabulary",
      prompt: "練習問題 " + (i + 1),
      choices: ["A", "B"],
      answerIndex: i % 2,
      frequencyBand: "basic",
    })),
  });
  write(dir, "meta", {
    catalogId: id,
    version: 1,
    sourceUrl,
    excerpt: "合成テスト教材",
    fetchedAt,
    contentHash: sha(text),
    provenance: [
      {
        tool: "chatgpt-cli",
        model: "synthetic-test-only",
        generatedAt: fetchedAt,
        promptVersion: "fixture",
        scope: "test",
      },
    ],
  });
  const source = { text, textHash: sha(text), ordinal: 0 };
  write(dir, "passages", {
    passages: [
      {
        ...source,
        id: passageId,
        kind: "paragraph",
        anchor: passageId,
        headingPath: [],
        sentences: [{ ...source, id: sentenceId }],
      },
    ],
  });
  const base = {
    citations: [passageId],
    targetId: passageId,
    language: "ja",
    detailLevel: "detailed",
    content: translation,
  };
  write(dir, "artifacts", {
    artifacts: [
      ...["word", "phrase", "sentence", "paragraph", "section", "page"].map(
        (granularity) => ({
          ...base,
          id: id + "-" + granularity,
          kind: "translation",
          granularity,
          targetId: granularity === "sentence" ? sentenceId : passageId,
          content:
            granularity === "word"
              ? "lantern = ランタン"
              : granularity === "phrase"
                ? "signals the train = 列車に合図する"
                : translation,
        }),
      ),
      ...["one_line", "per_paragraph", "detailed"].map((detailLevel) => ({
        ...base,
        id: id + "-" + detailLevel,
        kind: "summary",
        detailLevel,
        granularity: "section",
      })),
      {
        ...base,
        id: "syntax",
        kind: "explanation",
        granularity: "sentence",
        targetId: sentenceId,
        content: "signals は現在形の動詞です。",
      },
      {
        ...base,
        id: "diagram",
        kind: "diagram",
        granularity: "page",
        targetId: id,
        content: `flowchart LR\n A["灯り"] --> B["列車"]\n%% sources {"A":"${passageId}","B":"${passageId}"}`,
      },
    ],
  });
  const question = {
    sectionHeadingPath: [],
    citations: [passageId],
    conceptIds: [id],
    explanation: "列車に合図します。",
  };
  write(dir, "quiz", {
    questions: [
      {
        ...question,
        id: "question-1",
        type: "choice",
        prompt: "合図の相手は？",
        choices: ["列車", "船"],
        answerIndex: 0,
      },
      {
        ...question,
        id: "question-2",
        type: "free_text",
        prompt: "灯りを使う理由は？",
      },
    ],
  });
}

async function verify(root: string) {
  writeFixture(root);
  const content = await load(root);
  const sql = seed(content);
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: "public-ci",
          compatibilityDate: "2026-04-01",
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": { type: "esm", contents: "export default {}" },
            },
          },
          env: { DB: { type: "d1", id: "DB" } },
        },
      },
    ],
  });
  try {
    const DB = await mf.getD1Database("DB");
    const migrations = "src/worker/db/migrations";
    for (const file of readdirSync(migrations)
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      const statements = readFileSync(join(migrations, file), "utf8")
        .split("--> statement-breakpoint")
        .filter((s) => s.trim());
      await DB.batch(statements.map((statement) => DB.prepare(statement)));
    }
    await DB.exec(sql);
    await DB.exec(sql);
    assert.deepEqual(
      (await DB.prepare("PRAGMA foreign_key_check").all()).results,
      [],
    );
    const token = randomUUID();
    const session = createHash("sha256").update(token).digest("base64url");
    const email = "reader@example.test";
    await DB.batch([
      DB.prepare("INSERT INTO allowlist(email) VALUES (?)").bind(email),
      DB.prepare(
        "INSERT INTO users(id,email,google_sub,display_name,role) VALUES ('reader',?,'test','Reader','member')",
      ).bind(email),
      DB.prepare(
        "INSERT INTO sessions(id,user_id,expires_at) VALUES (?,'reader','2099-01-01')",
      ).bind(session),
    ]);
    const origin = "https://example.test";
    const get = (path: string, auth = true) =>
      app.request(
        origin + "/api/" + path,
        { headers: auth ? { cookie: "session=" + token } : {} },
        { DB, APP_ORIGIN: origin, OPERATOR_EMAIL: "operator@example.test" },
      );
    const passages = "documents/" + id + "/passages";
    assert.equal((await get(passages, false)).status, 401);
    assert.equal((await get("admin/ai-requests")).status, 403);
    const readList = async (path: string) => {
      const response = await get(path);
      assert.equal(response.status, 200, path);
      const items = await response.json();
      assert(Array.isArray(items) && items.length === 1, path);
      return items[0];
    };
    assert.equal((await readList("catalog")).id, id);
    assert.equal((await readList(passages)).text, text);
    assert.equal((await readList("search?q=lantern")).passageId, passageId);
    assert.equal(
      (await readList("search?q=" + encodeURIComponent("列車"))).translation,
      translation,
    );
    assert.equal(
      (
        await readList(
          "documents/" +
            id +
            "/artifacts?kind=translation&granularity=sentence",
        )
      ).targetId,
      sentenceId,
    );
    await DB.prepare("DELETE FROM allowlist WHERE email=?").bind(email).run();
    assert.equal((await get(passages)).status, 401);
    console.log(
      "Synthetic content, D1 replay, reader, bilingual search, role checks and session revocation passed.",
    );
  } finally {
    await mf.dispose();
  }
}
const root = mkdtempSync(join(tmpdir(), "yomidoc-public-"));
try {
  await verify(root);
} finally {
  rmSync(root, { recursive: true, force: true });
}
