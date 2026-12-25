import { motion, MotionConfig } from "motion/react";
import {
  BookOpen,
  ChartNoAxesCombined,
  GraduationCap,
  Highlighter,
  History as HistoryIcon,
  Settings2,
  BookMarked,
  LogOut,
  CircleUserRound,
} from "lucide-react";
import { Learning, Coach } from "../pages/learning";
import { Account } from "../pages/account";
import { Diagnosis } from "../pages/diagnosis";
import { Vocabulary } from "../pages/vocabulary";
import "@mantine/core/styles.layer.css";
import { MantineProvider, createTheme, Button, Loader } from "@mantine/core";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { rpc, type User } from "../shared/api";
import { notify } from "../shared/ui";
import { Catalog } from "../pages/catalog";
import { Reader } from "../pages/reader";
import { Notes } from "../pages/notes";
import { History } from "../pages/history";
import { Admin } from "../pages/admin";
import squirrel from "../../../docs/logo/squirrel.png";
import "./style.css";
const theme = createTheme({
  colors: {
    apricot: [
      "#fff5ea",
      "#ffe6ca",
      "#ffd0a1",
      "#ffb169",
      "#ff963d",
      "#ff8016",
      "#f57108",
      "#db5800",
      "#be4700",
      "#a03c00",
    ],
  },
  primaryColor: "apricot",
  primaryShade: 8,
  defaultRadius: "lg",
  fontFamily: "system-ui, sans-serif",
  components: { Button: Button.extend({ defaultProps: { size: "sm" } }) },
});
const brand = (
  <a className="brand" href="#home">
    <img src={squirrel} alt="" width="44" height="44" />
    Yomidoc
  </a>
);
function App() {
  const [user, setUser] = useState<User | null>(),
    [hash, route] = useState(location.hash),
    [notice, show] = useState("");
  useEffect(() => {
    const change = () => {
      route(location.hash);
      window.scrollTo(0, 0);
    };
    const alert = (e: Event) => show((e as CustomEvent).detail);
    window.addEventListener("hashchange", change);
    window.addEventListener("notice", alert);
    rpc
      .me()
      .then(setUser)
      .catch(() => setUser(null));
    return () => {
      window.removeEventListener("hashchange", change);
      window.removeEventListener("notice", alert);
    };
  }, []);
  const [view, id, target] = hash.slice(1).split("/");
  if (user === undefined)
    return (
      <main>
        <p className="pending" role="status">
          <Loader size="sm" /> 読み込み中…
        </p>
      </main>
    );
  if (!user && document.documentElement.dataset.authMode === "access")
    return (
      <main className="login">
        <h1>{brand}</h1>
        <p>招待されたアカウントでログインしてください。</p>
        <a href="/cdn-cgi/access/logout">ログアウト</a>
      </main>
    );
  if (!user)
    return (
      <main className="login">
        <h1>{brand}</h1>
        <h2>
          クラウドの公式文書を
          <br />
          英語で読む
        </h2>
        <Button component="a" size="md" href="/auth/google">
          Google でログイン
        </Button>
        <p className="muted">招待された方のみご利用いただけます。</p>
      </main>
    );
  return (
    <>
      <header>
        {brand}
        {user.levelBand && (
          <nav aria-label="メイン">
            {(
              [
                ["home", "教材", BookOpen],
                ["learning", "学習", ChartNoAxesCombined],
                ["vocabulary", "語彙", BookMarked],
                ["notes", "メモ", Highlighter],
                ["history", "質問履歴", HistoryIcon],
                ["level", "レベル", GraduationCap],
                ["admin", "管理", Settings2],
              ] as const
            ).map(([key, label, Icon]) => {
              if (key === "admin" && user.role !== "operator") return null;
              const current =
                (view === "read" || !view ? "home" : view) === key;
              return (
                <a
                  key={key}
                  aria-label={label}
                  href={"#" + key}
                  aria-current={current ? "page" : undefined}
                >
                  {current && (
                    <motion.span
                      className="nav-pill"
                      layoutId="active-page"
                      transition={{
                        type: "spring",
                        stiffness: 400,
                        damping: 32,
                      }}
                    />
                  )}
                  <Icon size={17} aria-hidden />
                  {label}
                </a>
              );
            })}
          </nav>
        )}
        <div className="session-links">
          <a
            href="#account"
            title="アカウント"
            aria-label="アカウント"
            aria-current={view === "account" ? "page" : undefined}
          >
            <CircleUserRound size={22} />
          </a>
          <button
            className="logout"
            aria-label="ログアウト"
            title="ログアウト"
            onClick={() =>
              user.authMode === "access"
                ? location.assign("/cdn-cgi/access/logout")
                : fetch("/auth/logout", { method: "POST" })
                    .then(() => location.replace("/"))
                    .catch(notify)
            }
          >
            <LogOut size={19} />
          </button>
        </div>
      </header>
      {notice && (
        <button className="notice" role="alert" onClick={() => show("")}>
          {notice}　×
        </button>
      )}
      <main>
        {view === "account" ? (
          <Account user={user} />
        ) : !user.levelBand || view === "level" ? (
          <Diagnosis
            user={user}
            done={(next) => {
              setUser(next);
              if (view === "level") location.hash = "home";
            }}
          />
        ) : view === "learning" ? (
          <Learning>
            <Coach user={user} />
          </Learning>
        ) : view === "vocabulary" ? (
          <Vocabulary />
        ) : view === "admin" && user.role === "operator" ? (
          <Admin user={user} />
        ) : view === "history" ? (
          <History />
        ) : view === "read" && id ? (
          <Reader key={id} id={id} target={target} user={user} />
        ) : view === "notes" ? (
          <Notes />
        ) : (
          <Catalog />
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <MantineProvider theme={theme} forceColorScheme="light">
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </MantineProvider>,
);
