import { useState, type ReactNode } from "react";
export function Results<T>({
  items,
  empty,
  grid,
  children,
}: {
  items?: T[] | null;
  empty: string;
  grid?: boolean;
  children: (item: T) => ReactNode;
}) {
  const [limit, show] = useState(9);
  if (items === null) return <p role="status">再読み込みしてください。</p>;
  if (items === undefined)
    return (
      <div className={grid ? "cards" : "results"} role="status">
        <div className="pending">読み込み中…</div>
      </div>
    );
  if (!items.length) return <p role="status">{empty}</p>;
  return (
    <>
      <div className={grid ? "cards" : "results"}>
        {items.slice(0, limit).map(children)}
      </div>
      {items.length > limit && (
        <button className="more" onClick={() => show(limit + 9)}>
          もっと見る
        </button>
      )}
    </>
  );
}
