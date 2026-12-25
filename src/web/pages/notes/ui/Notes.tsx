import { TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { Results, notify } from "../../../shared/ui";
import { rpc, type Note } from "../../../shared/api";
export function Notes() {
  const [notes, set] = useState<Note[] | null>(),
    [q, query] = useState("");
  useEffect(() => {
    rpc
      .annotations({})
      .then(set)
      .catch((e) => {
        set(null);
        notify(e);
      });
  }, []);
  const results =
    notes &&
    notes.filter((n) =>
      [n.note, n.quote, n.title]
        .join(" ")
        .toLowerCase()
        .includes(q.toLowerCase()),
    );
  return (
    <>
      <h1>ハイライトとメモ</h1>
      <TextInput
        label="メモ・引用を検索"
        type="search"
        value={q}
        onChange={(e) => query(e.target.value)}
      />
      <Results
        items={results}
        empty={
          notes?.length
            ? "一致するメモや引用がありません。検索語を変えてください。"
            : "本文の一部を選んでメモを残せます。"
        }
      >
        {(n) => (
          <section className="card" key={n.id}>
            {n.previousText ? (
              <>
                <a href={"#read/" + n.documentId}>{n.title} の最新版へ</a>
                <details>
                  <summary>旧版の原文</summary>
                  <p lang="en">{n.previousText}</p>
                </details>
              </>
            ) : (
              <a href={"#read/" + n.documentId + "/" + n.passageId}>
                {n.title}
              </a>
            )}
            <blockquote lang="en">{n.quote}</blockquote>
            {n.note && <p>{n.note}</p>}
            <button
              onClick={() =>
                rpc
                  .deleteAnnotation({ id: n.id })
                  .then(() =>
                    set((items) => items?.filter((x) => x.id !== n.id)),
                  )
                  .catch(notify)
              }
            >
              削除
            </button>
          </section>
        )}
      </Results>
    </>
  );
}
