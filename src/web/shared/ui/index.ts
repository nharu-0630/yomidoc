export { SearchField } from "./SearchField";
export { Results } from "./Results";
export function notify(e: unknown) {
  window.dispatchEvent(
    new CustomEvent("notice", {
      detail: e instanceof Error ? e.message : String(e),
    }),
  );
}
export function jump(id: string) {
  document.getElementById(id)?.scrollIntoView({ block: "start" });
}
