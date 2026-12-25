import {
  Cloud,
  ArrowRight,
  Images,
  LockKeyhole,
  Globe,
  Vault,
  Boxes,
  MessagesSquare,
  Database,
  Server,
  Route,
  KeyRound,
  Box,
  ChartNoAxesCombined,
  Zap,
} from "lucide-react";
const symbols: Record<string, typeof Cloud> = {
  overview: Cloud,
  web: Globe,
  data: Images,
  access: LockKeyhole,
  dns: Globe,
  secrets: Vault,
  containers: Boxes,
  messaging: MessagesSquare,
  iam: KeyRound,
  compute: Server,
  storage: Box,
  database: Database,
  network: Route,
  serverless: Zap,
  monitoring: ChartNoAxesCombined,
};
function ServiceIcon({ id }: { id: string }) {
  const Icon = symbols[id.split("@")[0].split("-")[1]] ?? Cloud;
  return (
    <span className="service-icon">
      <Icon size={20} />
    </span>
  );
}
import { useEffect, useState } from "react";
import { Results, SearchField, notify } from "../../../shared/ui";
import { rpc, type Doc } from "../../../shared/api";
import { Button } from "@mantine/core";
const providerName = (p: string) =>
  p === "other" ? "Yomidoc" : p === "gcp" ? "Google Cloud" : p.toUpperCase();
export function Catalog() {
  const [catalog, set] = useState<Doc[] | null>(),
    [q, query] = useState(""),
    [provider, choose] = useState(""),
    [service, pick] = useState(""),
    [category, filter] = useState("");
  useEffect(() => {
    rpc
      .catalog({})
      .then(set)
      .catch((e) => {
        set(null);
        notify(e);
      });
  }, []);
  type Hit = {
    passageId: string;
    documentId: string;
    title: string;
    text: string;
    translation: string | null;
  };
  const [full, toggle] = useState(false),
    [hits, found] = useState<Hit[] | null>();
  useEffect(() => {
    found(undefined);
    if (!full || !q.trim()) return;
    let current = true;
    const timer = setTimeout(
      () =>
        rpc
          .search({ q, provider, service, category })
          .then((data) => {
            if (current) found(data);
          })
          .catch((e) => {
            if (current) {
              found(null);
              notify(e);
            }
          }),
      200,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [full, q, provider, service, category]);
  const docs = catalog ?? [];
  const intro = docs.filter((d) => d.id.startsWith("intro-"));
  const next = intro.find((d) => d.status !== "completed");
  const results =
    catalog &&
    catalog.filter(
      (d) =>
        (!provider || d.provider === provider) &&
        (!category || category === d.category) &&
        (!service || service === d.service) &&
        [d.title, d.service, d.category]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase()),
    );
  return (
    <>
      <h1>教材を探す</h1>
      {next && !q && !category && !provider && !service && (
        <section className="intro-start">
          <div>
            <h2>はじめての技術英語</h2>
            <p>
              {intro[0].title} 短い英文と対訳で学ぶ全
              {intro.length}回です。
            </p>
          </div>
          <Button
            component="a"
            href={"#read/" + next.id}
            rightSection={<ArrowRight size={17} />}
          >
            {next === intro[0] && !next.progressRatio
              ? "入門から始める"
              : "第" + (intro.indexOf(next) + 1) + "回を読む"}
          </Button>
        </section>
      )}
      <div className="search-surface">
        <div className="tools">
          <SearchField
            label={full ? "全文検索" : "教材名で検索"}
            value={q}
            onChange={query}
          />
          <label>
            クラウド
            <select
              aria-label="クラウド"
              value={provider}
              onChange={(e) => {
                choose(e.target.value);
                pick("");
              }}
            >
              <option value="">すべて</option>
              {[...new Set(docs.map((d) => d.provider))].map((p) => (
                <option value={p} key={p}>
                  {providerName(p)}
                </option>
              ))}
            </select>
          </label>
          <label>
            分野
            <select
              aria-label="分野"
              value={category}
              onChange={(e) => filter(e.target.value)}
            >
              <option value="">すべて</option>
              {[...new Set(docs.map((d) => d.category))].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            サービス
            <select
              aria-label="サービス"
              value={service}
              onChange={(e) => pick(e.target.value)}
            >
              <option value="">すべて</option>
              {[
                ...new Set(
                  docs
                    .filter((d) => !provider || d.provider === provider)
                    .map((d) => d.service),
                ),
              ].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="full">
          <input
            type="checkbox"
            checked={full}
            onChange={(e) => toggle(e.target.checked)}
          />
          原文と翻訳を全文検索
        </label>
      </div>
      {full && q.trim() ? (
        <Results
          key="full"
          items={hits}
          empty="一致する箇所がありません。検索語や絞り込みを変えてください。"
        >
          {(hit) => (
            <section className="card" key={hit.passageId}>
              <a href={"#read/" + hit.documentId + "/" + hit.passageId}>
                {hit.title}
              </a>
              <p lang="en">{hit.text}</p>
              <p>
                <strong>翻訳</strong> {hit.translation}
              </p>
            </section>
          )}
        </Results>
      ) : (
        <Results
          key="titles"
          items={results}
          grid
          empty="該当する教材がありません。検索語や絞り込みを変えてください。"
        >
          {(d) => (
            <a className="card" key={d.id} href={"#read/" + d.id}>
              <span className="meta">
                <ServiceIcon id={d.id} />
                <span>{providerName(d.provider)}</span>
                <span>
                  {d.category}
                  {d.id.startsWith("intro-") && " " + (intro.indexOf(d) + 1)}
                </span>
              </span>
              <h2>{d.title}</h2>
              <div className="resume">
                {d.status === "completed" ? (
                  "読了"
                ) : d.progressRatio ? (
                  <>
                    続きから読む{" "}
                    <progress
                      max={1}
                      value={d.progressRatio}
                      aria-label="読書進捗"
                    />
                    <span>{Math.round(d.progressRatio * 100)}%</span>
                  </>
                ) : (
                  "読み始める"
                )}
              </div>
            </a>
          )}
        </Results>
      )}
    </>
  );
}
