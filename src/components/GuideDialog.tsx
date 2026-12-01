import { useState } from "react";
import { Modal } from "./Modal";
const guides = [
  {
    name: "快速开始",
    steps: [
      [
        "创建项目",
        "在项目首页创建一个项目。一个项目可以放多张 CSV / TSV 表，它们共用一套标签规范。",
      ],
      [
        "写清标签含义",
        "打开「标注台」，填写定义、适用条件、排除条件和例子。相互排斥的标签可以设为同一互斥组。",
      ],
      [
        "选择再标注",
        "点击行号选整行，点击表头选整列，拖动选择单元格范围；再点击标签或按它的快捷键。整表标注有单独入口。",
      ],
      [
        "检查并导出",
        "点击「完成此行」确认结果，「下一条待复核」连续处理。导出前查看行列范围和预览。完整项目包可用于备份和离线交接。",
      ],
    ],
  },
  {
    name: "共同协作",
    steps: [
      [
        "创建者分享",
        "创建者在「共享」中填写团队已部署的 HTTPS 共享服务地址并发布项目，复制邀请链接交给协作者。邀请 7 天有效，可更换或关闭；localhost 地址仅限本机试用。",
      ],
      [
        "成员加入",
        "打开链接并填写显示名称。成员可以给项目中的所有表做标注和留言，标签规范与原始表数据由创建者维护。",
      ],
      [
        "引用内容讨论",
        "选择单元格、选区、行或列，在讨论中点击「引用选区」；引用当前表用「引用整表」。行号旁的 ↗ 可快捷引用一行。点击消息中的引用可跨表定位，原内容修改或移除后仍保留摘要。",
      ],
      [
        "离线与冲突",
        "修改先保存到本机。前台每 5 秒同步；离线可继续工作，重连后再提交。相同目标发生竞争修改时，在冲突面板比较本地与共享结果，再决定保留哪一份。",
      ],
    ],
  },
  {
    name: "导入与导出",
    steps: [
      [
        "项目 ZIP",
        "包含全部表格、标签规范、标注、布局和讨论。导入会创建独立副本，可用于备份或离线交接。",
      ],
      [
        "表格 ZIP 与标注 JSON",
        "表格 ZIP 包含所选范围的数据、标注和行对应关系。标注 JSON 保存当前整表的标签、标注和布局，须配合原始行顺序相同的数据使用。",
      ],
      [
        "CSV / TSV 与 JSONL",
        "CSV / TSV 只导出数据；JSONL 包含数据、标注和来源。可在外部工具处理，再从「导入备份 / 标注结果」导入兼容的标签 JSON。",
      ],
      [
        "离线结果",
        "从项目包导入的副本可导出「离线结果」，交回原项目合并。原项目已有新修改的标注会提示冲突。",
      ],
    ],
  },
  {
    name: "快捷键与保存",
    steps: [
      [
        "选择与导航",
        "方向键移动，Shift + 方向键扩展范围，⌘/Ctrl+A 选择可见范围；筛选隐藏的行不会被范围标注影响。",
      ],
      [
        "标签与编辑",
        "标签快捷键添加标注，Shift + 标签快捷键移除。Shift + L 切换标注/编辑模式，只有创建者可以修改表数据。⌘/Ctrl+Z 撤销，⌘/Ctrl+Shift+Z 重做。",
      ],
      [
        "本地保存",
        "项目自动保存到当前浏览器或桌面应用的 IndexedDB，⌘/Ctrl+S 立即保存。清理应用数据、切换浏览器不会带走项目，请定期导出完整项目包。",
      ],
      [
        "共享身份",
        "共享身份通过本机保存的连接凭证恢复。在「共享」中单独备份管理连接并妥善保管。项目包不包含连接凭证，邀请成员请分享邀请链接。",
      ],
    ],
  },
];
export function GuideDialog({
  onClose,
  onDemo,
}: {
  onClose: () => void;
  onDemo: () => void;
}) {
  const [page, setPage] = useState(0);
  return (
    <Modal title="指南" onClose={onClose} wide>
      <div className="guide-tabs">
        {guides.map((guide, index) => (
          <button
            key={guide.name}
            className={page === index ? "active" : ""}
            onClick={() => setPage(index)}
          >
            {guide.name}
          </button>
        ))}
      </div>
      <div className="guide-steps">
        {guides[page].steps.map(([title, body], index) => (
          <section key={title}>
            <span>{String(index + 1).padStart(2, "0")}</span>
            <div>
              <h3>{title}</h3>
              <p>{body}</p>
            </div>
          </section>
        ))}
      </div>
      <div className="dialog-actions">
        <button className="p-button" onClick={onDemo}>
          示例项目
        </button>
      </div>
    </Modal>
  );
}
