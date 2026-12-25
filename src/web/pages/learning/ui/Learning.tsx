import {
  BookOpen,
  BookMarked,
  ListChecks,
  ChevronRight,
  Check,
} from "lucide-react";
import { useEffect, useState, type PropsWithChildren } from "react";
import { Button, Group, Progress, Stack } from "@mantine/core";
import { rpc } from "../../../shared/api";
import { notify } from "../../../shared/ui";
import "./learning.css";

const read = (id: string, pid?: string | null) =>
  "#read/" + id + (pid ? "/" + pid : "");
const percent = (value: number) => Math.round(100 * value);
const reasons = {
  quiz_miss: "確認問題で間違えた箇所を読み直しましょう。",
  vocabulary_difficulty: "復習で難しかった語句を原文で確認しましょう。",
  compare_after_reading:
    "読み終えたサービスと、もう一方のクラウドでの役割を比べましょう。",
};
type Plan = Awaited<ReturnType<typeof rpc.learningPaths>>[number];
type Proposal = Awaited<ReturnType<typeof rpc.proposals>>[number];
type Session = Awaited<ReturnType<typeof rpc.today>>;

function FixedPath({ plans, target }: { plans: Plan[]; target?: string }) {
  const [selected, setSelected] = useState("");
  const plan =
    plans.find((p) => p.id === selected) ??
    plans.find((p) => p.items.some((i) => i.documentId === target)) ??
    plans[0];
  if (!plan) return <p>現在、学習パスはありません。</p>;
  return (
    <section className="learning-block">
      <h2>固定パス</h2>
      <Group className="path-options" gap="var(--space-2)">
        {plans.map((p) => (
          <Button
            key={p.id}
            aria-pressed={p.id === plan.id}
            onClick={() => setSelected(p.id)}
            variant={p.id === plan.id ? "filled" : "outline"}
          >
            {p.title}
          </Button>
        ))}
      </Group>
      <p>{plan.goal}</p>
      <small>
        読了　{plan.completed} / {plan.total} 件（{percent(plan.completionRate)}
        %）
      </small>
      <Progress
        mt={6}
        value={percent(plan.completionRate)}
        aria-label={plan.title + "の読了率"}
      />
      {plan.next ? (
        <p>
          次に読む　<a href={read(plan.next.documentId)}>{plan.next.title}</a>
          <br />
          <small>未読の教材のうち、固定パスで最初の項目です。</small>
        </p>
      ) : (
        <p>すべての教材を読み終えました。</p>
      )}
      <ol className="path-list">
        {plan.items.map((item, i) => (
          <li key={item.id}>
            <span className="path-position">
              {item.completedAt ? "読了" : i + 1}
            </span>
            <div>
              <a href={read(item.documentId)}>{item.title}</a>
              <div>{item.objective}</div>
              {item.prerequisites.length > 0 && (
                <small>前提　{item.prerequisites.join("、")}</small>
              )}
            </div>
            {item.counterpartId && (
              <a className="path-counterpart" href={read(item.counterpartId)}>
                比較　{item.counterpartTitle}
              </a>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Adjustments({ initial }: { initial: Proposal[] }) {
  const [items, setItems] = useState(initial);
  const [busy, setBusy] = useState("");
  async function act(p: Proposal, action: "accept" | "defer" | "explain") {
    setBusy(p.id);
    try {
      const id = { id: p.id };
      if (action === "defer") {
        await rpc.deferProposal(id);
        setItems(items.filter((item) => item !== p));
      } else {
        let change: Partial<Proposal>;
        if (action === "accept") {
          await rpc.acceptProposal(id);
          change = { status: "accepted" };
        } else change = { wording: await rpc.wordProposal(id) };
        setItems(
          items.map((item) => (item === p ? { ...p, ...change } : item)),
        );
      }
    } catch (error) {
      notify(error);
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="learning-block">
      <h2>追加の学習提案</h2>
      {!items.length && (
        <p>確認問題や語彙復習の結果、読了した教材に応じて提案します。</p>
      )}
      {items.map((p) => (
        <div key={p.id} className="learning-suggestion">
          <strong>
            {p.kind === "review" ? "復習" : "追加読書"}　{p.concept}
          </strong>
          <p>{reasons[p.code]}</p>
          {p.wording ? (
            <div className="ai-reason">
              <small>AI の提案理由</small>
              <p>{p.wording.answer}</p>
              {p.wording.inference && <p>AI の推論　{p.wording.inference}</p>}
              {p.wording.citations.length ? (
                <a href={read(p.documentId, p.passageId)}>根拠の原文</a>
              ) : (
                "根拠なし"
              )}
              　
              <a href={p.sourceUrl} target="_blank" rel="noreferrer">
                {p.documentId.startsWith("intro-") ? "参考資料" : "公式ページ"}{" "}
                ↗
              </a>
            </div>
          ) : (
            <Button
              variant="subtle"
              className="proposal-reason"
              loading={busy === p.id}
              disabled={!!busy}
              onClick={() => act(p, "explain")}
            >
              AI で理由を詳しく（1クレジット）
            </Button>
          )}
          {p.status === "accepted" ? (
            <p>
              受け入れ済み　
              <a href={read(p.documentId, p.passageId)}>{p.title}へ</a>
            </p>
          ) : (
            <Group
              className="proposal-actions"
              mt="var(--space-2)"
              gap="var(--space-2)"
            >
              <Button disabled={!!busy} onClick={() => act(p, "accept")}>
                受け入れる
              </Button>
              <Button
                variant="outline"
                disabled={!!busy}
                onClick={() => act(p, "defer")}
              >
                見送る
              </Button>
            </Group>
          )}
        </div>
      ))}
    </section>
  );
}

function Today({ session }: { session: Session }) {
  const { target, reviews, week } = session;
  return (
    <section className="learning-block today">
      <h2>今日のセッション</h2>
      {target ? (
        <div className="session-rows">
          <a href={read(target.documentId)}>
            {" "}
            <BookOpen />
            <span>
              読書<strong>{target.title}</strong>
            </span>
            {target.read ? <Check aria-label="読了済み" /> : <ChevronRight />}
          </a>
          <a href="#vocabulary">
            <BookMarked />
            <span>
              語彙復習
              <strong>
                {reviews.due ? "あと" + reviews.due + "語" : "復習待ちなし"}
              </strong>
              {!!reviews.reviewed && (
                <small>今日の復習 {reviews.reviewed} 回</small>
              )}
              {reviews.nextDue && !reviews.due && (
                <small>
                  次回{" "}
                  {new Date(reviews.nextDue).toLocaleString("ja-JP", {
                    timeZone: "Asia/Tokyo",
                    dateStyle: "short",
                    timeStyle: "short",
                  })}
                </small>
              )}
            </span>
            <ChevronRight />
          </a>
          <a href={read(target.documentId, "quiz")}>
            <ListChecks />
            <span>
              理解度チェック
              <strong>
                {target.checks ? target.checks + "問回答済み" : "問題を解く"}
              </strong>
            </span>
            {target.checks ? <Check /> : <ChevronRight />}
          </a>
        </div>
      ) : (
        <p>現在、対象の教材はありません。</p>
      )}
      <details>
        <summary>
          直近7日間で {week.filter((d) => d.complete).length} 日達成
        </summary>
        <div className="learning-week">
          {week.map((d) => (
            <div
              key={d.date}
              data-done={!!d.complete}
              aria-label={d.date + (d.complete ? " 達成" : " 未達成")}
            >
              {Number(d.date.slice(-2))}日<br />
              {d.complete ? "達成" : "—"}
            </div>
          ))}
        </div>
        <p>読了と確認問題への回答、期限が来た語があれば1回の復習で達成です。</p>
      </details>
    </section>
  );
}
async function load() {
  const [plans, session, proposals, dashboard] = await Promise.all([
    rpc.learningPaths(),
    rpc.today(),
    rpc.proposals(),
    rpc.dashboard(),
  ]);
  return { plans, session, proposals, dashboard };
}
export function Learning({ children }: PropsWithChildren) {
  const [data, setData] = useState<Awaited<ReturnType<typeof load>>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    load()
      .then(setData)
      .catch((error) => {
        setFailed(true);
        notify(error);
      });
  }, []);
  return (
    <>
      <h1>学習パス</h1>
      {data ? (
        <div className="learning-grid">
          <Today session={data.session} />
          <Stack gap="var(--space-3)">
            <FixedPath
              plans={data.plans}
              target={data.session.target?.documentId}
            />
            <Adjustments initial={data.proposals} />
          </Stack>
          <Stack gap="var(--space-3)">
            {children}
            <section className="learning-block">
              <h2>学習の記録</h2>
              <p>
                全教材の読了率　{percent(data.dashboard.completionRate)}%（
                {data.dashboard.completed} / {data.dashboard.total} 件）
              </p>
              <details open={data.dashboard.mastery.some((m) => !!m.passageId)}>
                <summary>概念別の習熟度</summary>
                {!data.dashboard.mastery.length && (
                  <p>確認問題の選択式に答えると正答率が表示されます。</p>
                )}
                {data.dashboard.mastery.map((m) => (
                  <p key={m.id + m.documentId}>
                    {m.name}　{percent(m.score)}%（{m.attempts} 問）
                    {m.passageId && (
                      <>
                        　
                        <a href={read(m.documentId, m.passageId)}>
                          間違えた箇所へ
                        </a>
                      </>
                    )}
                  </p>
                ))}
              </details>
            </section>
          </Stack>
        </div>
      ) : (
        <p role="status">
          {failed ? "学習記録を取得できませんでした。" : "読み込み中…"}
        </p>
      )}
    </>
  );
}
