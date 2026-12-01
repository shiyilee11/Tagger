# 界面文案与源码参考

2026-12-01。按用户要求，Tagger 保持原有简洁工具界面。以下参考实际组件源码，不引入新 UI 框架。

## 文案约定

- 页面保留对象、操作和状态：项目名、表名、行列数、保存状态、错误原因。
- 不添加英文眉题、口号、宣传性副标题、默认项目描述或重复解释功能的段落。
- 按钮用明确短动词：创建、导入、导出、保存、发送。字段已有标签时，不用一整句占位文案重复解释。
- 空状态只写实际状态，如「暂无项目」「暂无表格」「暂无消息」，并保留相关操作。
- 教程和格式解释放到用户主动打开的「指南」。影响操作选择的范围、权限、邀请期限和错误原因保留在操作处。
- 用户填写的项目说明、标签定义、判断示例和讨论属于数据，应正常展示。
- 延续原来的系统字体、中性灰、蓝色操作按钮和紧凑间距。

## 已阅读的实现

| 源码 | 可复用的方法 | 在 Tagger 中的处理 |
| --- | --- | --- |
| [VS Code 空编辑器命令](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/browser/parts/editor/editorGroupWatermark.ts) | 使用 Open File、Open Folder 等具体命令与快捷键呈现可执行操作。 | 空项目保留导入表格、配置标注台；移除引导口号。 |
| [shadcn/ui 表格工具栏](https://github.com/shadcn-ui/ui/blob/main/apps/v4/app/(app)/examples/tasks/components/data-table-toolbar.tsx) | Filter tasks、Status、Priority、Add Task 等短标签；有筛选时才出现 Reset。 | 首页集中项目动作，字段和按钮使用简短名称，不在每个控件前加解释段落。 |
| [Excalidraw 侧栏](https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/components/DefaultSidebar.tsx) 与 [帮助弹窗](https://github.com/excalidraw/excalidraw/blob/master/packages/excalidraw/components/HelpDialog.tsx) | 搜索、资源库按侧栏入口展开；帮助与快捷键有独立弹窗。 | 讨论按需展开，操作教程集中到「指南」。 |

这些参考限定在表中列出的组件，不表示整个项目都没有说明文字。后续新增功能沿用上述规则，不把调研过程或实现细节写进产品页面。
