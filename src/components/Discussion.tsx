import { useEffect, useState } from "react";
import { resolveReference, type Project, type Message, type ContentReference } from "../domain/project";

export function Discussion({
  project,
  canEdit,
  onDelete,
  references,
  onReferences,
  canQuoteSelection,
  canQuoteTable,
  onQuote,
  onSend,
  onFocus,
  onClose,
}: {
  project: Project;
  canEdit: boolean;
  onDelete?: (message: Message) => void;
  references: ContentReference[];
  onReferences: (references: ContentReference[]) => void;
  canQuoteSelection: boolean;
  canQuoteTable: boolean;
  onQuote: (scope: "selection" | "dataset") => void;
  onSend: (body: string, replyTo?: string) => void;
  onFocus: (reference: ContentReference) => void;
  onClose: () => void;
}) {
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<string>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (replyTo && !project.messages.some(message => message.id === replyTo)) setReplyTo(undefined);
  }, [project.messages, replyTo]);
  const referenceButton = (reference: ContentReference, index: number) => {
    const table = project.tables.find(
      (table) => table.id === reference.tableId,
    );
    const target = resolveReference(table, reference);
    const label = target.missing ? "原内容已移除"
      : target.scope === "dataset" ? "整表"
        : target.scope === "cell" ? `第 ${target.rows[0] + 1} 行 · ${table!.columns[target.columns[0]].name}`
          : target.scope === "row" ? target.rows.length === 1 ? `第 ${target.rows[0] + 1} 行` : `${target.rows.length} 行`
            : target.scope === "column" ? target.columns.length === 1 ? `列 · ${table!.columns[target.columns[0]].name}` : `${target.columns.length} 列`
              : `选区 · ${target.rows.length} 行 × ${target.columns.length} 列`;
    return (
      <div className="discussion-reference" key={index}>
        <button
          type="button"
          className="reference-chip"
          onClick={() => onFocus(reference)}
        >
          ↗ {table?.name ?? ("tableName" in reference ? reference.tableName : "已移除的表")} · {label}
          {table && !target.missing && table.version !== reference.dataVersion ? " · 数据已更新" : ""}
        </button>
        <blockquote className="reference-excerpt">{reference.excerpt || "（空）"}</blockquote>
      </div>
    );
  };
  return (
    <aside className="discussion-pane" aria-label="项目讨论">
      <div className="dialog-heading">
        <h2>引用与讨论</h2>
        <button className="p-icon" onClick={onClose} aria-label="关闭讨论">
          ×
        </button>
      </div>
      <div className="discussion-messages">
        {!project.messages.length && (
          <div className="p-empty">暂无消息</div>
        )}
        {project.messages.map((message) => (
          <article
            key={message.id}
            className="discussion-message"
            id={`message-${message.id}`}
          >
            <header>
              <strong>{message.authorName}</strong>
              <time dateTime={message.createdAt}>
                {new Date(message.createdAt).toLocaleString("zh-CN", {
                  month: "numeric",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
            </header>
            {message.replyTo && (
              <blockquote>
                {project.messages
                  .find((item) => item.id === message.replyTo)
                  ?.body.slice(0, 100) ?? "原消息已删除"}
              </blockquote>
            )}
            {message.references.map(referenceButton)}
            <p>{message.body}</p>
            <div className="discussion-message-actions">
              {canEdit && <button className="p-text" onClick={() => setReplyTo(message.id)}>回复</button>}
              {onDelete && <button className="p-text danger" aria-label={`删除讨论：${message.body.slice(0, 30)}`} onClick={() => onDelete(message)}>删除</button>}
            </div>
          </article>
        ))}
      </div>
      {canEdit ? <form
        className="discussion-composer"
        onSubmit={(event) => {
          event.preventDefault();
          try {
            onSend(body, replyTo);
            setBody("");
            setReplyTo(undefined);
            setError("");
          } catch (error) {
            setError(String(error));
          }
        }}
      >
        <div className="discussion-reference-actions">
          {(["selection", "dataset"] as const).map((scope) => (
            <button
              key={scope}
              type="button"
              className="p-button"
              disabled={scope === "selection" ? !canQuoteSelection : !canQuoteTable}
              onClick={() => {
                try {
                  onQuote(scope);
                  setError("");
                } catch (error) {
                  setError(String(error));
                }
              }}
            >
              {scope === "selection" ? "引用选区" : "引用整表"}
            </button>
          ))}
        </div>
        {replyTo && (
          <div className="reply-target">
            回复：
            {project.messages
              .find((item) => item.id === replyTo)
              ?.body.slice(0, 50)}
            <button
              type="button"
              className="p-text"
              onClick={() => setReplyTo(undefined)}
            >
              取消
            </button>
          </div>
        )}
        {references.length > 0 && (
          <div className="draft-references">{references.map(referenceButton)}</div>
        )}
        {references.length > 0 && (
          <button
            type="button"
            className="p-text"
            onClick={() => onReferences([])}
          >
            清除引用
          </button>
        )}
        <textarea
          aria-label="项目消息"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder="输入消息…"
          maxLength={4000}
          rows={4}
        />
        <div>
          <button className="p-button primary" disabled={!body.trim()}>
            发送
          </button>
        </div>
        {error && (
          <p className="p-error" role="alert">
            {error}
          </p>
        )}
      </form> : <p className="discussion-readonly">只读 · 可查看讨论和定位引用</p>}
    </aside>
  );
}
