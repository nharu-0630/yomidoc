import { Library, Workflow } from "lucide-react";
import { Modal } from "@mantine/core";
import { useState } from "react";
import { jump } from "../../../shared/ui";
import { Diagram } from "./Diagram";
import { Glossary } from "./Glossary";
import "./reference.css";

type Props = {
  docId: string;
  passageId: string;
  onJump?: (id: string) => void;
};
export function Reference({ docId, passageId, onJump = jump }: Props) {
  const [panel, open] = useState<"共有用語集" | "図解">();
  const close = () => open(undefined);
  return (
    <div className="reference-actions">
      <button
        title="共有用語集"
        aria-label="共有用語集"
        onClick={() => open("共有用語集")}
      >
        <Library />
        用語集
      </button>
      <button
        title="図解を見る"
        aria-label="図解を見る"
        onClick={() => open("図解")}
      >
        <Workflow />
        図解
      </button>
      <Modal
        opened={!!panel}
        onClose={close}
        title={panel}
        centered
        size={panel === "図解" ? "min(92vw, 1120px)" : "lg"}
        closeButtonProps={{
          "aria-label": "閉じる",
          size: "var(--control-height)",
        }}
        returnFocus={panel !== "図解"}
      >
        {panel === "共有用語集" && <Glossary />}
        {panel === "図解" && (
          <Diagram
            docId={docId}
            passageId={passageId}
            go={(id) => {
              close();
              requestAnimationFrame(() => onJump(id));
            }}
          />
        )}
      </Modal>
    </div>
  );
}
