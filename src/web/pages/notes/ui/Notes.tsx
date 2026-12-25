import { Button } from "@mantine/core";
import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Results, SearchField, notify } from "../../../shared/ui";
import { rpc, type Note } from "../../../shared/api";
import "./notes.css";

export function Notes() {
  const [notes, set] = useState<Note[] | null>(),
    [q, query] = useState(""),
    [deleting, setDeleting] = useState<Note["id"]>();
  useEffect(() => {
    rpc
      .annotations({})
      .then(set)
      .catch((e) => {
        set(null);
        notify(e);
      });
  }, []);
  async function remove(id: Note["id"]) {
    setDeleting(id);
    try {
      await rpc.deleteAnnotation({ id });
      set((items) => items?.filter((item) => item.id !== id));
    } catch (error) {
      notify(error);
    } finally {
      setDeleting(undefined);
    }
  }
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
      <SearchField label="メモ・引用を検索" value={q} onChange={query} />
      <Results
        items={results}
        empty={
          notes?.length
            ? "一致するメモや引用がありません。検索語を変えてください。"
            : "本文の一部を選んでメモを残せます。"
        }
      >
        {(n) => (
          <section className="card note-card" key={n.id}>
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
            <Button
              variant="subtle"
              color="red"
              loading={deleting === n.id}
              disabled={deleting !== undefined}
              leftSection={<Trash2 size={16} aria-hidden />}
              onClick={() => remove(n.id)}
            >
              削除
            </Button>
          </section>
        )}
      </Results>
    </>
  );
}
