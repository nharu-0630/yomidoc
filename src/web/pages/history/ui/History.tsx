import { useEffect, useState } from "react";
import { rpc } from "../../../shared/api";
import { notify } from "../../../shared/ui";
import { Citation, scopes, AnswerView } from "../../../entities/conversation";
type Chat = Awaited<ReturnType<typeof rpc.conversation>>;
export function History() {
  const [list, set] = useState<Awaited<ReturnType<typeof rpc.conversations>>>(),
    [chat, open] = useState<Chat>(),
    [limit, show] = useState(10);
  useEffect(() => {
    rpc.conversations().then(set).catch(notify);
  }, []);
  return (
    <>
      <h1>質問履歴</h1>
      {!list ? (
        <p>読み込み中…</p>
      ) : !list.length ? (
        <p>まだ質問はありません。</p>
      ) : (
        list.slice(0, limit).map((c) => (
          <section key={c.id} className="thread">
            <button
              aria-expanded={chat?.id === c.id}
              onClick={() =>
                chat?.id === c.id
                  ? open(undefined)
                  : rpc.conversation({ id: c.id }).then(open).catch(notify)
              }
            >
              {c.question}
            </button>
            {chat?.id === c.id && (
              <>
                <p>
                  {c.title}　{scopes[c.scope]}　
                  {c.passageId &&
                    !chat.archived.some((a) => a.id === c.passageId) && (
                      <Citation pid={c.passageId} />
                    )}
                </p>
                {c.selection && <blockquote>{c.selection}</blockquote>}
                {chat.archived.map((a) => (
                  <details key={a.id}>
                    <summary>
                      {a.title} 旧版（第{a.version}版）の原文{" "}
                      {Number(a.id.split(":p")[1]) + 1}
                    </summary>
                    <p lang="en">{a.text}</p>
                  </details>
                ))}
                {chat.messages.map((m, i) =>
                  m.role === "assistant" ? (
                    <AnswerView
                      key={i}
                      result={{ ...m, answer: m.content }}
                      archived={chat.archived}
                    />
                  ) : i > 0 ? (
                    <p key={i}>{m.content}</p>
                  ) : null,
                )}
              </>
            )}
          </section>
        ))
      )}
      {list && list.length > limit && (
        <button onClick={() => show(limit + 10)}>もっと見る</button>
      )}
    </>
  );
}
