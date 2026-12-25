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
    <div className="coach">
      {data && (
        <section>
          <h2>原文で読めた割合</h2>
          <p>
            対訳や段落以上の翻訳を表示しなかった段落を、1日1箇所ずつ数えます。
          </p>
          {data.weeks.map(({ week, total, independent }, i) => (
            <div className="week" key={week}>
              <span>
                {i === 0 ? "今週" : week.slice(5).replace("-", "/") + "〜"}
              </span>
              <Progress
                value={total ? (100 * independent) / total : 0}
                aria-label={week}
              />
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
          <h3>読書支援　{modeLabel(data.mode)}</h3>
          <Switch
            label="支援を自動で減らす"
            checked={data.enabled}
            disabled={busy}
            onChange={(e) => update(e.currentTarget.checked)}
          />
          <p>
            前回の変更後に選択式を3問以上解き、正答率80%以上で1段階減らします。読書画面からいつでも変更できます。
          </p>
          <p>
            選択式　{data.correct} / {data.attempts} 問正解
          </p>
          {data.next && (
            <Button disabled={busy} onClick={() => update()}>
              「{modeLabel(data.next)}」に減らす
            </Button>
          )}
        </section>
      )}
      {docs && (
        <section>
          <h2>次の一歩</h2>
          <p>
            既知語率90%に近い未読教材のうち、関連概念になじみがあるものを優先します。
          </p>
          {!docs.length && <p>すべての教材を開きました。</p>}
          {docs.map((d) => (
            <div key={d.id} className="suggested">
              <a href={"#read/" + d.id}>{d.title} ↗</a>
              {d.tentative && <small>学習データが少ないため参考候補</small>}
              <span>{d.reason}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
