import {
  BookmarkPlus,
  Highlighter,
  Languages,
  MessageCircle,
  ExternalLink,
  X,
  List,
  CheckCheck,
} from "lucide-react";
import { Modal, Portal } from "@mantine/core";
import { motion } from "motion/react";
import { SelectionTranslation } from "../SelectionTranslation";
import { WordRate } from "../../../entities/word";
import "./reader.css";
import { Completion } from "../Completion";
import { Revisions } from "../Revisions";
import { WordProvider, WordTools, WordText } from "../../../entities/word";
import { Reference } from "../reference/Reference";
import { Comprehension } from "../comprehension";
import { Ask } from "./Ask";
import { Support } from "./Support";
import { useEffect, useState } from "react";
import {
  rpc,
  type Doc,
  type Note,
  type Passage,
  type User,
} from "../../../shared/api";
import { notify, jump } from "../../../shared/ui";
import { Button, Textarea } from "@mantine/core";

function Original({ p, notes }: { p: Passage; notes: Note[] }) {
  const { text } = p;
  if (p.kind === "heading")
    return p.headingPath.length > 1 ? (
      <h3>
        <WordText text={text} />
      </h3>
    ) : (
      <h2>
        <WordText text={text} />
      </h2>
    );
  if (p.kind === "code")
    return (
      <pre>
        <code>{text}</code>
      </pre>
    );
  if (p.kind === "list")
    return (
      <ul>
        {text.split("\n").map((line, i) => (
          <li key={i}>
            <WordText text={line} />
          </li>
        ))}
      </ul>
    );
  if (p.kind === "table")
    return (
      <div className="table">
        <table>
          <tbody>
            {text.split("\n").map((line, i) => (
              <tr key={i}>
                {line.split("\t").map((cell, j) => (
                  <td key={j}>
                    <WordText text={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  const edges = [
    ...new Set([
      0,
      text.length,
      ...notes.flatMap((n) => {
        const i = text.indexOf(n.quote);
        return i < 0 ? [] : [i, i + n.quote.length];
      }),
    ]),
  ].sort((a, b) => a - b);
  return (
    <p>
      {edges.slice(1).map((end, i) => {
        const start = edges[i];
        const match = notes.find(
          (n) =>
            text.indexOf(n.quote) <= start &&
            text.indexOf(n.quote) + n.quote.length >= end,
        );
        const part = text.slice(start, end);
        return match ? (
          <mark title={match.note} key={start}>
            <WordText text={part} />
          </mark>
        ) : (
          <WordText key={start} text={part} />
        );
      })}
    </p>
  );
}

export function Reader({
  id,
  target: destination,
  user,
}: {
  id: string;
  target?: string;
  user: User;
}) {
  const target = destination === "quiz" ? undefined : destination;
  const [doc, setDoc] = useState<Doc | null>(),
    [passages, setPassages] = useState<Passage[]>([]),
    [notes, setNotes] = useState<Note[]>([]),
    [active, activate] = useState(""),
    [tool, open] = useState<"word" | "note" | "translate" | "quiz">(),
    [anchor, setAnchor] = useState<{ x: number; y: number; offset: number }>(),
    [selection, chooseText] = useState<{ id: string; text: string }>(),
    [draft, setDraft] = useState<{ id: string; text: string }>(),
    [note, write] = useState("");
  const quote = selection?.id === active ? selection.text : "";
  useEffect(() => {
    Promise.all([
      rpc.document({ id }),
      rpc.passages({ id }),
      rpc.annotations({}),
    ])
      .then(([d, ps, ns]) => {
        setDoc(d);
        setPassages(ps);
        setNotes(ns);
        activate(target || d.lastPassageId || ps[0]?.id);
      })
      .catch((e) => {
        setDoc(null);
        notify(e);
      });
  }, [id]);
  useEffect(() => {
    if (!doc) return;
    if (destination === "quiz") open("quiz");
    const start = target || doc.lastPassageId;
    if (start) {
      jump(start);
      activate(start);
    }
  }, [doc, target, destination]);
  useEffect(() => {
    if (quote || note) return;
    function scroll() {
      const current = passages.findLast((p) => {
        const node = document.getElementById(p.id);
        return (
          node &&
          node.getBoundingClientRect().top <=
            parseFloat(getComputedStyle(node).scrollMarginTop) + 1
        );
      });
      if (current && !window.getSelection()?.toString()) activate(current.id);
    }
    window.addEventListener("scroll", scroll);
    return () => window.removeEventListener("scroll", scroll);
  }, [doc, passages, quote, note]);
  const index = passages.findIndex((x) => x.id === active);
  const p = passages[index];
  const ratio = p ? (index + 1) / passages.length : 0;
  useEffect(() => {
    if (!p) return;
    const timer = setTimeout(
      () =>
        rpc
          .progress({ id, lastPassageId: p.id, progressRatio: ratio })
          .catch(notify),
      180,
    );
    return () => clearTimeout(timer);
  }, [active]);
  function dismiss() {
    setAnchor(undefined);
    open(undefined);
    chooseText(undefined);
    window.getSelection()?.removeAllRanges();
  }
  useEffect(() => {
    function onSelection() {
      const sel = window.getSelection();
      if (!sel?.rangeCount || sel.isCollapsed) return;
      const range = sel.getRangeAt(0);
      const section =
        range.startContainer.parentElement?.closest("article section");
      const item = passages.find((p) => p.id === section?.id);
      if (!section || !item || !section.contains(range.endContainer) || note)
        return;
      const text = sel.toString().trim();
      if (!text || !item.text.includes(text)) return;
      const rect = range.getBoundingClientRect();
      const before = range.cloneRange();
      before.selectNodeContents(section);
      before.setEnd(range.startContainer, range.startOffset);
      setAnchor({
        x: rect.left + rect.width / 2,
        y: rect.bottom,
        offset: Math.max(0, item.text.indexOf(text, before.toString().length)),
      });
      chooseText({ id: item.id, text });
      activate(item.id);
    }
    function close(e: Event) {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (
        e.target instanceof Element &&
        e.target.closest(
          ".selection-tools,.mantine-Modal-content,.reader-dock,.yomi-chat,.yomi-chat-trigger",
        )
      )
        return;
      setAnchor(undefined);
      if (tool === "translate") open(undefined);
      if (!tool || tool === "translate") chooseText(undefined);
    }
    document.addEventListener("selectionchange", onSelection);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("scroll", close);
    return () => {
      document.removeEventListener("selectionchange", onSelection);
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("scroll", close);
    };
  }, [passages, note, tool]);
  if (doc === undefined)
    return (
      <p className="pending" role="status">
        読み込み中…
      </p>
    );
  if (!doc || !p)
    return (
      <p>
        この箇所を表示できません。<a href="#home">教材を探す</a>
      </p>
    );
  function choose(p: Passage) {
    if (note && p.id !== active) return;
    const selection = window.getSelection()?.toString().trim() || "";
    chooseText({ id: p.id, text: p.text.includes(selection) ? selection : "" });
    activate(p.id);
  }
  const save = async () => {
    const data = {
      passageId: draft?.id ?? p.id,
      quote: draft?.text || quote || p.text,
      note,
      color: "yellow",
    };
    const result = await rpc.annotate(data);
    setNotes([
      ...notes,
      { ...data, ...result, documentId: id, title: doc.title },
    ]);
    chooseText(undefined);
    dismiss();
    write("");
    setDraft(undefined);
  };
  return (
    <WordProvider docId={id}>
      <div className="source">
        {id.startsWith("intro-") ? (
          <>
            <h1>{doc.title}</h1>
            <span>{doc.excerpt}</span>
            <a href={doc.sourceUrl} rel="noreferrer" target="_blank">
              参考資料 <ExternalLink size={14} />
            </a>
          </>
        ) : (
          <>
            <h1>
              <a href={doc.sourceUrl} rel="noreferrer" target="_blank">
                {doc.title} <ExternalLink size={15} />
              </a>
            </h1>
            <span>{doc.excerpt}</span>
            <time dateTime={doc.fetchedAt}>
              {new Date(doc.fetchedAt).toLocaleDateString("ja-JP")} 取得
            </time>
          </>
        )}
        <b>{Math.round(ratio * 100)}%</b>
        <motion.div
          className="reading-meter"
          initial={false}
          animate={{ scaleX: ratio }}
          transition={{ type: "tween", duration: 0.18 }}
        />
      </div>
      <Revisions
        docId={id}
        onJump={(pid) => {
          chooseText(undefined);
          activate(pid);
          jump(pid);
        }}
      />
      <div className="reading">
        <div className="reader-controls">
          <label>
            <List size={17} />
            <select
              disabled={!!note}
              aria-label="読書位置"
              value={active}
              onChange={(e) => {
                activate(e.target.value);
                jump(e.target.value);
                dismiss();
              }}
            >
              {passages.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.ordinal + 1}. {s.text.slice(0, 24)}
                </option>
              ))}
            </select>
          </label>
          <Support id={id} p={p} user={user} />
        </div>
        <article lang="en">
          <div className="read-meta" lang="ja">
            <small>原文</small>
            <WordRate />
          </div>
          {passages.map((item) => {
            const own = notes.filter((n) => n.passageId === item.id);
            return (
              <section
                key={item.id}
                id={item.id}
                className={active === item.id ? "current" : ""}
                onMouseUp={() => choose(item)}
                onTouchEnd={() => choose(item)}
                onFocus={() => {
                  if (!quote && !note) activate(item.id);
                }}
                tabIndex={0}
              >
                <Original p={item} notes={own} />
                {own.map((n) => (
                  <div className="memo" key={n.id}>
                    {n.note || "ハイライト"}
                  </div>
                ))}
              </section>
            );
          })}
          <div lang="ja">
            <Completion docId={id} />
          </div>
        </article>
        <div className="reader-dock" role="toolbar" aria-label="読書ツール">
          <button
            aria-label="語彙を保存"
            title="語彙を保存"
            onClick={() => open("word")}
          >
            <BookmarkPlus />
            語彙
          </button>
          <button
            aria-label="ハイライト・メモ"
            title="ハイライト・メモ"
            onClick={() => open("note")}
          >
            <Highlighter />
            メモ
          </button>
          <Reference
            docId={id}
            passageId={p.id}
            onJump={(pid) => {
              dismiss();
              activate(pid);
              jump(pid);
            }}
          />
          <button
            aria-label="理解度チェック"
            title="理解度チェック"
            onClick={() => open("quiz")}
          >
            <CheckCheck />
            確認
          </button>
        </div>
        <Modal
          opened={tool === "word" || tool === "note" || tool === "quiz"}
          onClose={dismiss}
          centered
          title={
            tool === "word"
              ? "語彙を保存"
              : tool === "quiz"
                ? "理解度チェック"
                : "ハイライト・メモ"
          }
          closeButtonProps={{
            "aria-label": "閉じる",
            size: "var(--control-height)",
          }}
          size="lg"
          keepMounted
        >
          {tool === "word" && (
            <WordTools
              docId={id}
              passageId={p.id}
              selection={quote}
              sentences={p.sentences}
            />
          )}
          {tool === "note" && (
            <>
              <blockquote lang="en">
                {draft?.text || quote || p.text}
              </blockquote>
              <Textarea
                label="メモ（任意）"
                aria-label="メモ"
                value={note}
                onChange={(e) => {
                  write(e.target.value);
                  setDraft(
                    e.target.value
                      ? (draft ?? { id: p.id, text: quote || p.text })
                      : undefined,
                  );
                }}
              />
              <Button mt="sm" onClick={() => save().catch(notify)}>
                保存する
              </Button>
            </>
          )}
          <div
            hidden={tool !== "quiz"}
            onClick={(e) => {
              if ((e.target as Element).closest("a[href^='#read']")) dismiss();
            }}
          >
            <Comprehension passages={passages} docId={id} passageId={p.id} />
          </div>
        </Modal>
        {quote && anchor && (!tool || tool === "translate") && (
          <Portal>
            <div
              className="selection-tools"
              role="toolbar"
              aria-label="選択範囲"
              style={{
                left:
                  Math.min(innerWidth / 2, 204) > anchor.x
                    ? Math.min(innerWidth / 2, 204)
                    : Math.min(
                        anchor.x,
                        Math.max(innerWidth / 2, innerWidth - 204),
                      ),
                top: Math.max(
                  10,
                  Math.min(
                    anchor.y + 10,
                    innerHeight -
                      (tool === "translate"
                        ? Math.min(440, innerHeight - 25)
                        : 90),
                  ),
                ),
              }}
            >
              <motion.div
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                className="selection-row"
              >
                <button onClick={() => open("translate")}>
                  <Languages />
                  翻訳
                </button>
                <button onClick={() => open("word")}>
                  <BookmarkPlus />
                  語彙
                </button>
                <button onClick={() => open("note")}>
                  <Highlighter />
                  メモ
                </button>
                <button
                  aria-label="選択箇所を質問"
                  onClick={() => {
                    window.dispatchEvent(new Event("open-yomi-chat"));
                    dismiss();
                  }}
                >
                  <MessageCircle />
                  質問
                </button>
                <button aria-label="選択を解除" onClick={dismiss}>
                  <X />
                </button>
              </motion.div>
              {tool === "translate" && (
                <SelectionTranslation
                  key={quote + p.id}
                  selection={quote}
                  docId={id}
                  passage={p}
                  startOffset={anchor.offset}
                />
              )}
            </div>
          </Portal>
        )}
        <Ask id={id} p={p} quote={quote} user={user} />
      </div>
    </WordProvider>
  );
}
