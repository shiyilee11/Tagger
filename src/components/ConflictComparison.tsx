import type { Operation, Project } from "../domain/project";
import { targetKey } from "../domain/project";
const statuses = { unreviewed: "未复核", done: "已复核", review: "待确认" };
export function ConflictComparison({
  operation,
  project,
}: {
  operation: Operation;
  project: Project;
}) {
  const names = (ids: string[]) =>
    ids
      .map(
        (id) =>
          project.board.labels.find((label) => label.id === id)?.name ??
          "已删除的标签",
      )
      .join("、") || "无标签";
  if (operation.kind === "annotation") {
    const table = project.tables.find(
      (table) => table.id === operation.target.tableId,
    );
    const rowIndex =
      table?.rows.findIndex((row) => row.id === operation.target.recordId) ??
      -1;
    const column = table?.columns.find(
      (column) => column.id === operation.target.columnId,
    );
    const shared = project.annotations[targetKey(operation.target)];
    return (
      <>
        <p>
          {table?.name ?? "原表已移除"} ·{" "}
          {rowIndex >= 0
            ? `第 ${rowIndex + 1} 行`
            : operation.target.scope === "dataset"
              ? "整张表"
              : "列标注"}
          {column ? ` · ${column.name}` : ""}
        </p>
        {rowIndex >= 0 && (
          <blockquote className="conflict-excerpt">
            {table?.rows[rowIndex].values.join(" · ")}
          </blockquote>
        )}
        <div className="p-columns">
          <div>
            <h3>本地待提交</h3>
            <p>{names(operation.labelIds)}</p>
            <small>{statuses[operation.status]}</small>
          </div>
          <div>
            <h3>当前共享版本</h3>
            <p>{names(shared?.labelIds ?? [])}</p>
            <small>
              {statuses[shared?.status ?? "unreviewed"]}
              {shared?.updatedAt
                ? ` · ${new Date(shared.updatedAt).toLocaleString()}`
                : ""}
            </small>
          </div>
        </div>
      </>
    );
  }
  if (operation.kind === "board")
    return (
      <div className="p-columns">
        <div>
          <h3>本地待提交</h3>
          <p>{operation.board.instructions}</p>
          {operation.board.labels.map((label) => (
            <p key={label.id}>
              <strong>{label.name}</strong>：{label.definition}
            </p>
          ))}
        </div>
        <div>
          <h3>当前共享版本</h3>
          <p>{project.board.instructions}</p>
          {project.board.labels.map((label) => (
            <p key={label.id}>
              <strong>{label.name}</strong>：{label.definition}
            </p>
          ))}
        </div>
      </div>
    );
  if (operation.kind === "message" || operation.kind === "message-edit" || operation.kind === "message-delete")
    return (
      <div className="p-columns">
        <div>
          <h3>本地待提交</h3>
          <p>
            {operation.kind === "message"
              ? operation.message.body
              : operation.kind === "message-delete" ? "删除这条讨论" : operation.body}
          </p>
        </div>
        <div>
          <h3>当前共享版本</h3>
          <p>
            {project.messages.find(
              (message) =>
                message.id ===
                (operation.kind === "message"
                  ? operation.message.id
                  : operation.messageId),
            )?.body ?? "尚未发布"}
          </p>
        </div>
      </div>
    );
  if (operation.kind === "project")
    return (
      <div className="p-columns">
        <div>
          <h3>本地待提交</h3>
          <p>{operation.name}</p>
          <p>{operation.description}</p>
        </div>
        <div>
          <h3>当前共享版本</h3>
          <p>{project.name}</p>
          <p>{project.description}</p>
        </div>
      </div>
    );
  const tableId =
    operation.kind === "table-remove" ? operation.tableId : operation.table.id;
  const shared = project.tables.find((table) => table.id === tableId);
  return (
    <div className="p-columns">
      <div>
        <h3>本地待提交</h3>
        <p>
          {operation.kind === "table-remove"
            ? "移除此表"
            : `${operation.table.name} · ${operation.table.rows.length} 行`}
        </p>
      </div>
      <div>
        <h3>当前共享版本</h3>
        <p>
          {shared
            ? `${shared.name} · ${shared.rows.length} 行 · 第 ${shared.version} 版`
            : "此表不存在"}
        </p>
      </div>
    </div>
  );
}
