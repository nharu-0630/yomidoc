import { useState } from "react";
import { Button, Group, Radio, Stack, Textarea } from "@mantine/core";
import { rpc, type Passage } from "../../../shared/api";
import { jump, notify } from "../../../shared/ui";
import "./quiz.css";

type Quiz = Awaited<ReturnType<typeof rpc.quiz>>;
type Result = Awaited<ReturnType<typeof rpc.answerQuiz>>;
const labels = {
  choice: "概念",
  scenario: "シナリオ",
  free_text: "自由記述",
  cloze: "穴埋め",
};

function Citations({
  docId,
  ids,
  review = false,
}: {
  docId: string;
  ids: string[];
  review?: boolean;
}) {
  if (!ids.length) return <p>根拠なし</p>;
  return (
    <div className="citations">
      {ids.map((id) => (
        <a key={id} onClick={() => jump(id)} href={`#read/${docId}/${id}`}>
          {review ? "復習する" : "原文"} {Number(id.split(":p").at(-1)) + 1}
        </a>
      ))}
    </div>
  );
}
function Feedback({
  result,
  docId,
  choices,
}: {
  result: Result;
  docId: string;
  choices?: string[];
}) {
  const { ai, explanation, citations, correct, answerIndex } = result;
  return (
    <div className="quiz-feedback" role="status">
      {ai && (
        <>
          <strong>AI 添削 · 参考 {ai.score} 点</strong>
          <p>{ai.answer}</p>
          {ai.inference && (
            <p>
              <b>AI の推論</b>　{ai.inference}
            </p>
          )}
          <Citations docId={docId} ids={ai.citations} />
        </>
      )}
      <strong>
        {correct === null ? "解答例" : correct ? "正解" : "もう一度確認"}
      </strong>
      {correct === false && answerIndex !== undefined && (
        <p>正解は「{choices?.[answerIndex]}」です。</p>
      )}
      <p>{explanation}</p>
      <Citations docId={docId} ids={citations} review={correct === false} />
    </div>
  );
}

export function Comprehension({
  docId,
  passageId,
  passages,
}: {
  docId: string;
  passageId: string;
  passages: Passage[];
}) {
  const headings = passages.filter((p) => p.kind === "heading");
  const current = passages.find((p) => p.id === passageId);
  const [selected, setSelected] = useState<string>();
  const section =
    selected ??
    headings.findLast((p) => p.ordinal <= (current?.ordinal ?? 0))?.id ??
    passageId;
  const [quiz, setQuiz] = useState<Quiz>();
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<string[]>([]);
  const question = quiz?.questions[index];
  const open = question?.type === "free_text";
  function change(i: number) {
    setIndex(i);
    setAnswer("");
    setResult(undefined);
  }
  async function start() {
    setBusy(true);
    try {
      const data = await rpc.quiz({ documentId: docId, section });
      change(0);
      setReview([]);
      setQuiz(data);
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (!question || !quiz || busy) return;
    setBusy(true);
    try {
      const response = await rpc.answerQuiz({
        attemptId: question.attemptId,
        answer: open ? answer : Number(answer),
      });
      setResult(response);
      if (response.support)
        window.dispatchEvent(
          new CustomEvent("support-reduced", { detail: response.support }),
        );
      setQuiz({ ...quiz, mastery: response.mastery });
      if (response.correct === false)
        setReview([...new Set([...review, ...response.citations])]);
    } catch (e) {
      notify(e);
    } finally {
      if (open) window.dispatchEvent(new Event("ai-usage-changed"));
      setBusy(false);
    }
  }
  return (
    <details className="quiz" open>
      <summary hidden>理解度チェック</summary>
      {quiz && (
        <Stack gap="sm">
          <a href={quiz.sourceUrl} target="_blank" rel="noreferrer">
            {docId.startsWith("intro-") ? "参考資料" : quiz.title} ↗
          </a>
          {question ? (
            <>
              <small>
                {index + 1} / {quiz.questions.length}　{labels[question.type]}
              </small>
              {open ? (
                <Textarea
                  label={question.prompt}
                  description="AI 添削は2クレジット。参考点は習熟度・読了に影響しません。"
                  maxLength={1000}
                  value={answer}
                  disabled={busy || !!result}
                  onChange={(e) => setAnswer(e.target.value)}
                  autosize
                  minRows={3}
                />
              ) : (
                <Radio.Group
                  name={question.attemptId}
                  label={question.prompt}
                  value={answer}
                  onChange={setAnswer}
                >
                  <Stack gap="xs" mt="xs">
                    {question.choices?.map((choice, i) => (
                      <Radio
                        key={i}
                        value={String(i)}
                        label={choice}
                        disabled={busy || !!result}
                      />
                    ))}
                  </Stack>
                </Radio.Group>
              )}
              {result && (
                <Feedback
                  result={result}
                  docId={docId}
                  choices={question.choices}
                />
              )}
              <Group gap="xs">
                {!result && (
                  <Button
                    disabled={!answer.trim()}
                    loading={busy}
                    onClick={submit}
                  >
                    {open ? "AI 添削を受ける" : "答え合わせ"}
                  </Button>
                )}
                <Button
                  disabled={busy}
                  variant={result ? "filled" : "subtle"}
                  onClick={() => change(index + 1)}
                >
                  {!result
                    ? "スキップ"
                    : index + 1 === quiz.questions.length
                      ? "結果を見る"
                      : "次の問題"}
                </Button>
              </Group>
            </>
          ) : (
            <>
              <strong>
                {quiz.questions.length
                  ? "チェック終了"
                  : "この節には問題がありません。"}
              </strong>
              {review.length > 0 && (
                <>
                  <p>間違えた問題の根拠を読み直しましょう。</p>
                  <Citations ids={review} docId={docId} review />
                </>
              )}
            </>
          )}
          {quiz.mastery.map((m) => (
            <small key={m.id}>
              {m.name} の習熟度　{Math.round(m.score * 100)}%（選択式{" "}
              {m.attempts} 問）
            </small>
          ))}
        </Stack>
      )}
      {!question && (
        <>
          {headings.length > 1 && (
            <label>
              出題する節
              <select
                disabled={busy}
                value={section}
                onChange={(event) => setSelected(event.target.value)}
              >
                {headings.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.text}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Button mt="xs" onClick={start} loading={busy}>
            この節の問題を始める
          </Button>
        </>
      )}
    </details>
  );
}
