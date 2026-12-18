import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import {
  api,
  invitationLink,
  publishProject,
  type InvitationResult,
} from "../services/sync";
import { download, safeName } from "../services/exchange";
import type { LocalProject } from "../services/projectStore";
import type { Actor } from "../domain/project";

export function ShareDialog({
  local,
  name,
  onPublished,
  onClose,
}: {
  local: LocalProject;
  name: string;
  onPublished: (local: LocalProject) => Promise<void>;
  onClose: () => void;
}) {
  const [address, setAddress] = useState(
    location.protocol.startsWith("http")
      ? location.origin
      : "http://localhost:4317",
  );
  const [invitation, setInvitation] = useState<InvitationResult>();
  const [members, setMembers] = useState<Array<Actor & { revoked: number }>>(
    [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const connection = local.connection;
  const owner = !connection || connection.member.role === "owner";
  const link = invitation
    ? invitationLink(connection?.url ?? address, invitation)
    : "";
  const request = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  };
  const loadMembers = async () => {
    if (connection)
      setMembers(
        (
          await api<{ members: typeof members }>(
            connection.url,
            `/api/projects/${local.id}/members`,
            connection.token,
          )
        ).members,
      );
  };
  useEffect(() => {
    void loadMembers().catch((error) => setError(String(error)));
  }, [connection?.token]);
  return (
    <Modal
      title={connection ? "共享与成员" : "分享协作"}
      onClose={onClose}
    >
      {!connection ? (
        <>
          <label className="p-field">
            共享服务地址
            <input
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="https://tagger.example.com"
            />
          </label>
          <button
            disabled={busy}
            className="p-button primary"
            title="将项目的所有表、标注规范和讨论发布到共享服务"
            onClick={() =>
              void request(async () => {
                const result = await publishProject(local, address, name);
                await onPublished(result.local);
                setInvitation(result.invitation);
              })
            }
          >
            {busy ? "正在发布…" : "发布并生成链接"}
          </button>
        </>
      ) : (
        <>
          <div className="p-export-preview">
            <strong>{local.project.name}</strong>
            <p>
              {connection.member.name} · {owner ? "项目所有者" : connection.member.role === "viewer" ? "只读成员" : "可编辑成员"}
            </p>
            <small>{connection.url}</small>
          </div>
          {owner && (
            <div className="dialog-actions">
              <button
                className="p-button primary"
                disabled={busy}
                onClick={() =>
                  void request(async () => {
                    setInvitation(
                      await api<InvitationResult>(
                        connection.url,
                        `/api/projects/${local.id}/invitation`,
                        connection.token,
                        {},
                      ),
                    );
                    setNotice("新的邀请 7 天内有效，之前的邀请链接已失效。");
                  })
                }
              >
                生成新邀请链接
              </button>
              <button
                className="p-button"
                disabled={busy}
                onClick={() =>
                  void request(async () => {
                    await api(
                      connection.url,
                      `/api/projects/${local.id}/invitation`,
                      connection.token,
                      undefined,
                      "DELETE",
                    );
                    setInvitation(undefined);
                    setNotice("已关闭新成员加入，现有成员仍可协作。");
                  })
                }
              >
                关闭邀请
              </button>
            </div>
          )}
          {link && (
            <label className="p-field">
              邀请链接（7 天有效）
              <textarea readOnly value={link} rows={3} />
              <button
                className="p-button"
                onClick={() =>
                  void request(async () => {
                    await navigator.clipboard.writeText(link);
                    setNotice("邀请链接已复制");
                  })
                }
              >
                复制邀请链接
              </button>
            </label>
          )}
          <h3>项目成员</h3>
          {owner && <p className="member-permission-note">可编辑：标注和讨论；只读：查看和导出。标注台、表数据和讨论删除由所有者管理。</p>}
          <div className="member-list">
            {members.map((member) => (
              <div key={member.id}>
                <span>
                  {member.name}{" "}
                  <small>
                    {member.role === "owner"
                      ? "创建者"
                      : member.revoked
                        ? "已移除"
                        : member.role === "viewer" ? "只读" : "可编辑"}
                  </small>
                </span>
                {owner && member.role !== "owner" && !member.revoked && (
                  <div className="member-actions">
                  <select aria-label={`${member.name}的权限`} value={member.role} disabled={busy} onChange={event => {
                    const role = event.target.value;
                    void request(async () => {
                      await api(connection.url, `/api/projects/${local.id}/members/${member.id}/permission`, connection.token, { role });
                      await loadMembers();
                    });
                  }}>
                    <option value="member">可编辑</option>
                    <option value="viewer">只读</option>
                  </select>
                  <button
                    className="p-button danger"
                    disabled={busy}
                    onClick={() =>
                      void request(async () => {
                        if (!confirm(`确定移除成员「${member.name}」吗？`)) return;
                        await api(
                          connection.url,
                          `/api/projects/${local.id}/members/${member.id}`,
                          connection.token,
                          undefined,
                          "DELETE",
                        );
                        await loadMembers();
                      })
                    }
                  >
                    移除
                  </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <hr />
          <button
            className="p-button"
            title="包含身份凭证，请自行保管"
            onClick={() =>
              void request(async () => {
                await download(
                  `${safeName(local.project.name)}.connection.json`,
                  JSON.stringify(
                    {
                      schema: "tagger.connection/v1",
                      projectId: local.id,
                      url: connection.url,
                      token: connection.token,
                    },
                    null,
                    2,
                  ),
                );
              })
            }
          >
            备份{owner ? "管理" : "成员"}连接
          </button>
        </>
      )}
      {notice && (
        <p className="p-success" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="p-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
