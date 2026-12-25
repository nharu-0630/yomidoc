import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Progress, Switch } from "@mantine/core";
import { rpc, type User } from "../../../shared/api";
import { notify } from "../../../shared/ui";
import { modeLabel } from "../../../shared/modes";
import "./coach.css";

export function Coach({ user }: { user: User }) {
  const [data, set] = useState<Awaited<ReturnType<typeof rpc.coaching>>>(),
    [docs, show] = useState<Awaited<ReturnType<typeof rpc.recommendations>>>(),
    [busy, wait] = useState(false);
  useEffect(() => {
    rpc.coaching().then(set).catch(notify);
    rpc.recommendations().then(show).catch(notify);
  }, []);
  async function update(enable?: boolean) {
    wait(true);
    try {
      if (enable !== undefined) {
        await rpc.settings({ fadeOut: enable });
        user.settings.fadeOut = enable;
      } else {
        const { support } = await rpc.reduceSupport();
        user.settings.support = support;
        user.settings.glosses = false;
      }
      set(await rpc.coaching());
    } catch (e) {
      notify(e);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {data && (
        <section className="learning-block coach">
          <h2>原文で読めた割合</h2>
          {data.weeks.slice(0, 1).map(({ week, total, independent }) => (
            <div key={week} className="week">
              <span>今週</span>
              <strong>
                {total
                  ? Math.round((100 * independent) / total) + "%"
                  : "記録なし"}
              </strong>
              {!!total && (
                <span>
                  {independent} / {total} 段落
                </span>
              )}
              <Progress
                value={total ? (100 * independent) / total : 0}
                aria-label="今週の割合"
              />
            </div>
          ))}
          <details>
            <summary>過去3週と集計方法</summary>
            {data.weeks.slice(1).map(({ week, total, independent }) => (
              <div className="past-week" key={week}>
                <span>{week.slice(5).replace("-", "/")}〜</span>
                <span>
                  {total
                    ? Math.round((100 * independent) / total) +
                      "%（" +
                      independent +
                      "/" +
                      total +
                      "）"
                    : "記録なし"}
                </span>
              </div>
            ))}
            <p>
              対訳や段落以上の翻訳を使わずに読んだ段落の割合です。同じ段落は1日1回数えます。
            </p>
          </details>
          <h3>読書支援</h3>
          <p>現在は「{modeLabel(data.mode)}」</p>
          <Switch
            size="lg"
            labelPosition="left"
            onLabel="ON"
            offLabel="OFF"
            label="支援を自動で減らす"
            checked={data.enabled}
            disabled={busy}
            onChange={(e) => update(e.currentTarget.checked)}
          />
          <p>
            {data.enabled
              ? "選択式を3問以上解き、正答率が80%以上になると支援が1段階減ります。"
              : "条件を満たすと、支援を減らす提案だけを表示します。"}
          </p>
          <details>
            <summary>自動調整の条件と正答率</summary>
            <p>
              前回の変更から選択式を3問以上解き、正答率80%以上で1段階減らします。読書画面からいつでも変更できます。
            </p>
            <p>
              {data.attempts
                ? data.attempts +
                  "問中" +
                  data.correct +
                  "問正解（" +
                  Math.round((data.correct * 100) / data.attempts) +
                  "%）"
                : "まだ回答がありません。"}
            </p>
          </details>
          {data.next && (
            <Button mt="sm" disabled={busy} onClick={() => update()}>
              「{modeLabel(data.next)}」に減らす
            </Button>
          )}
        </section>
      )}
      {docs && (
        <section className="learning-block coach">
          <h2>次の一歩</h2>
          {!docs.length && <p>すべての教材を開きました。</p>}
          {docs.map((d, i) => (
            <div key={d.id} className="suggested">
              {i === 0 && docs.some((item) => item.tentative) && (
                <p>学習記録が少ないため、参考候補を含みます。</p>
              )}
              <a href={"#read/" + d.id}>
                {d.title}
                <ChevronRight size={18} />
              </a>
            </div>
          ))}
          {!!docs.length && (
            <details>
              <summary>推薦の理由</summary>
              <p>
                知っている語が90%に近く、関連する概念になじみのある未読教材を優先します。
              </p>
              {docs.map((d) => (
                <p key={d.id}>
                  <strong>
                    {d.title}
                    {d.tentative ? "（参考候補）" : ""}
                  </strong>
                  <br />
                  {d.reason}
                </p>
              ))}
            </details>
          )}
        </section>
      )}
    </>
  );
}
