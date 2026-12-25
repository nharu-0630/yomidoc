import { BookOpen } from "lucide-react";
import { WordStatus } from "../../../entities/word";
import { Button, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { rpc } from "../../../shared/api";
import { Results, notify } from "../../../shared/ui";
import "./vocabulary.css";

type Word = Awaited<ReturnType<typeof rpc.listWords>>[number];
const dates = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "medium",
  timeStyle: "short",
});
const grades = {
  again: "Again",
  hard: "Hard",
  good: "Good",
  easy: "Easy",
} as const;
type Grade = keyof typeof grades;
const time = (date: string) => (
  <time dateTime={date}>{dates.format(new Date(date))}</time>
);
const link = (word: Word) =>
  word.previousVersion ? (
    <span>
      旧版（第{word.previousVersion}版）の例文　
      <a href={"#read/" + word.documentId}>{word.title} の最新版へ</a>
    </span>
  ) : (
    <a href={`#read/${word.documentId}/${word.passageId}`}>
      {word.title} の原文へ
    </a>
  );

function cloze({ sentence, surface }: Word) {
  const literal = surface.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return sentence.replace(new RegExp(literal, "gi"), "＿＿＿");
}

function Recall({
  word,
  onGrade,
}: {
  word: Word;
  onGrade: (grade: Grade) => Promise<void>;
}) {
  const [answer, setAnswer] = useState("");
  const [revealed, show] = useState(false);
  const [pending, setPending] = useState(false);
  const correct = word.surface.toLowerCase() === answer.trim().toLowerCase();
  async function grade(value: Grade) {
    setPending(true);
    try {
      await onGrade(value);
    } catch (e) {
      notify(e);
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="recall">
      <h2>空欄の語句と意味を思い出しましょう</h2>
      <p lang="en">{revealed ? word.sentence : cloze(word)}</p>
      {!revealed ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            show(true);
          }}
        >
          <TextInput
            label="原文の語句"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={answer}
            onChange={(e) => setAnswer(e.currentTarget.value)}
          />
          <Button type="submit">
            {answer.trim() ? "答え合わせ" : "答えを見る"}
          </Button>
        </form>
      ) : (
        <>
          <p role="status">
            {answer.trim() ? (correct ? "正解" : "不正解") : "正答"}　
            <strong lang="en">{word.surface}</strong>
            {word.meaning && "　" + word.meaning}
          </p>
          {!correct && answer.trim() && <p>あなたの回答　{answer}</p>}
          {word.translation && <p>対訳　{word.translation}</p>}
          {link(word)}
          <p>思い出しやすさを評価してください。</p>
          <div className="grades">
            {(Object.keys(grades) as Grade[]).map((key) => (
              <Button
                key={key}
                disabled={pending}
                variant={key === "good" ? "filled" : "default"}
                onClick={() => void grade(key)}
              >
                {grades[key]}
              </Button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function Vocabulary() {
  const [words, setWords] = useState<Word[] | null>();
  const [queue, setQueue] = useState<Word[]>([]);
  const [reviewing, review] = useState(false);
  const [filter, setFilter] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    Promise.all([rpc.listWords({}), rpc.reviewQueue()])
      .then(([list, due]) => {
        setWords(list);
        setQueue(due);
      })
      .catch((e) => {
        setWords(null);
        notify(e);
      });
  }, []);
  async function grade(value: Grade) {
    const word = queue[0];
    const data = await rpc.gradeWord({ vocabularyId: word.id, grade: value });
    setMessage(
      `「${word.surface}」の次回復習　${dates.format(new Date(data.dueAt))}`,
    );
    setWords((items) =>
      items?.map((w) =>
        w.id === word.id ? { ...w, dueAt: data.dueAt, state: data.state } : w,
      ),
    );
    setQueue(queue.slice(1));
    if (queue.length === 1) review(false);
  }
  async function toggle(word: Word) {
    const { state } = await rpc.setWordState({
      id: word.id,
      state: word.state === "known" ? "learning" : "known",
    });
    setWords((items) =>
      items?.map((w) => (w.id === word.id ? { ...w, state } : w)),
    );
  }
  return (
    <div className="vocabulary">
      <h1>語彙帳</h1>
      {!!words?.length && (
        <div className="review-count">
          {queue.length ? (
            <>
              <strong>復習 {queue.length} 件</strong>
              <Button
                variant={reviewing ? "default" : "filled"}
                onClick={() => review(!reviewing)}
              >
                {reviewing ? "復習を中断" : "復習を始める"}
              </Button>
            </>
          ) : (
            "今の復習は完了です。"
          )}
        </div>
      )}
      {message && <p role="status">{message}</p>}
      {words?.length === 0 ? (
        <section className="word-empty">
          <p role="status">保存した語句はありません。</p>
          <p>教材の英文で語句を選ぶと、例文と一緒に復習できます。</p>
          <Button
            component="a"
            href="#home"
            leftSection={<BookOpen size={18} aria-hidden="true" />}
          >
            教材から語句を保存する
          </Button>
        </section>
      ) : reviewing && queue[0] ? (
        <Recall key={queue[0].id} word={queue[0]} onGrade={grade} />
      ) : (
        <>
          {!!words?.length && (
            <label>
              表示する語彙
              <select
                value={filter}
                onChange={(e) => setFilter(e.currentTarget.value)}
              >
                <option value="">すべて</option>
                <option value="learning">学習中</option>
                <option value="known">既知</option>
              </select>
            </label>
          )}
          <Results
            items={words?.filter((w) => !filter || w.state === filter) ?? words}
            empty="該当する語句はありません。"
          >
            {(w) => (
              <section className="word-row" key={w.id}>
                <div>
                  <h2 lang="en">{w.surface}</h2>
                  {w.meaning && <p>{w.meaning}</p>}
                </div>
                <p lang="en">{w.sentence}</p>
                <div className="word-meta">
                  {link(w)}
                  <span>次回 {time(w.dueAt)}</span>
                </div>
                <div className="word-state">
                  <WordStatus state={w.state} />
                  <Button
                    variant="outline"
                    onClick={() => toggle(w).catch(notify)}
                  >
                    {w.state === "learning" ? "既知にする" : "学習中に戻す"}
                  </Button>
                </div>
              </section>
            )}
          </Results>
        </>
      )}
    </div>
  );
}
