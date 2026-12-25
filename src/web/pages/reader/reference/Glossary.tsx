import { Button, Textarea, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { rpc } from "../../../shared/api";

type Term = Awaited<ReturnType<typeof rpc.glossary>>[number];

function Entry({ term, hidden }: { term: Term; hidden: boolean }) {
  const [draft, edit] = useState(term.note);
  const [saved, save] = useState(term.note);
  const [status, setStatus] = useState<"saving" | "error" | "saved">();
  async function submit() {
    setStatus("saving");
    try {
      const { note } = await rpc.glossaryNote({ id: term.id, note: draft });
      edit(note);
      save(note);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }
  return (
    <section hidden={hidden} className="glossary-entry">
      <h3>
        <span lang="en">{term.term}</span>　{term.translation}
      </h3>
      <p>
        {term.definition}　
        <a href={term.source} target="_blank" rel="noreferrer">
          出典 ↗
        </a>
      </p>
      <Textarea
        label="自分だけのメモ"
        aria-label={term.term + " の個人メモ"}
        value={draft}
        maxLength={2000}
        disabled={status === "saving"}
        onChange={(e) => {
          edit(e.target.value);
          setStatus(undefined);
        }}
      />
      <Button
        size="sm"
        variant="outline"
        loading={status === "saving"}
        disabled={draft.trim() === saved}
        onClick={submit}
      >
        {saved && !draft.trim() ? "メモを削除" : "メモを保存"}
      </Button>
      {status === "error" && (
        <span role="alert">保存できませんでした。再度お試しください。</span>
      )}
      {status === "saved" && (
        <small role="status">{saved ? "保存しました" : "削除しました"}</small>
      )}
    </section>
  );
}

export function Glossary() {
  const [terms, setTerms] = useState<Term[] | null>();
  const [query, setQuery] = useState("");
  useEffect(() => {
    rpc
      .glossary()
      .then(setTerms)
      .catch(() => setTerms(null));
  }, []);
  if (!terms)
    return (
      <p role="status">
        {terms === null ? "用語集を読み込めませんでした。" : "読み込み中…"}
      </p>
    );
  const matches = (t: Term) =>
    [t.term, t.translation, t.definition].some((s) =>
      s.toLowerCase().includes(query.trim().toLowerCase()),
    );
  return (
    <>
      <TextInput
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        label="用語・対訳・定義で検索"
        type="search"
      />
      {terms.map((term) => (
        <Entry key={term.id} term={term} hidden={!matches(term)} />
      ))}
      {!terms.some(matches) && <p role="status">一致する用語はありません。</p>}
    </>
  );
}
