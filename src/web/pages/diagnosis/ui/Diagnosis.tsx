import { Button, Progress, Stack } from "@mantine/core";
import { useState } from "react";
import { rpc, type User } from "../../../shared/api";
import { notify } from "../../../shared/ui";
type Result = Awaited<ReturnType<typeof rpc.diagnose>>;
const levels = {
  beginner: ["初級", "文ごとに対訳・語注・詳細な要約・日本語の解説"],
  intermediate: ["中級", "段落の翻訳・段落ごとの要約・やさしい英語の解説"],
  advanced: ["上級", "原文中心・1行要約・やさしい英語の解説"],
};
export function Diagnosis({
  user,
  done,
}: {
  user: User;
  done: (user: User) => void;
}) {
  const [questions, setQuestions] = useState<
      Awaited<ReturnType<typeof rpc.diagnosticQuestions>>
    >([]),
    [answers, setAnswers] = useState<Record<string, number>>({}),
    [index, go] = useState(0),
    [busy, wait] = useState(false),
    [result, show] = useState<Result>(),
    [manual, choose] = useState(false);
  const q = questions[index];
  async function run(task: () => Promise<void>) {
    wait(true);
    try {
      await task();
    } catch (e) {
      notify(e);
    } finally {
      wait(false);
    }
  }
  function submit(data: Parameters<typeof rpc.diagnose>[0]) {
    void run(async () => {
      show(await rpc.diagnose(data));
      choose(false);
      setQuestions([]);
      go(0);
      setAnswers({});
    });
  }
  return (
    <section style={{ maxWidth: 570, margin: "0 auto" }}>
      <Stack gap="lg">
        <h1>読書レベルの設定</h1>
        {manual ? (
          <>
            <h2>支援量を自分で選ぶ</h2>
            {(Object.keys(levels) as Result["levelBand"][]).map((level) => (
              <button
                key={level}
                disabled={busy}
                style={{ padding: 16, textAlign: "left" }}
                onClick={() => submit({ levelBand: level })}
              >
                <strong>{levels[level][0]}</strong>
                <br />
                {levels[level][1]}
              </button>
            ))}
            <Button variant="subtle" onClick={() => choose(false)}>
              戻る
            </Button>
          </>
        ) : result ? (
          <>
            <h2>
              {result.score !== null ? result.score + " / 10 問正解 ・ " : ""}
              {levels[result.levelBand][0]}
            </h2>
            <p>{levels[result.levelBand][1]}</p>
            <Button
              onClick={() =>
                done({
                  ...user,
                  levelBand: result.levelBand,
                  settings: { ...user.settings, ...result.settings },
                })
              }
            >
              教材へ進む
            </Button>
            <Button variant="subtle" onClick={() => choose(true)}>
              支援量を選び直す
            </Button>
          </>
        ) : q ? (
          <>
            <small>
              第 {index + 1} 問 / {questions.length}　
              {q.type === "reading" ? "読解" : "語彙"}
            </small>
            <Progress value={(100 * (index + 1)) / questions.length} />
            <h2>{q.prompt}</h2>
            {q.choices.map((choice, i) => (
              <Button
                key={i}
                variant={answers[q.id] === i ? "filled" : "default"}
                disabled={busy}
                onClick={() => {
                  const next = { ...answers, [q.id]: i };
                  setAnswers(next);
                  if (index === questions.length - 1) submit({ answers: next });
                  else go(index + 1);
                }}
              >
                {choice}
              </Button>
            ))}
            <Button
              variant="subtle"
              disabled={busy}
              onClick={() => (index ? go(index - 1) : setQuestions([]))}
            >
              戻る
            </Button>
          </>
        ) : (
          <>
            <p>
              語彙と読解の10問で、翻訳や解説の量を決めます。目安は5分以内です。あとからいつでも変更できます。
            </p>
            {user.levelBand && (
              <p>
                現在の設定　{levels[user.levelBand as Result["levelBand"]]?.[0]}
              </p>
            )}
            <Button
              loading={busy}
              onClick={() =>
                run(async () => {
                  const qs = await rpc.diagnosticQuestions();
                  if (qs.length !== 10)
                    throw new Error("診断問題が不足しています");
                  setQuestions(qs);
                })
              }
            >
              診断を始める
            </Button>
            <Button variant="outline" onClick={() => choose(true)}>
              診断せず自分で選ぶ
            </Button>
          </>
        )}
      </Stack>
    </section>
  );
}
