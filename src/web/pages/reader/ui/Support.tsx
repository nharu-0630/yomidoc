import { Languages } from "lucide-react";
import { useEffect, useState } from "react";
import { rpc, type Passage, type User } from "../../../shared/api";
import { jump, notify } from "../../../shared/ui";
type Artifact = Awaited<ReturnType<typeof rpc.artifacts>>[number];

import { modes, modeLabel } from "../../../shared/modes";
export function Support({
  id,
  p,
  user,
}: {
  id: string;
  p: Passage;
  user: User;
}) {
  const [items, set] = useState<Artifact[] | null>(),
    [mode, change] = useState(user.settings.support || "none");
  useEffect(() => {
    rpc
      .artifacts({ id })
      .then(set)
      .catch((e) => {
        set(null);
        notify(e);
      });
  }, [id]);
  useEffect(() => {
    function reduce(event: Event) {
      const support = (event as CustomEvent<string>).detail;
      user.settings.support = support;
      user.settings.glosses = false;
      change(support);
      notify(
        "支援を「" +
          modeLabel(support) +
          "」に調整しました。読書支援から変更できます。",
      );
    }
    window.addEventListener("support-reduced", reduce);
    return () => window.removeEventListener("support-reduced", reduce);
  }, [user]);
  const visible = (items ?? []).filter((a) => {
    if (!a.citations.includes(p.id)) return false;
    if (
      user.settings.glosses &&
      mode === "sentence" &&
      a.kind === "translation" &&
      a.granularity === "word"
    )
      return true;
    if (mode === "explanation")
      return ["code_explanation", "explanation"].includes(a.kind);
    if (a.kind === "summary")
      return (
        a.detailLevel === mode &&
        a.granularity === (mode === "per_paragraph" ? "paragraph" : "section")
      );
    return a.kind === "translation" && a.granularity === mode;
  });
  const translated = visible.some(
    (a) =>
      a.kind === "translation" &&
      ["sentence", "paragraph", "section", "page"].includes(
        a.granularity ?? "",
      ),
  );
  useEffect(() => {
    if (p.kind !== "paragraph" || !items) return;
    const timer = setTimeout(
      () => {
        rpc.recordSupport({ passageId: p.id, translated }).catch(notify);
      },
      translated ? 0 : 800,
    );
    return () => clearTimeout(timer);
  }, [p.id, items, translated]);
  return (
    <>
      <label>
        <Languages size={18} />
        <select
          aria-label="読書支援"
          value={mode}
          onChange={(e) => {
            const support = e.target.value as keyof typeof modes;
            change(support);
            rpc
              .settings({ support })
              .then(() => {
                user.settings.support = support;
              })
              .catch(notify);
          }}
        >
          {Object.entries(modes).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {mode !== "none" && (
        <div className="reader-aids" key={p.id}>
          {user.settings.summary && mode !== user.settings.summary && (
            <button onClick={() => change(user.settings.summary!)}>
              要約を読む（{modes[user.settings.summary as keyof typeof modes]}）
            </button>
          )}
          {mode !== "none" && items === undefined && (
            <p role="status">読み込み中…</p>
          )}
          {mode !== "none" && items === null && (
            <p role="status">読書支援を再読み込みしてください。</p>
          )}
          {mode !== "none" && items && !visible.length && (
            <p>本文の段落を選んでください。</p>
          )}
          {visible.map((a) => (
            <div className={"aid " + a.kind} key={a.id}>
              <small>
                {a.kind === "translation"
                  ? "翻訳"
                  : a.kind === "summary"
                    ? "要約"
                    : "AI 解説"}
              </small>
              {a.targetId.includes(":s") && (
                <p lang="en">
                  {p.sentences.find((s) => s.id === a.targetId)?.text}
                </p>
              )}
              <p>{a.content}</p>
              <div className="citations">
                {a.citations.map((pid) => (
                  <button key={pid} onClick={() => jump(pid)}>
                    原文 {Number(pid.split(":p")[1]) + 1}
                  </button>
                ))}
                <button
                  onClick={() => {
                    const reason = prompt("誤りの内容を入力してください");
                    if (reason?.trim())
                      rpc
                        .report({ id: a.id, reason })
                        .then(() => notify("指摘を記録しました"))
                        .catch(notify);
                  }}
                >
                  誤りを報告
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
