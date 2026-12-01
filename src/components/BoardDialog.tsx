import { useRef, useState } from "react";
import { Modal } from "./Modal";
import { blankLabel, boardSchema, type Board } from "../domain/project";
import { labelFromTag } from "../domain/editor";
import { parseTagExportContent } from "../editorModel";
import { download } from "../services/exchange";

export function BoardDialog({
  board,
  owner,
  onSave,
  onClose,
}: {
  board: Board;
  owner: boolean;
  onSave: (board: Board) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(() => structuredClone(board));
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(board.labels[0]?.id ?? "");
  const label = draft.labels.find((label) => label.id === active);
  const updateLabel = (key: string, value: string) =>
    setDraft((previous) => ({
      ...previous,
      labels: previous.labels.map((label) =>
        label.id === active ? { ...label, [key]: value } : label,
      ),
    }));
  return (
    <Modal title={owner ? "项目标注台" : "查看标注规范"} onClose={onClose} wide>
      <label className="p-field">
        项目标注指引
        <textarea
          readOnly={!owner}
          rows={3}
          value={draft.instructions}
          onChange={(event) =>
            setDraft({ ...draft, instructions: event.target.value })
          }
        />
      </label>
      <div className="board-editor">
        <nav className="board-labels" aria-label="标签列表">
          {draft.labels.map((item) => (
            <button
              key={item.id}
              className={active === item.id ? "active" : ""}
              onClick={() => setActive(item.id)}
            >
              <i style={{ background: item.color }} />
              {item.name || "未命名"}
              <kbd>{item.shortcut}</kbd>
            </button>
          ))}
          {owner && (
            <button
              onClick={() => {
                const next = {
                  ...blankLabel("", draft.labels.length),
                  shortcut: "",
                };
                setDraft({ ...draft, labels: [...draft.labels, next] });
                setActive(next.id);
              }}
            >
              ＋ 添加标签
            </button>
          )}
        </nav>
        <div className="board-fields">
          {label ? (
            <>
              <div className="p-columns">
                <label className="p-field">
                  标签名称
                  <input
                    readOnly={!owner}
                    value={label.name}
                    onChange={(event) =>
                      updateLabel("name", event.target.value)
                    }
                  />
                </label>
                <label className="p-field compact">
                  颜色
                  <input
                    type="color"
                    disabled={!owner}
                    value={label.color}
                    onChange={(event) =>
                      updateLabel("color", event.target.value)
                    }
                  />
                </label>
                <label className="p-field compact">
                  快捷键
                  <input
                    readOnly={!owner}
                    value={label.shortcut}
                    placeholder="1"
                    onChange={(event) =>
                      updateLabel("shortcut", event.target.value)
                    }
                  />
                </label>
              </div>
              <label className="p-field">
                定义
                <textarea
                  readOnly={!owner}
                  value={label.definition}
                  onChange={(event) =>
                    updateLabel("definition", event.target.value)
                  }
                />
              </label>
              <div className="p-columns">
                <label className="p-field">
                  适用条件
                  <textarea
                    readOnly={!owner}
                    value={label.include}
                    onChange={(event) =>
                      updateLabel("include", event.target.value)
                    }
                  />
                </label>
                <label className="p-field">
                  排除条件
                  <textarea
                    readOnly={!owner}
                    value={label.exclude}
                    onChange={(event) =>
                      updateLabel("exclude", event.target.value)
                    }
                  />
                </label>
              </div>
              <label className="p-field">
                正例、反例与边界情况
                <textarea
                  readOnly={!owner}
                  rows={3}
                  value={label.examples}
                  onChange={(event) =>
                    updateLabel("examples", event.target.value)
                  }
                />
              </label>
              <label className="p-field">
                标签组
                <input
                  readOnly={!owner}
                  value={label.group}
                  onChange={(event) => updateLabel("group", event.target.value)}
                  placeholder="可选"
                />
              </label>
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
      <label className="p-field">
        互斥标签组（每行一个组名）
        <textarea
          readOnly={!owner}
          rows={2}
          value={draft.exclusiveGroups.join("\n")}
          onChange={(event) =>
            setDraft({
              ...draft,
              exclusiveGroups: event.target.value.split("\n").filter(Boolean),
            })
          }
        />
      </label>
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
                onSave(draft);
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
