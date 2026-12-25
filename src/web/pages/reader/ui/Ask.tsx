import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActionIcon,
  Button,
  NativeSelect,
  Portal,
  Textarea,
} from "@mantine/core";
import {
  BookOpen,
  History,
  Languages,
  MessageCircle,
  ScanText,
  X,
} from "lucide-react";
import { rpc, type User, type Passage } from "../../../shared/api";
import { notify } from "../../../shared/ui";
import {
  scopes,
  AnswerView,
  type Answer,
} from "../../../entities/conversation";
import "./ask.css";

type Scope = keyof typeof scopes;
type Turn = { prompt: string; scope: string; result: Answer };
async function send(
  id: string,
  question: string,
  onText: (value: string) => void,
) {
  const events = await rpc.message({ id, question });
  let partial = "";
  for await (const part of events) {
    if (part.type === "answer") return part.result;
    partial += part.text;
    onText(partial);
  }
  throw Error("回答を読み取れませんでした。");
}

export function Ask({
  id,
  p,
  quote,
  user,
}: {
  id: string;
  p: Passage;
  quote: string;
  user: User;
}) {
  const [open, setOpen] = useState(false);
  const [language, setLanguage] = useState(user.settings.language || "ja");
  const [saving, setSaving] = useState(false);
  const [usage, setUsage] = useState(user.usage);
  const [scope, choose] = useState<Scope>("section");
  const [question, ask] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, wait] = useState<string>();
  const [partial, stream] = useState("");
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const busy = !!pending || saving;
  const [captured, setCaptured] = useState<{
    passageId: string;
    text: string;
  }>();
  const selected = captured?.text || quote;
  const passageId = captured?.passageId || p.id;
  const selection = selected || p.text;

  useEffect(() => {
    function refresh() {
      rpc
        .me()
        .then((r) => {
          setUsage(r.usage);
          Object.assign(user, r);
        })
        .catch(notify);
    }
    window.addEventListener("ai-usage-changed", refresh);
    return () => window.removeEventListener("ai-usage-changed", refresh);
  }, [user]);

  const show = useCallback(() => {
    setCaptured(quote ? { passageId: p.id, text: quote } : undefined);
    if (quote) choose("selection");
    setOpen(true);
  }, [quote, p.id]);
  useEffect(() => {
    window.addEventListener("open-yomi-chat", show);
    return () => window.removeEventListener("open-yomi-chat", show);
  }, [show]);

  function close() {
    setOpen(false);
    requestAnimationFrame(() =>
      trigger.current?.focus({ preventScroll: true }),
    );
  }
  useEffect(() => {
    if (!open) return;
    const view = window.visualViewport;
    function fit() {
      if (!view || !panel.current) return;
      panel.current.style.setProperty("--chat-height", view.height + "px");
      panel.current.style.setProperty(
        "--chat-lift",
        Math.max(0, window.innerHeight - view.height - view.offsetTop) + "px",
      );
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.isComposing) close();
    }
    fit();
    const focus = requestAnimationFrame(() => {
      const node = window.matchMedia("(pointer: fine)").matches
        ? composer.current
        : panel.current;
      node?.focus({ preventScroll: true });
    });
    view?.addEventListener("resize", fit);
    view?.addEventListener("scroll", fit);
    window.addEventListener("keydown", escape);
    return () => {
      cancelAnimationFrame(focus);
      view?.removeEventListener("resize", fit);
      view?.removeEventListener("scroll", fit);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);

  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, pending, partial, turns, error]);

  async function changeLanguage(value: string) {
    const language = value === "en" ? "en" : "ja";
    setSaving(true);
    try {
      await rpc.settings({ language });
      user.settings.language = language;
      setLanguage(language);
    } catch (e) {
      notify(e);
    } finally {
      setSaving(false);
    }
  }

  async function submit(explain: boolean) {
    if (busy || (!explain && !question.trim())) return;
    const prompt = explain ? selection : question.trim();
    wait(prompt);
    setError("");
    stream("");
    try {
      let result: Answer;
      if (explain)
        result = await rpc.explain({
          selection,
          documentId: id,
          passageId,
        });
      else {
        const chat = await rpc.createConversation(
          scope === "library"
            ? { scope }
            : scope === "document"
              ? { scope, documentId: id }
              : scope === "selection"
                ? {
                    scope,
                    selection: selected || undefined,
                    documentId: id,
                    passageId,
                  }
                : { scope, documentId: id, passageId: p.id },
        );
        result = await send(chat.id, prompt, stream);
        ask("");
      }
      setTurns((previous) => [
        ...previous,
        { prompt, scope: explain ? "原文の解説" : scopes[scope], result },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "回答を取得できませんでした。");
    } finally {
      wait(undefined);
      window.dispatchEvent(new Event("ai-usage-changed"));
    }
  }

  return (
    <Portal>
      {!open ? (
        <Button
          ref={trigger}
          className="yomi-chat-trigger"
          radius="xl"
          aria-label="AI に質問"
          aria-haspopup="dialog"
          onClick={show}
        >
          <MessageCircle size={23} strokeWidth={2} />
          <span>AI に質問</span>
        </Button>
      ) : (
        <div
          ref={panel}
          className="yomi-chat"
          tabIndex={-1}
          role="dialog"
          aria-labelledby="yomi-chat-title"
        >
          <div className="yomi-chat-top">
            <strong id="yomi-chat-title">AI チャット</strong>
            <a href="#history" aria-label="過去の質問を見る" title="質問履歴">
              <History size={19} />
            </a>
            <ActionIcon
              variant="transparent"
              radius="xl"
              size={38}
              aria-label="チャットを閉じる"
              onClick={close}
            >
              <X size={21} />
            </ActionIcon>
          </div>
          <div className="yomi-chat-context">
            <NativeSelect
              aria-label="参照範囲"
              leftSection={<BookOpen size={16} />}
              value={scope}
              disabled={busy}
              onChange={(e) => choose(e.target.value as Scope)}
              data={Object.entries(scopes).map(([value, label]) => ({
                value,
                label,
              }))}
            />
            <NativeSelect
              aria-label="回答言語"
              leftSection={<Languages size={16} />}
              value={language}
              disabled={busy}
              onChange={(e) => changeLanguage(e.target.value)}
              data={[
                { value: "ja", label: "日本語" },
                { value: "en", label: "やさしい英語" },
              ]}
            />
          </div>
          <div
            ref={log}
            className="yomi-chat-log"
            role="log"
            aria-label="この教材でのやりとり"
            onClick={(event) => {
              if (
                event.target instanceof Element &&
                event.target.closest('a[href^="#read/"]')
              )
                setOpen(false);
            }}
          >
            {turns.length === 0 && !pending && (
              <>
                <strong>どこを詳しく読みますか？</strong>
                <p>質問すると、根拠となる原文の箇所と一緒に回答します。</p>
                <div className="yomi-chat-examples">
                  {["要点を教えて", "専門用語を説明して"].map((text) => (
                    <Button
                      key={text}
                      size="compact-sm"
                      radius="xl"
                      variant="default"
                      onClick={() => {
                        ask(text);
                        composer.current?.focus();
                      }}
                    >
                      {text}
                    </Button>
                  ))}
                </div>
              </>
            )}
            {turns.map((turn, index) => (
              <div className="yomi-chat-turn" key={index}>
                <small>{turn.scope}</small>
                <p className="yomi-chat-question">{turn.prompt}</p>
                <AnswerView result={turn.result} />
              </div>
            ))}
            {pending && (
              <>
                <p className="yomi-chat-question">{pending}</p>
                <p role="status">{partial || "回答を作成中…"}</p>
              </>
            )}
          </div>
          {scope === "selection" && (
            <blockquote lang="en" className="yomi-chat-quote">
              {selection}
            </blockquote>
          )}
          {error && (
            <button
              className="yomi-chat-error"
              role="alert"
              onClick={() => setError("")}
            >
              {error}　×
            </button>
          )}
          <form
            className="yomi-chat-form"
            onSubmit={(e) => {
              e.preventDefault();
              submit(false);
            }}
          >
            <Textarea
              aria-label="質問"
              ref={composer}
              placeholder="原文について質問する"
              maxLength={1500}
              autosize
              minRows={1}
              maxRows={4}
              variant="unstyled"
              value={question}
              readOnly={!!pending}
              onChange={(e) => ask(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  (e.ctrlKey || e.metaKey) &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  submit(false);
                }
              }}
            />
            <div className="yomi-chat-actions">
              <Button
                type="button"
                variant="subtle"
                size="compact-sm"
                leftSection={<ScanText size={15} />}
                disabled={busy}
                onClick={() => submit(true)}
              >
                {selected ? "選択範囲" : "この箇所"}を解説（2）
              </Button>
              <Button
                type="submit"
                radius="xl"
                size="xs"
                disabled={busy || !question.trim()}
              >
                質問する（3）
              </Button>
            </div>
          </form>
          {usage && (
            <div
              className="yomi-chat-usage"
              aria-label="Workers AI クレジット（UTC）"
              title="Workers AI クレジット（UTC）"
            >
              <span>
                今日 {usage.dailyUsed} 使用、残り {usage.dailyRemaining}
              </span>
              <span>
                今月 {usage.monthlyUsed} 使用、残り {usage.monthlyRemaining}
              </span>
            </div>
          )}
        </div>
      )}
    </Portal>
  );
}
