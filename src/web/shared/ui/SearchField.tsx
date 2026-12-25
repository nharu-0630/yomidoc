import { CloseButton, TextInput } from "@mantine/core";
import { Search } from "lucide-react";
import { useRef } from "react";
import "./search-field.css";

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
};

export function SearchField({ label, value, onChange }: Props) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <TextInput
      ref={input}
      type="search"
      className="search-field"
      aria-label={label}
      placeholder={label}
      value={value}
      onChange={(e) => onChange(e.currentTarget.value)}
      leftSection={<Search size={18} aria-hidden />}
      leftSectionWidth="var(--control-height)"
      rightSectionWidth="var(--control-height)"
      rightSectionPointerEvents="all"
      rightSection={
        value && (
          <CloseButton
            aria-label="検索をクリア"
            size="var(--control-height)"
            onClick={() => {
              onChange("");
              input.current?.focus();
            }}
          />
        )
      }
    />
  );
}
