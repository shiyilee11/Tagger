import { useState } from "react";
import { Modal } from "./Modal";

const shortcuts = [
  ["添加标签", "标签旁显示的快捷键"],
  ["移除标签", "Shift + 标签快捷键"],
  ["完成并下一条", "⌘ / Ctrl + Enter"],
  ["移动选择", "↑ ↓ ← →；选中整行后 ↑ ↓ 保持整行选择"],
  ["扩展单元格选区", "Shift + 方向键"],
  ["选择可见范围", "⌘ / Ctrl + A"],
  ["清除当前选择", "Esc"],
  ["移除所选标注", "Delete / Backspace（标注模式）"],
  ["撤销 / 重做", "⌘ / Ctrl + Z；⌘ / Ctrl + Shift + Z"],
  ["筛选表格内容", "⌘ / Ctrl + K"],
  ["切换标注 / 编辑", "Shift + L（创建者）"],
  ["立即保存", "⌘ / Ctrl + S"],
  ["聚焦标签列表", "T；再按 Tab 选择标签，Enter / 空格切换"],
];
const guides = [
  {
    name: "快速开始",
    steps: [
      ["进入项目", "点击「进入标注」查看本机项目，创建或导入项目。想先试用，点击「示范项目」；示范内容退出或刷新后清除，不会加入项目列表。"],
      ["导入表格", "项目左侧点击「导入表格」，选择一张或多张 CSV / TSV。首行为表头，每张表保留自己的数据和标注，共用项目标注台。"],
      ["设置标注台", "打开「标注台」，填写项目指引并添加标签。只有标签名称必填，定义和分组可选；定义直接显示在标签下方。"],
      ["开始标注", "点击行号选择整行，或拖选单元格，再点击右侧标签。确认一行后点击「完成并下一条」。修改自动保存到本机。"],
    ],
  },
  {
    name: "标签与分组",
    steps: [
      ["名称与定义", "名称用于标注和导出，定义用于说明标签含义。项目指引在标注台上方始终展开，适合写判断步骤和边界规则。"],
      ["分组与批量整理", "为标签填写组名，或勾选多个标签后输入「批量分组」并应用。留空可取消分组。分组用于整理标签；已有项目中的互斥组仍按原规则执行。"],
      ["只展开需要的组", "点击标签栏里的组名展开或收起，各组互不影响。未分组标签直接显示；标签较多时，可按名称、定义或组名查找。"],
      ["录入快捷键", "在标签设置中点击快捷键按钮，然后直接按下按键或组合键。Esc 取消录入，也可点击「清除快捷键」。重复按键和表格常用按键会提示更换。"],
    ],
  },
  {
    name: "标注与复核",
    steps: [
      ["选择范围", "行号选整行，表头选整列，点击或拖动选择单元格。筛选或隐藏列后，只操作可见内容。「更多标注操作」中可选择「标注整表」。"],
      ["添加与移除", "点击标签添加，再点一次移除。✓ 表示选区全部已有标签，− 表示部分已有，点击可补齐。快捷键添加，Shift + 快捷键移除。"],
      ["连续复核", "选中一行或行内单元格，点击「完成并下一条」，或按 ⌘ / Ctrl + Enter。保留筛选并跳过已完成行；「下一条」只跳转，不修改状态。"],
      ["处理不确定内容", "在「更多标注操作」中选择「标记待确认」，再引用内容到讨论，说明需要核对的问题。"],
      ["查看结果", "表格用填充色或圆点显示标注，悬停可看标签名称；选中内容后，右侧显示已用标签。工具栏「显示」可切换展示方式。"],
    ],
  },
  {
    name: "共同协作",
    steps: [
      ["所有者分享", "在「分享协作」中填写团队的 HTTPS 共享服务地址，发布项目并复制邀请链接。邀请 7 天有效，可更换或关闭；localhost 仅供本机试用。"],
      ["管理成员权限", "成员通过链接加入，默认可编辑标注和讨论。所有者在「共享与成员」中可改为只读或移除成员。只读成员可查看、筛选和导出，不能标注或发消息。"],
      ["引用与讨论", "选中内容后打开「讨论」，点击「引用选区」或「引用整表」。行号旁的 ↗ 可引用一行。点击已发送的引用可跨表定位，原内容移除后仍保留摘要。"],
      ["删除讨论", "只有项目所有者可删除讨论，删除前需要确认。删除某条消息会保留后续回复，并显示「原消息已删除」。"],
      ["同步与离线", "修改先保存到本机，联网后自动同步；也可点击同步状态立即更新。冲突需比较后选择保留版本。权限变为只读时，未获准的离线修改保留在冲突面板供备份。"],
    ],
  },
  {
    name: "导入与导出",
    steps: [
      ["备份整个项目", "右上角「导出项目」保存全部表格、标注和时间戳、标签定义、指引、讨论及布局。导入项目 ZIP 会创建独立副本。"],
      ["导出单张表", "点击左侧表格的「··· → 导出此表」。表格 ZIP 包含数据及配套标注，可选整表、筛选结果或当前选区。其他表需先打开，才能使用其筛选和选区。"],
      ["选择文件内容", "标注 JSON 保存此整表的标签、时间戳和布局；CSV / TSV 仅含原始表格；JSONL 包含数据、标注和来源。单表导出不含项目讨论。"],
      ["离线交接", "导入项目 ZIP 后完成标注，通过「导出项目 → 离线结果」交回。在原项目中用「导入备份 / 标注结果」合并，同一处被修改时会提示冲突。"],
      ["恢复共享身份", "在「共享与成员」备份管理或成员连接，换设备后导入。项目 ZIP 不含身份凭证；邀请他人应分享邀请链接。"],
      ["删除项目或表格", "项目卡片的 × 删除本地项目，共享项目仅删除本机副本；表格「··· → 删除表格」会移除此表及标注。两种删除都需要确认。"],
    ],
  },
  {
    name: "快捷键与保存",
    steps: [
      ["自动保存", "普通项目的修改自动保存，也可按 ⌘ / Ctrl + S。换设备或清理应用数据前，导出项目 ZIP。示范项目仅临时使用。"],
      ["输入与快捷键", "搜索框、讨论框或弹窗中的文字输入不会触发标注。标签快捷键可点击录入；组合键以实际按下的键位为准。"],
    ],
  },
];

export function GuideDialog({
  initialPage = "快速开始",
  onClose,
  onDemo,
}: {
  initialPage?: string;
  onClose: () => void;
  onDemo: () => void;
}) {
  const [page, setPage] = useState(Math.max(0, guides.findIndex(guide => guide.name === initialPage)));
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const results = search ? [
    ...guides.flatMap(guide => guide.steps.map(([title, body]) => ({ topic: guide.name, title, body }))),
    ...shortcuts.map(([title, body]) => ({ topic: "快捷键", title, body })),
  ].filter(item => `${item.topic} ${item.title} ${item.body}`.toLowerCase().includes(search)) : [];
  return (
    <Modal title="指南" onClose={onClose} wide>
      <input
        className="guide-search"
        type="search"
        aria-label="搜索指南"
        placeholder="搜索操作、快捷键或导出格式"
        value={query}
        onChange={event => setQuery(event.target.value)}
      />
      <nav className="guide-tabs" aria-label="指南主题">
        {guides.map((guide, index) => (
          <button
            key={guide.name}
            className={!search && page === index ? "active" : ""}
            aria-current={!search && page === index ? "page" : undefined}
            onClick={() => { setPage(index); setQuery(""); }}
          >{guide.name}</button>
        ))}
      </nav>
      {search ? (
        <div className="guide-results">
          {!results.length && <p className="p-empty">没有找到相关操作</p>}
          {results.map(({ topic, title, body }) => (
            <section key={`${topic}-${title}`}>
              <h3>{title} <small>{topic}</small></h3>
              <p>{body}</p>
            </section>
          ))}
        </div>
      ) : (
        <>
          {guides[page].name === "快捷键与保存" && (
            <table className="guide-shortcuts">
              <caption>常用快捷键</caption>
              <tbody>{shortcuts.map(([action, keys]) => <tr key={action}><th scope="row">{action}</th><td>{keys}</td></tr>)}</tbody>
            </table>
          )}
          <div className="guide-steps">
            {guides[page].steps.map(([title, body], index) => (
              <section key={title}>
                <span>{String(index + 1).padStart(2, "0")}</span>
                <div><h3>{title}</h3><p>{body}</p></div>
              </section>
            ))}
          </div>
        </>
      )}
      <div className="dialog-actions">
        <button className="p-button" onClick={onDemo}>示范项目</button>
      </div>
    </Modal>
  );
}
