import { useEffect, useRef, useState } from "react";
import { normalizeShortcut, shortcutFromEvent, displayShortcut } from "../shortcuts";
import { Modal } from "./Modal";
import { blankLabel, boardSchema, type Board } from "../domain/project";
import { labelFromTag } from "../domain/editor";
import { parseTagExportContent } from "../editorModel";
import { download } from "../services/exchange";

export function BoardDialog({
  board,
  owner,
  initialLabelId,
  onSave,
  onClose,
}: {
  board: Board;
  owner: boolean;
  initialLabelId?: string;
  onSave: (board: Board) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(() => structuredClone(board));
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(initialLabelId ?? board.labels[0]?.id ?? "");
  const [selected, setSelected] = useState<string[]>([]);
  const [groupDraft, setGroupDraft] = useState("");
  const [capturing, setCapturing] = useState(false);
  const groups = [...new Set(draft.labels.map(item => item.group).filter(Boolean))];
  const label = draft.labels.find((label) => label.id === active);
  const updateLabel = (key: string, value: string) =>
    setDraft((previous) => ({
      ...previous,
      labels: previous.labels.map((label) =>
        label.id === active ? { ...label, [key]: value } : label,
      ),
    }));
  useEffect(() => {
    if (!capturing || !owner) return;
    const capture = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") { setCapturing(false); return; }
      const shortcut = shortcutFromEvent(event);
      if (!shortcut) return;
      const key = normalizeShortcut(shortcut);
      const pressed = key.split("+").at(-1)!;
      const command = event.metaKey || event.ctrlKey;
      const reserved = ["T", "Enter", "Tab", "Up", "Down", "Left", "Right", "Backspace", "Delete"].includes(pressed)
        || (event.shiftKey && pressed === "L")
        || (command && ["A", "C", "F", "K", "O", "S", "V", "Y", "Z"].includes(pressed))
        || (command && !event.altKey && ["N", "P", "Q", "R", "W"].includes(pressed));
      const duplicate = draft.labels.find(item => item.id !== active &&
        normalizeShortcut(item.shortcut).replace(/(^|\+)Shift\+?/, "$1") === key.replace(/(^|\+)Shift\+?/, "$1"));
      if (reserved || duplicate) {
        setError(reserved ? "该快捷键用于表格操作，请换一个按键。" : `快捷键已被「${duplicate!.name}」使用（含 Shift 移除操作）。`);
        return;
      }
      updateLabel("shortcut", shortcut);
      setError("");
      setCapturing(false);
    };
    window.addEventListener("keydown", capture, true);
    return () => window.removeEventListener("keydown", capture, true);
  }, [capturing, owner, active, draft.labels]);
  return (
    <Modal title={owner ? "项目标注台" : "查看标注规范"} onClose={onClose} wide>
      <label className="p-field">
        项目标注指引
        <textarea
          aria-label="项目标注指引"
          readOnly={!owner}
          rows={3}
          value={draft.instructions}
          onChange={(event) =>
            setDraft({ ...draft, instructions: event.target.value })
          }
        />
      </label>
      {owner && selected.length > 0 && <div className="board-group-actions">
        <span>已选 {selected.length} 个</span>
        <input aria-label="批量分组" list="board-groups" maxLength={100} placeholder="组名，留空取消分组" value={groupDraft} onChange={event => setGroupDraft(event.target.value)} />
        <button className="p-button" onClick={() => { setDraft({ ...draft, labels: draft.labels.map(item => selected.includes(item.id) ? { ...item, group: groupDraft.trim() } : item) }); setSelected([]); }}>应用分组</button>
        <button className="p-text" onClick={() => setSelected([])}>取消</button>
      </div>}
      <div className="board-editor">
        <nav className="board-labels" aria-label="标签列表">
          {draft.labels.map((item) => (
            <div className="board-label-item" key={item.id}>
              {owner && <input type="checkbox" aria-label={`选择标签：${item.name || "未命名"}`} checked={selected.includes(item.id)} onChange={event => setSelected(event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} />}
            <button
              className={active === item.id ? "active" : ""}
              onClick={() => { setActive(item.id); setCapturing(false); }}
            >
              <i style={{ background: item.color }} />
              {item.name || "未命名"}
              <span>{item.name && item.group && <small>{item.group}</small>}</span>
            </button>
            </div>
          ))}
          {owner && (
            <button
              onClick={() => {
                const next = {
                  ...blankLabel("", draft.labels.length),
                  shortcut: Array.from({ length: 9 }, (_, index) => String(index + 1)).find(key => !draft.labels.some(item => item.shortcut === key)) ?? "",
                };
                setDraft({ ...draft, labels: [...draft.labels, next] });
                setActive(next.id);
                setCapturing(false);
              }}
            >
              ＋ 添加标签
            </button>
          )}
        </nav>
        <div className="board-fields">
          {label ? (
            <>
              <label className="p-field">
                标签名称
                <input required maxLength={100} readOnly={!owner} value={label.name} onChange={event => updateLabel("name", event.target.value)} />
              </label>
              <label className="p-field">
                定义
                <textarea
                  aria-label="定义"
                  readOnly={!owner}
                  value={label.definition}
                  onChange={(event) =>
                    updateLabel("definition", event.target.value)
                  }
                />
              </label>
              <label className="p-field">
                标签组
                <input
                  readOnly={!owner}
                  maxLength={100}
                  list="board-groups"
                  value={label.group}
                  onChange={(event) => updateLabel("group", event.target.value)}
                  placeholder="可选，留空不分组"
                />
              </label>
              <div className="label-options">
                <span>快捷键</span>
                <button className={`p-button ${capturing ? "selected" : ""}`} disabled={!owner} aria-label="设置标签快捷键" onClick={() => { setError(""); setCapturing(!capturing); }}>
                  {capturing ? "请按快捷键… Esc 取消" : label.shortcut ? displayShortcut(label.shortcut) : "点击录入"}
                </button>
                {owner && label.shortcut && <button className="p-text" onClick={() => { setCapturing(false); updateLabel("shortcut", ""); }}>清除快捷键</button>}
                <label className="label-color">颜色<input type="color" aria-label="标签颜色" disabled={!owner} value={label.color} onChange={event => updateLabel("color", event.target.value)} /></label>
              </div>
              {owner && (
                <button
                  className="p-button danger"
                  onClick={() => {
                    if (
                      !confirm(
                        `删除「${label.name || "未命名"}」会同时移除所有表中的该标签标注，继续删除？`,
                      )
                    )
                      return;
                    setDraft({
                      ...draft,
                      labels: draft.labels.filter(
                        (item) => item.id !== label.id,
                      ),
                    });
                    setActive(
                      draft.labels.find((item) => item.id !== label.id)?.id ??
                        "",
                    );
                    setSelected(selected.filter(id => id !== label.id));
                    setCapturing(false);
                  }}
                >
                  删除标签
                </button>
              )}
            </>
          ) : (
            <div className="p-empty">暂无标签</div>
          )}
        </div>
      </div>
      <datalist id="board-groups">{groups.map(group => <option key={group} value={group} />)}</datalist>
      {error && (
        <p className="p-error" role="alert">
          {error}
        </p>
      )}
      <input
        className="visually-hidden"
        ref={input}
        type="file"
        accept=".json"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          try {
            const content = await file.text();
            const parsed = parseTagExportContent(content);
            const rawBoard = JSON.parse(content).board;
            const importedBoard = rawBoard
              ? boardSchema.parse(rawBoard)
              : undefined;
            const incoming = Object.values(parsed.tags).map((tag, index) => {
              const existing = draft.labels.find(
                (label) => label.id === tag.id || label.name === tag.name,
              );
              return labelFromTag(
                { ...tag, id: existing?.id ?? tag.id },
                existing,
                index,
              );
            });
            const merged = draft.labels.map(
              (label) => incoming.find((item) => item.id === label.id) ?? label,
            );
            merged.push(
              ...incoming.filter(
                (item) => !merged.some((label) => label.id === item.id),
              ),
            );
            setDraft({
              ...draft,
              labels: merged,
              ...(importedBoard
                ? {
                    instructions: importedBoard.instructions,
                    exclusiveGroups: importedBoard.exclusiveGroups,
                  }
                : {}),
            });
            setActive(merged[0]?.id ?? "");
          } catch (error) {
            setError(String(error));
          }
        }}
      />
      <div className="dialog-actions">
        <button
          className="p-button"
          onClick={() => {
            void download(
              "标签规范.json",
              JSON.stringify(
                { schema: "tagger.tags/v1", tags: draft.labels, board: draft },
                null,
                2,
              ),
            ).catch((error) => setError(String(error)));
          }}
        >
          导出标签定义
        </button>
        {owner && (
          <button className="p-button" onClick={() => input.current?.click()}>
            导入标签定义
          </button>
        )}
        <span className="spacer" />
        {owner && (
          <button
            className="p-button primary"
            onClick={() => {
              try {
                const labels = draft.labels.map(item => ({ ...item, name: item.name.trim(), group: item.group.trim() }));
                const missing = labels.find(item => !item.name);
                if (missing) { setActive(missing.id); throw new Error("请填写标签名称"); }
                if (new Set(labels.map(item => item.name)).size !== labels.length) throw new Error("标签名称不能重复");
                onSave({ ...draft, labels });
              } catch (error) {
                setError(String(error));
              }
            }}
          >
            保存
          </button>
        )}
      </div>
    </Modal>
  );
}
