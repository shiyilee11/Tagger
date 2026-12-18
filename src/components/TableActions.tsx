import { useEffect, useRef } from "react";

export function TableActions({ name, onExport, onDelete }: {
  name: string;
  onExport: () => void;
  onDelete?: () => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (ref.current?.open && !ref.current.contains(event.target as Node)) ref.current.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && ref.current?.open) {
        event.preventDefault();
        event.stopImmediatePropagation();
        ref.current.open = false;
        ref.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape, true);
    };
  }, []);
  return (
    <details ref={ref} className="table-actions" onClick={event => {
      if ((event.target as Element).closest("button")) event.currentTarget.open = false;
    }}>
      <summary aria-label={`表格操作：${name}`} title="表格操作">···</summary>
      <div className="table-action-items">
        <button onClick={onExport}>导出此表</button>
        {onDelete && <button className="danger" aria-label={`删除表格：${name}`} onClick={onDelete}>删除表格</button>}
      </div>
    </details>
  );
}
