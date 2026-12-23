import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createProject, createTable, blankLabel } from "../src/domain/project";
import { newLocalProject } from "../src/services/projectStore";
import { projectBundle } from "../src/services/exchange";
import { unzipFiles } from "../src/zip";
import { parseDelimited } from "../src/csvParser";
const row = (page: Page, index: number) =>
  page.locator(`tr[data-row-index="${index}"]`);
async function openFixture(page: Page) {
  const project = createProject("产品反馈 · 示例项目", "fixture_owner");
  project.board.instructions = "阅读反馈原文，判断用户态度。先选整行，再选择标签。";
  project.board.labels = ["正向", "负向", "待确认"].map((name, index) => ({ ...blankLabel(name, index), group: "态度", definition: `${name}的判断定义` }));
  project.board.exclusiveGroups = ["态度"];
  project.tables = [
    createTable("用户反馈.csv", ["编号", "反馈原文", "渠道"], [
      ["001", "新的导出功能很方便，节省了不少时间。", "访谈"],
      ["002", "筛选之后看不出哪些行被选中了，希望能明确显示范围。", "问卷"],
      ["003", "这个还行吧……需要再试试。", "访谈"],
      ["004", "如果能引用一行和同事讨论，就不用来回发截图了。", "工单"],
      ["005", "标签写了清楚的正例和反例，新同事也能快速上手。", "访谈"],
    ], ","),
    createTable("补充访谈.tsv", ["编号", "上下文", "备注"], [
      ["I01", "用户希望多张表共用标注规范，邀请成员后仍由创建者维护标签。", "协作需求"],
      ["I02", "标注时遇到无法确定的记录，需要保留判断依据供同事复核。", "复核需求"],
    ], "\t"),
  ];
  await expect(page.getByRole("button", { name: "进入标注", exact: true })).toBeVisible();
  await page.getByTestId("project-import").setInputFiles({ name: "fixture.zip", mimeType: "application/zip", buffer: Buffer.from(projectBundle(newLocalProject(project))) });
  await expect(page.locator(".file-title")).toContainText("用户反馈.csv");
}
async function tableMenu(page: Page, name?: string) {
  const table = name ?? (await page.locator(".project-table-open.active strong").innerText());
  await page.getByLabel(`表格操作：${table}`, { exact: true }).click();
}
async function exportTable(page: Page, name?: string) {
  await tableMenu(page, name);
  await page.getByRole("button", { name: "导出此表", exact: true }).click();
}
async function expectRowLabels(page: Page, index: number, label: string) {
  const cell = row(page, index).locator('td[data-column-index]').first();
  if (label) await expect(cell).toHaveAttribute("title", `标签：${label}`);
  else await expect(cell).not.toHaveClass(/cell-marked/);
}
async function annotate(page: Page, index: number, label: string) {
  await row(page, index).locator(".row-index").click();
  await page.getByRole("button", { name: `标签：${label}`, exact: true }).click();
  await expectRowLabels(page, index, label);
}
async function sync(page: Page) {
  await page.locator(".sync-button").click();
  await expect(page.locator(".sync-button")).toContainText(/已同步|冲突待处理/);
}

test("two people annotate, discuss across tables, work offline and resolve conflicts", async ({
  browser,
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await openFixture(page);
  await annotate(page, 0, "正向");
  await page.getByLabel("更多标注操作", { exact: true }).click();
  await page.getByRole("button", { name: "完成此行", exact: true }).click();
  await expect(
    page.locator(".project-table-open").filter({ hasText: "用户反馈.csv" }),
  ).toContainText("1 / 5");
  await page.getByRole("button", { name: "分享协作", exact: true }).click();
  await page.getByRole("button", { name: "发布并生成链接" }).click();
  const invitation = await page.getByLabel("邀请链接（7 天有效）").inputValue();
  expect(invitation).toContain("/join#invite=");
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  const memberContext = await browser.newContext({
    viewport: { width: 1200, height: 850 },
  });
  const member = await memberContext.newPage();
  member.on("pageerror", (error) => errors.push(error.message));
  await member.goto(invitation);
  await member.getByLabel("显示名称", { exact: true }).fill("协作者");
  await member.getByRole("dialog").getByRole("button", { name: "加入项目", exact: true }).click();
  await expectRowLabels(member, 0, "正向");
  await expect(member.getByRole("button", { name: /标注模式/ })).toBeDisabled();
  await expect(member.getByRole("button", { name: /^删除表格：/ })).toHaveCount(0);
  await member.getByRole("button", { name: "标注台", exact: true }).click();
  await expect(member.getByLabel("标签名称")).toHaveAttribute("readonly", "");
  await expect(
    member.locator("dialog").getByRole("button", { name: "保存", exact: true }),
  ).toHaveCount(0);
  await member.getByRole("button", { name: "关闭", exact: true }).click();
  await memberContext.setOffline(true);
  await annotate(member, 1, "负向");
  await annotate(page, 1, "正向");
  await sync(page);
  await memberContext.setOffline(false);
  await sync(member);
  await member.getByRole("button", { name: /处理冲突/ }).click();
  await expect(
    member.getByRole("heading", { name: "本地待提交" }),
  ).toBeVisible();
  await member.getByRole("button", { name: "以本地内容重新提交" }).click();
  await member.getByRole("button", { name: "关闭", exact: true }).click();
  await sync(member);
  await sync(page);
  await expectRowLabels(page, 1, "负向");
  await page.locator(".project-table-open").filter({ hasText: "补充访谈.tsv" }).click();
  await page.getByRole("button", { name: "引用第 1 行", exact: true }).click();
  await row(page, 0).locator('td[data-column-index="1"]').click();
  await page.getByRole("button", { name: "引用选区", exact: true }).click();
  await page.getByLabel("项目消息").fill("这条说明了标注台应该由创建者维护。");
  await page.getByRole("button", { name: "发送" }).click();
  await sync(page);
  await sync(member);
  await member.getByRole("button", { name: /讨论/ }).first().click();
  await expect(
    member.getByText("这条说明了标注台应该由创建者维护。"),
  ).toBeVisible();
  await member.locator(".discussion-message .reference-chip").first().click();
  await expect(member.locator(".file-title")).toContainText("补充访谈.tsv");
  await expect(row(member, 0)).toHaveClass("row-selected");
  await member.locator(".discussion-message .reference-chip").nth(1).click();
  await expect(row(member, 0).locator('td[data-column-index="1"]')).toHaveClass(/cell-selected/);
  await expect(member.locator(".discussion-message .reference-excerpt").nth(1)).toContainText("用户希望多张表共用标注规范");
  await member.getByLabel("项目消息").fill("收到，我会按这个规范标注。");
  await member.getByRole("button", { name: "发送" }).click();
  await sync(member);
  await sync(page);
  await expect(page.getByText("收到，我会按这个规范标注。")).toBeVisible();
  await expect(member.getByRole("button", { name: /^删除讨论：/ })).toHaveCount(0);
  await member.locator(".discussion-message").filter({ hasText: "收到，我会按这个规范标注。" }).getByRole("button", { name: "回复", exact: true }).click();
  await member.getByLabel("项目消息").fill("这条回复需要保留");
  await member.getByRole("button", { name: "发送", exact: true }).click();
  await sync(member);
  await sync(page);
  const removeMessage = page.getByRole("button", { name: "删除讨论：收到，我会按这个规范标注。", exact: true });
  await removeMessage.click();
  const deletion = page.getByRole("dialog", { name: "删除讨论", exact: true });
  await expect(deletion.getByRole("button", { name: "取消", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(removeMessage).toBeVisible();
  await removeMessage.click();
  await deletion.getByRole("button", { name: "删除", exact: true }).click();
  await sync(page);
  await sync(member);
  await expect(member.locator(".discussion-message").filter({ hasText: "这条回复需要保留" })).toContainText("原消息已删除");
  await page.getByRole("button", { name: "共享与成员", exact: true }).click();
  await page.getByLabel("协作者的权限", { exact: true }).selectOption("viewer");
  await expect(page.getByLabel("协作者的权限", { exact: true })).toHaveValue("viewer");
  await sync(member);
  await expect(member.locator(".project-breadcrumb")).toContainText("只读成员");
  await expect(member.getByLabel("项目消息")).toHaveCount(0);
  await expect(member.locator(".discussion-readonly")).toBeVisible();
  await row(member, 0).locator(".row-index").click();
  await expect(member.getByRole("button", { name: "标签：正向", exact: true })).toBeDisabled();
  await member.keyboard.press("1");
  await member.keyboard.press("Delete");
  await member.keyboard.press("ControlOrMeta+z");
  await member.keyboard.press("ControlOrMeta+Enter");
  await expectRowLabels(member, 0, "");
  await expect(row(member, 0).locator(".row-review-mark")).toHaveCount(0);
  await page.getByLabel("协作者的权限", { exact: true }).selectOption("member");
  await expect(page.getByLabel("协作者的权限", { exact: true })).toHaveValue("member");
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await sync(member);
  await expect(member.getByRole("button", { name: "标签：正向", exact: true })).toBeEnabled();
  await page.screenshot({ path: "test-results/collaboration-1440.png" });
  await member.setViewportSize({ width: 768, height: 900 });
  await member.getByRole("button", { name: "关闭讨论" }).click();
  await member.screenshot({ path: "test-results/workspace-768.png" });
  expect(
    await member.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.reload();
  await page.getByRole("button", { name: "进入标注", exact: true }).click();
  await page.locator(".project-card-open").first().click();
  await expectRowLabels(page, 1, "负向");
  await tableMenu(page, "补充访谈.tsv");
  await page.getByRole("button", { name: "删除表格：补充访谈.tsv", exact: true }).click();
  await page.getByRole("dialog", { name: "删除表格", exact: true })
    .getByRole("button", { name: "删除", exact: true }).click();
  await sync(page);
  await sync(member);
  await expect(member.locator(".project-table-open")).toHaveCount(1);
  await expect(member.locator(".file-title")).toContainText("用户反馈.csv");
  await page.getByRole("button", { name: "返回项目首页" }).click();
  await page.getByRole("button", { name: "删除本机副本：产品反馈 · 示例项目 · 副本", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "删除本机副本", exact: true });
  await expect(confirmation).toContainText("共享项目仍会保留");
  await confirmation.getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.locator(".project-card")).toHaveCount(0);
  await annotate(member, 2, "待确认");
  await sync(member);
  await expectRowLabels(member, 2, "待确认");
  expect(errors).toEqual([]);
  await memberContext.close();
});

test("scope export preserves selection, project backup restores, large CSV uses worker", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await openFixture(page);
  await page.getByLabel("全局筛选").fill("访谈");
  await row(page, 0).locator("td").nth(2).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.getByRole("button", { name: "标签：正向", exact: true }).click();
  await exportTable(page);
  await page.getByLabel("导出内容").selectOption("bundle");
  await page.getByLabel("导出范围").selectOption("visible");
  await expect(page.locator(".p-export-preview")).toContainText("3 行 · 3 列");
  const event = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载" }).click();
  const exported = unzipFiles(
    new Uint8Array(await readFile((await (await event).path())!)),
  );
  const tags = JSON.parse(
    exported.find((entry) => entry.name.endsWith(".tags.json"))!.content,
  );
  expect(Object.keys(tags.annotations.cells)).toEqual([
    "row-0",
    "row-1",
    "row-2",
  ]);
  await page.getByRole("button", { name: "清除筛选", exact: true }).click();
  await expect(row(page, 1).locator("td.cell-marked")).toHaveCount(0);
  await expect(row(page, 3).locator("td.cell-marked")).toHaveCount(0);
  await annotate(page, 1, "负向");
  await page.getByRole("button", { name: "导出项目", exact: true }).click();
  const backupDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载" }).click();
  const backup = await readFile((await (await backupDownload).path())!);
  await page.getByTestId("project-import").setInputFiles({
    name: "backup.zip",
    mimeType: "application/zip",
    buffer: backup,
  });
  await expect(page.locator(".project-breadcrumb")).toContainText("副本");
  await expectRowLabels(page, 1, "负向");
  const boundary = 'text\n"' + "x".repeat(512 * 1024 - 8) + '""quoted"""\n';
  await page.getByTestId("table-import").setInputFiles({
    name: "chunk.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(boundary),
  });
  await expect(page.locator(".file-title")).toContainText("chunk.csv");
  await expect(row(page, 0).locator("td").nth(1)).toContainText('"quoted"');
  await page.getByRole("button", { name: "切换主题" }).click();
  await page.screenshot({ path: "test-results/workspace-dark.png" });
  expect(errors).toEqual([]);
});

test("create a multi-table project and edit shared definitions without losing annotations", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "进入标注", exact: true }).click();
  await page.getByRole("button", { name: "＋ 创建项目" }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("多表规范试验");
  await page.getByRole("dialog").getByRole("button", { name: "创建", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "导入 CSV / TSV", exact: true }),
  ).toBeVisible();
  await page.getByTestId("table-import").setInputFiles([
    {
      name: "first.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("text\none\ntwo\n"),
    },
    {
      name: "second.tsv",
      mimeType: "text/tab-separated-values",
      buffer: Buffer.from("content\nother\n"),
    },
  ]);
  await page.getByRole("button", { name: "标注台", exact: true }).click();
  await page.getByRole("button", { name: "＋ 添加标签" }).click();
  await page.getByLabel("标签名称").fill("相关");
  await page.getByLabel("定义", { exact: true }).fill("主题相关的记录");
  await page.getByRole("button", { name: "设置标签快捷键", exact: true }).click();
  await page.keyboard.press("1");
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await annotate(page, 0, "相关");
  await expect(page.locator(".command-status")).toContainText("已保存到本机");
  await page.keyboard.press("ControlOrMeta+z");
  await expectRowLabels(page, 0, "");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expectRowLabels(page, 0, "相关");
  await page.locator(".project-table-open").filter({ hasText: "second.tsv" }).click();
  await annotate(page, 0, "相关");
  await page.getByRole("button", { name: "标注台", exact: true }).click();
  await page.getByLabel("标签名称").fill("保留");
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await expectRowLabels(page, 0, "保留");
  await page.locator(".project-table-open").filter({ hasText: "first.csv" }).click();
  await expectRowLabels(page, 0, "保留");
  await row(page, 0).locator(".row-index").click();
  await page.getByLabel("更多标注操作", { exact: true }).click();
  await page.getByRole("button", { name: "标记待确认", exact: true }).click();
  await expect(row(page, 0).locator(".row-review-mark")).toHaveAttribute(
    "title",
    "待确认",
  );
  await page.getByRole("button", { name: "标注台", exact: true }).click();
  await page.locator("dialog input[type=file]").setInputFiles({
    name: "labels.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        tags: [
          {
            name: "保留",
            definition: "更新的定义",
            color: "#2457ff",
            shortcut: "1",
            examples: "更新的示例",
          },
        ],
        annotations: { rows: {}, cells: {}, columns: {}, dataset: [] },
      }),
    ),
  });
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await expectRowLabels(page, 0, "保留");
  await expect(page.locator(".tag-copy")).toContainText("更新的定义");
  await page.reload();
  await page.getByRole("button", { name: "进入标注", exact: true }).click();
  await page.locator(".project-card-open").first().click();
  await expectRowLabels(page, 0, "保留");
  await exportTable(page);
  await page.getByLabel("导出内容").selectOption("tags");
  const sidecarEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载" }).click();
  const sidecar = await readFile((await (await sidecarEvent).path())!);
  const parsed = JSON.parse(sidecar.toString());
  expect(parsed.annotations.rows["row-0"]).toEqual(["保留"]);
  expect(parsed.tags["保留"].examples).toBe("更新的示例");
  await row(page, 0).locator(".row-index").click();
  await page.keyboard.press("Delete");
  await expectRowLabels(page, 0, "");
  page.once("dialog", (dialog) => void dialog.accept());
  await page
    .getByTestId("project-import")
    .setInputFiles({
      name: "first.tags.json",
      mimeType: "application/json",
      buffer: sidecar,
    });
  await expectRowLabels(page, 0, "保留");
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.screenshot({ path: "test-results/workspace-1200.png" });
});

test("project and table deletion requires confirmation and preserves other data", async ({ page }) => {
  await page.goto("/");
  await openFixture(page);
  await annotate(page, 0, "正向");
  await page.getByRole("button", { name: "返回项目首页" }).click();
  await page.getByRole("button", { name: "＋ 创建项目", exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("保留项目");
  await page.getByRole("dialog").getByRole("button", { name: "创建", exact: true }).click();
  await page.getByRole("button", { name: "返回项目首页" }).click();

  const deleteProject = page.getByRole("button", { name: "删除项目：产品反馈 · 示例项目 · 副本", exact: true });
  await deleteProject.click();
  const projectDialog = page.getByRole("dialog", { name: "删除项目", exact: true });
  await expect(projectDialog).toContainText("确定删除「产品反馈 · 示例项目 · 副本」吗？");
  await expect(page.locator(".project-card")).toHaveCount(2);
  await expect(projectDialog.getByRole("button", { name: "取消", exact: true })).toBeFocused();
  await projectDialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(projectDialog).toHaveCount(0);
  await expect(page.locator(".project-card")).toHaveCount(2);
  await deleteProject.click();
  await page.keyboard.press("Escape");
  await expect(projectDialog).toHaveCount(0);
  await expect(page.locator(".project-card")).toHaveCount(2);

  await page.locator(".project-card-open").filter({ hasText: "产品反馈 · 示例项目" }).click();
  await expectRowLabels(page, 0, "正向");
  const deleteOtherTable = page.getByRole("button", { name: "删除表格：补充访谈.tsv", exact: true });
  const tableDialog = page.getByRole("dialog", { name: "删除表格", exact: true });
  await tableMenu(page, "补充访谈.tsv");
  await deleteOtherTable.click();
  await expect(tableDialog).toContainText("确定删除「补充访谈.tsv」吗？");
  await expect(page.locator(".project-table-open")).toHaveCount(2);
  await expect(tableDialog.getByRole("button", { name: "取消", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tableDialog).toHaveCount(0);
  await expect(page.locator(".project-table-open")).toHaveCount(2);
  await expect(page.locator(".file-title")).toContainText("用户反馈.csv");

  await page.getByRole("button", { name: "项目设置", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "项目设置", exact: true });
  await settings.locator(".table-management").filter({ hasText: "补充访谈.tsv" })
    .getByRole("button", { name: "删除表格", exact: true }).click();
  await tableDialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(tableDialog).toHaveCount(0);
  await expect(settings.locator(".table-management")).toHaveCount(2);
  await settings.getByRole("button", { name: "关闭", exact: true }).click();

  await tableMenu(page, "补充访谈.tsv");
  await deleteOtherTable.click();
  await tableDialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(tableDialog).toHaveCount(0);
  await expect(page.locator(".project-table-open")).toHaveCount(1);
  await expect(page.locator(".file-title")).toContainText("用户反馈.csv");
  await expectRowLabels(page, 0, "正向");
  await page.reload();
  await page.getByRole("button", { name: "进入标注", exact: true }).click();
  await page.locator(".project-card-open").filter({ hasText: "产品反馈 · 示例项目" }).click();
  await expect(page.locator(".project-table-open")).toHaveCount(1);
  await expectRowLabels(page, 0, "正向");
  await tableMenu(page, "用户反馈.csv");
  await page.getByRole("button", { name: "删除表格：用户反馈.csv", exact: true }).click();
  await tableDialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.getByText("暂无表格", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "返回项目首页" }).click();
  await deleteProject.click();
  await projectDialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(projectDialog).toHaveCount(0);
  await expect(page.locator(".project-card")).toHaveCount(1);
  await expect(page.locator(".project-card")).toContainText("保留项目");
  await page.reload();
  await page.getByRole("button", { name: "进入标注", exact: true }).click();
  await expect(page.locator(".project-card")).toHaveCount(1);
  await expect(page.locator(".project-card")).toContainText("保留项目");
});

test("discussion quotes cells, filtered ranges and tables with stable content and navigation", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const cell = (index: number, column: number) => row(page, index).locator(`td[data-column-index="${column}"]`);
  const message = (body: string) => page.locator(".discussion-message").filter({ has: page.getByText(body, { exact: true }) });
  await page.goto("/");
  await openFixture(page);
  await page.getByRole("button", { name: "讨论", exact: true }).click();
  await expect(page.getByRole("button", { name: "引用选区", exact: true })).toBeDisabled();
  await cell(0, 1).click();
  await page.getByRole("button", { name: "引用选区", exact: true }).click();
  await expect(page.locator(".draft-references .reference-excerpt")).toContainText("新的导出功能很方便");
  await page.getByLabel("项目消息").fill("核对两个单元格");
  await page.locator(".draft-references .reference-chip").click();
  await expect(page.locator(".discussion-message")).toHaveCount(0);
  await expect(page.getByLabel("项目消息")).toHaveValue("核对两个单元格");
  await expect(page.getByRole("button", { name: "引用选区", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "引用选区", exact: true }).click();
  await expect(page.locator(".draft-references .reference-chip")).toHaveCount(1);
  await cell(0, 2).click();
  await page.getByRole("button", { name: "引用选区", exact: true }).click();
  await page.getByRole("button", { name: "引用选区", exact: true }).click();
  await expect(page.locator(".draft-references .reference-chip")).toHaveCount(2);
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect(message("核对两个单元格").locator(".reference-chip")).toHaveCount(2);

  await page.locator(".project-table-open").filter({ hasText: "补充访谈.tsv" }).click();
  await message("核对两个单元格").locator(".reference-chip").first().click();
  await expect(page.locator(".file-title")).toContainText("用户反馈.csv");
  await expect(cell(0, 1)).toHaveClass(/cell-selected/);
  await page.getByLabel("全局筛选").fill("没有匹配内容");
  await message("核对两个单元格").locator(".reference-chip").first().click();
  await expect(page.getByLabel("全局筛选")).toHaveValue("");
  await expect(cell(0, 1)).toHaveClass(/cell-selected/);

  await page.getByRole("button", { name: "列", exact: true }).click();
  await page.locator(".column-visibility-menu").getByRole("checkbox", { name: "反馈原文", exact: true }).uncheck();
  await expect(cell(0, 1)).toHaveCount(0);
  await message("核对两个单元格").locator(".reference-chip").first().click();
  await expect(cell(0, 1)).toHaveClass(/cell-selected/);
  await expect(cell(0, 1)).toBeInViewport();

  await page.getByLabel("全局筛选").fill("访谈");
  await cell(0, 1).click();
  await cell(4, 2).click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "引用选区", exact: true }).click();
  await expect(page.locator(".draft-references .reference-chip")).toContainText("3 行 × 2 列");
  await expect(page.locator(".draft-references .reference-excerpt")).not.toContainText("筛选之后看不出");
  await page.getByLabel("项目消息").fill("核对筛选后的选区");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await message("核对筛选后的选区").locator(".reference-chip").click();
  await expect(page.getByLabel("全局筛选")).toHaveValue("");
  await expect(page.locator("td.range-selected")).toHaveCount(6);
  await expect(row(page, 1).locator("td.range-selected")).toHaveCount(0);
  await expect(row(page, 3).locator("td.range-selected")).toHaveCount(0);
  await cell(1, 1).click();
  await expect(page.locator("td.range-selected")).toHaveCount(1);
  await expect(cell(1, 1)).toHaveClass(/cell-selected/);

  await page.locator(".project-table-open").filter({ hasText: "补充访谈.tsv" }).click();
  await page.getByRole("button", { name: "引用整表", exact: true }).click();
  await expect(page.locator(".draft-references .reference-excerpt")).toContainText("用户希望多张表共用标注规范");
  await page.getByLabel("项目消息").fill("复核整张表");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.locator(".project-table-open").filter({ hasText: "用户反馈.csv" }).click();
  await message("复核整张表").locator(".reference-chip").click();
  await expect(page.locator(".file-title")).toContainText("补充访谈.tsv");
  await expect(page.locator(".scope-box")).toContainText("整张表");
  await page.reload();
  await page.getByRole("button", { name: "进入标注", exact: true }).click();
  await page.locator(".project-card-open").first().click();
  await page.getByRole("button", { name: "讨论", exact: true }).click();
  await expect(page.locator(".discussion-message")).toHaveCount(3);
  await expect(message("核对两个单元格").locator(".reference-excerpt").first()).toContainText("新的导出功能很方便");
  await tableMenu(page, "补充访谈.tsv");
  await page.getByRole("button", { name: "删除表格：补充访谈.tsv", exact: true }).click();
  await page.getByRole("dialog", { name: "删除表格", exact: true }).getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "删除表格", exact: true })).not.toBeVisible();
  await expect(message("复核整张表").locator(".reference-chip")).toContainText("原内容已移除");
  await expect(message("复核整张表").locator(".reference-excerpt")).toContainText("用户希望多张表共用标注规范");
  await page.screenshot({ path: "test-results/discussion-content-references.png" });
  expect(errors).toEqual([]);
});

test("labels toggle, replace exclusive choices and review the filtered rows without losing timestamps", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await openFixture(page);
  const positive = page.getByRole("button", { name: "标签：正向", exact: true });
  const negative = page.getByRole("button", { name: "标签：负向", exact: true });
  const complete = page.getByRole("button", { name: "完成并下一条", exact: true });
  const exportedTags = async () => {
    await exportTable(page);
    await page.getByLabel("导出内容").selectOption("tags");
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "下载", exact: true }).click();
    return JSON.parse((await readFile((await (await downloaded).path())!)).toString());
  };
  await expect(positive).toBeDisabled();
  await expect(complete).toBeDisabled();
  await annotate(page, 0, "正向");
  await expect(positive).toHaveAttribute("aria-pressed", "true");
  const before = await exportedTags();
  await page.keyboard.press("1");
  const after = await exportedTags();
  expect(after.annotations.timestamps.rows["row-0"].正向).toBe(before.annotations.timestamps.rows["row-0"].正向);
  expect(after.annotation_events).toEqual(before.annotation_events);
  await page.keyboard.press("ControlOrMeta+z");
  await expectRowLabels(page, 0, "");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(positive).toHaveAttribute("aria-pressed", "true");
  await negative.click();
  await expectRowLabels(page, 0, "负向");
  await expect(positive).toHaveAttribute("aria-pressed", "false");
  await negative.click();
  await expectRowLabels(page, 0, "");
  await positive.click();
  await row(page, 2).locator(".row-index").click({ modifiers: ["Shift"] });
  await expect(positive).toHaveAttribute("aria-pressed", "mixed");
  await expect(complete).toBeDisabled();
  await positive.click();
  for (const index of [0, 1, 2]) await expectRowLabels(page, index, "正向");
  await page.keyboard.press("Shift+1");
  for (const index of [0, 1, 2]) await expectRowLabels(page, index, "");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(positive).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("全局筛选").fill("访谈");
  await row(page, 0).locator(".row-index").click();
  await page.keyboard.press("ArrowDown");
  await expect(row(page, 2)).toHaveClass(/row-selected/);
  await expect(page.locator(".scope-box")).toContainText("1 行");
  await page.keyboard.press("ArrowUp");
  await expect(row(page, 0)).toHaveClass(/row-selected/);
  await page.keyboard.press("2");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expectRowLabels(page, 0, "负向");
  await expect(row(page, 0).locator(".row-review-mark")).toHaveAttribute("title", "已复核");
  await expect(row(page, 2)).toHaveClass(/row-selected/);
  await expect(page.getByLabel("全局筛选")).toHaveValue("访谈");
  await complete.click();
  await expect(row(page, 4)).toHaveClass(/row-selected/);
  await page.getByRole("button", { name: "讨论", exact: true }).click();
  await page.getByLabel("项目消息").fill("讨论输入中不应完成复核");
  await page.getByLabel("项目消息").press("ControlOrMeta+Enter");
  await expect(row(page, 4).locator(".row-review-mark.done")).toHaveCount(0);
  await page.getByRole("button", { name: "关闭讨论", exact: true }).click();
  await complete.click();
  await expect(page.getByRole("status").filter({ hasText: "当前筛选范围内的行已全部复核" })).toBeVisible();
  await page.getByRole("button", { name: "清除筛选", exact: true }).click();
  await expect(row(page, 1).locator(".row-review-mark.done")).toHaveCount(0);
  await expect(row(page, 3).locator(".row-review-mark.done")).toHaveCount(0);
  await expect(page.locator(".project-table-open").filter({ hasText: "用户反馈.csv" })).toContainText("3 / 5");
  await page.getByRole("button", { name: "标注台", exact: true }).click();
  await page.getByRole("button", { name: "设置标签快捷键", exact: true }).click();
  await page.keyboard.press("Control+1");
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await row(page, 1).locator(".row-index").click();
  await page.keyboard.press("Control+Shift+1");
  await expectRowLabels(page, 1, "");
  await page.keyboard.press("Control+1");
  await expectRowLabels(page, 1, "正向");
  expect(errors).toEqual([]);
});

test("compact controls, searchable guidance and label search remain accessible", async ({ page }) => {
  await page.goto("/");
  await openFixture(page);
  await expect(page.getByRole("button", { name: "清除筛选", exact: true })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "标注显示方式" })).not.toBeVisible();
  await page.getByRole("button", { name: "显示", exact: true }).click();
  await page.getByRole("group", { name: "标注显示方式" }).getByRole("button", { name: "圆点" }).click();
  await expect(page.getByRole("button", { name: "圆点", exact: true })).toHaveClass("active");
  await page.keyboard.press("Escape");
  await row(page, 0).locator(".row-index").click();
  await page.getByLabel("更多标注操作", { exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "标注整表", exact: true })).not.toBeVisible();
  await expect(row(page, 0)).toHaveClass(/row-selected/);
  await page.getByLabel("更多标注操作", { exact: true }).click();
  await page.getByLabel("全局筛选").click();
  await expect(page.getByRole("button", { name: "标注整表", exact: true })).not.toBeVisible();
  await page.getByRole("button", { name: "标注帮助与快捷键", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "指南", exact: true });
  await expect(guide.getByRole("button", { name: "标注与复核", exact: true })).toHaveAttribute("aria-current", "page");
  await guide.getByLabel("搜索指南").fill("时间戳");
  await expect(guide.locator(".guide-results")).toContainText("标注 JSON 始终保存整表的标注");
  await guide.getByLabel("搜索指南").fill("没有这项功能");
  await expect(guide.getByText("没有找到相关操作")).toBeVisible();
  await guide.getByRole("button", { name: "快捷键与保存", exact: true }).click();
  await expect(guide.getByLabel("搜索指南")).toHaveValue("");
  await expect(guide.getByRole("table")).toContainText("⌘ / Ctrl + Enter");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(row(page, 0).locator(".row-review-mark.done")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "标注台", exact: true }).click();
  await page.locator("dialog input[type=file]").setInputFiles({
    name: "labels.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ tags: Array.from({ length: 10 }, (_, index) => ({
      name: `分类${index + 1}`, definition: `编号 ${index + 1} 的含义`, color: "#2457ff", shortcut: "",
    })) })),
  });
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await page.getByLabel("查找标签").fill("编号 9");
  await expect(page.locator(".tag-toggle")).toHaveCount(1);
  await page.getByRole("button", { name: "标签：分类9", exact: true }).click();
  await expectRowLabels(page, 0, "分类9");
  await page.getByLabel("查找标签").fill("未知标签");
  await expect(page.getByText("没有匹配的标签")).toBeVisible();
  await page.getByLabel("查找标签").fill("");
  await page.getByRole("button", { name: "切换主题", exact: true }).click();
  await page.setViewportSize({ width: 768, height: 800 });
  await page.getByRole("button", { name: "指南", exact: true }).click();
  await guide.getByRole("button", { name: "快捷键与保存", exact: true }).click();
  await expect(guide).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(768);
  await page.screenshot({ path: "test-results/guide-narrow-dark.png" });
});

test("large-table annotation preserves scroll position and renders only visible rows", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await openFixture(page);
  await page.getByTestId("table-import").setInputFiles({
    name: "large.csv", mimeType: "text/csv",
    buffer: Buffer.from("编号,正文\n" + Array.from({ length: 20000 }, (_, index) => `${index},反馈原文 ${index}`).join("\n")),
  });
  await expect(page.locator(".file-title")).toContainText("large.csv");
  const height = await row(page, 0).evaluate(element => element.getBoundingClientRect().height);
  const table = page.locator(".table-wrap");
  await table.evaluate((element, height) => { element.scrollTop = height * 2000; }, height);
  await row(page, 2000).locator(".row-index").click();
  const position = await table.evaluate(element => element.scrollTop);
  await page.getByRole("button", { name: "标签：正向", exact: true }).click();
  await expectRowLabels(page, 2000, "正向");
  await expect(page.locator(".command-status")).toContainText("已保存到本机");
  await expect.poll(() => table.evaluate(element => element.scrollTop)).toBe(position);
  await page.keyboard.press("ArrowDown");
  await expect(row(page, 2001)).toHaveClass(/row-selected/);
  await page.keyboard.press("1");
  await expectRowLabels(page, 2001, "正向");
  expect(await page.locator("tr[data-row-index]").count()).toBeLessThan(100);
  expect(await table.evaluate(element => element.scrollTop)).toBeGreaterThan(1000);
  expect(errors).toEqual([]);
});

test("welcome demo is temporary across annotations, discussion, saving and reentry", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".project-welcome img")).toBeVisible();
  await page.getByRole("button", { name: "示范项目", exact: true }).click();
  await expect(page.locator(".project-instructions")).toContainText("阅读反馈原文");
  await expect(page.locator(".project-instructions summary")).toHaveCount(0);
  await expect(page.locator(".data-table th")).toHaveCount(4);
  await expect(page.locator(".tags-head, .tags-col-width, .row-tags")).toHaveCount(0);
  await annotate(page, 0, "正向");
  await page.getByRole("button", { name: "引用第 1 行", exact: true }).click();
  await page.getByLabel("项目消息").fill("临时示范消息");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await page.getByRole("button", { name: "关闭讨论", exact: true }).click();
  await row(page, 0).locator(".row-index").click();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator(".command-status")).toContainText("临时体验");
  await expect(page.getByRole("button", { name: "分享协作", exact: true })).toHaveCount(0);
  const countStored = () => page.evaluate(() => new Promise<number>((resolve, reject) => {
    const request = indexedDB.open("tagger-projects-v1");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const count = db.transaction("projects").objectStore("projects").count();
      count.onsuccess = () => { db.close(); resolve(count.result); };
    };
  }));
  expect(await countStored()).toBe(0);
  await page.getByRole("button", { name: "返回项目首页", exact: true }).click();
  await expect(page.locator(".project-card")).toHaveCount(0);
  await page.getByRole("button", { name: "示范项目", exact: true }).click();
  await expectRowLabels(page, 0, "");
  await page.getByRole("button", { name: "讨论", exact: true }).click();
  await expect(page.locator(".discussion-message")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".project-welcome")).toBeVisible();
  expect(await countStored()).toBe(0);
});

test("label groups, keyboard capture and distinct project/table exports", async ({ page }) => {
  await page.goto("/");
  await openFixture(page);
  await page.getByRole("button", { name: "标注台", exact: true }).click();
  await page.getByLabel("选择标签：正向", { exact: true }).check();
  await page.getByLabel("选择标签：负向", { exact: true }).check();
  await page.getByLabel("批量分组", { exact: true }).fill("判断");
  await page.getByRole("button", { name: "应用分组", exact: true }).click();
  await page.getByLabel("定义", { exact: true }).fill("明确表达满意与认可");
  await page.getByRole("button", { name: "设置标签快捷键", exact: true }).click();
  await page.keyboard.press("2");
  await expect(page.locator("dialog .p-error")).toContainText("负向");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "设置标签快捷键", exact: true }).click();
  await page.keyboard.press("Control+Alt+q");
  await expect(page.getByRole("button", { name: "设置标签快捷键", exact: true })).toContainText("Q");
  await page.getByRole("button", { name: "＋ 添加标签", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator("dialog .p-error")).toContainText("请填写标签名称");
  await page.getByLabel("标签名称", { exact: true }).fill("备注");
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.locator(".tag-copy").filter({ hasText: "正向" })).toContainText("明确表达满意与认可");
  const judgement = page.getByRole("button", { name: "判断 2", exact: true });
  const attitude = page.getByRole("button", { name: "态度 1", exact: true });
  await judgement.click();
  await expect(page.getByRole("button", { name: "标签：正向", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "标签：待确认", exact: true })).toBeVisible();
  await attitude.click();
  await expect(page.getByRole("button", { name: "标签：备注", exact: true })).toBeVisible();
  await judgement.click();
  await expect(page.getByRole("button", { name: "标签：待确认", exact: true })).toHaveCount(0);
  await row(page, 0).locator(".row-index").click();
  await page.keyboard.press("Control+Alt+q");
  await expectRowLabels(page, 0, "正向");
  await page.keyboard.press("Control+Alt+Shift+q");
  await expectRowLabels(page, 0, "");
  await page.getByRole("button", { name: "导出项目", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "导出项目", exact: true })).toContainText("全部表格");
  await expect(page.getByLabel("导出内容")).toHaveValue("project");
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await tableMenu(page, "补充访谈.tsv");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "导出此表", exact: true })).not.toBeVisible();
  await exportTable(page, "补充访谈.tsv");
  await expect(page.getByRole("dialog", { name: "导出表格", exact: true })).toContainText("补充访谈.tsv");
  await expect(page.getByLabel("导出内容")).toHaveValue("bundle");
  await expect(page.getByLabel("导出内容").locator('option[value="project"]')).toHaveCount(0);
  await expect(page.getByLabel("导出范围").locator('option[value="selected"]')).toBeDisabled();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载", exact: true }).click();
  const entries = unzipFiles(new Uint8Array(await readFile((await (await downloaded).path())!)));
  const data = entries.find(entry => entry.name.endsWith(".tsv"))!;
  expect(data.content).toContain("用户希望多张表共用标注规范");
  expect(entries.some(entry => entry.name.endsWith(".csv"))).toBe(false);
  await expect(page.locator(".file-title")).toContainText("用户反馈.csv");
  await page.getByRole("button", { name: "返回项目首页", exact: true }).click();
  await page.locator(".project-card-open").first().click();
  await expect(page.locator(".project-instructions p")).toBeVisible();
});

test("export preview follows the scope, labels stay whole-table, and empty exports are blocked", async ({ page }) => {
  await page.goto("/");
  await openFixture(page);
  await row(page, 1).locator(".row-index").click();
  await exportTable(page);
  const dialog = page.getByRole("dialog", { name: "导出表格", exact: true });
  await page.getByLabel("导出范围").selectOption("selected");
  await expect(dialog.locator(".p-export-preview")).toContainText("1 行 · 3 列");
  await expect(dialog.locator("tbody th")).toHaveText("2");
  await expect(dialog.locator("tbody td").first()).toHaveText("002");
  await page.getByLabel("导出内容").selectOption("tags");
  await expect(page.getByLabel("导出范围")).toBeDisabled();
  await expect(page.getByLabel("导出范围")).toHaveValue("all");
  await expect(dialog.locator(".p-export-preview")).toContainText("5 行 · 3 列");
  await expect(dialog.locator(".export-filename")).toHaveText("用户反馈.tags.json");
  await page.getByLabel("导出内容").selectOption("data");
  await expect(page.getByLabel("导出范围")).toHaveValue("selected");
  await expect(dialog.locator(".export-filename")).toHaveText("用户反馈.csv");
  const downloaded = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "下载", exact: true }).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe("用户反馈.csv");
  const csv = await readFile((await file.path())!, "utf8");
  expect(csv).toContain("002");
  expect(csv).not.toContain("001");
  await page.getByLabel("全局筛选").fill("不存在的内容");
  await expect(page.locator(".no-results")).toBeVisible();
  await exportTable(page);
  await page.getByLabel("导出范围").selectOption("visible");
  await expect(dialog.getByRole("button", { name: "下载", exact: true })).toBeDisabled();
  await expect(dialog.locator(".export-empty")).toContainText("调整筛选");
  await page.getByLabel("导出范围").selectOption("all");
  await expect(dialog.getByRole("button", { name: "下载", exact: true })).toBeEnabled();
});

test("native export prevents duplicate saves and retains options after cancellation or failure", async ({ page }) => {
  await page.goto("/");
  await openFixture(page);
  await exportTable(page);
  await page.getByLabel("导出内容").selectOption("data");
  await page.getByLabel("公式按文本导出").check();
  const calls: { command: string; args: Record<string, any> }[] = [];
  let finishSave: (path: string | null) => void;
  let failWrite = true;
  await page.exposeFunction("nativeExportCommand", (command: string, args: Record<string, any>) => {
    calls.push({ command, args });
    if (command === "plugin:dialog|save") return new Promise<string | null>(resolve => { finishSave = resolve; });
    if (command === "write_export_file" && failWrite) throw new Error("磁盘空间不足");
    return null;
  });
  await page.evaluate(() => {
    Object.assign(window, { __TAURI_INTERNALS__: { invoke: (window as any).nativeExportCommand } });
  });
  // Submit twice in the same turn, before the disabled button can render.
  await page.locator(".export-dialog").evaluate((form: HTMLFormElement) => { form.requestSubmit(); form.requestSubmit(); });
  await expect.poll(() => calls.length).toBe(1);
  await expect(page.getByRole("button", { name: "准备中…", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "关闭", exact: true })).toBeDisabled();
  finishSave!(null);
  await expect(page.getByRole("button", { name: "下载", exact: true })).toBeEnabled();
  await expect(page.getByLabel("导出内容")).toHaveValue("data");
  await expect(page.getByLabel("公式按文本导出")).toBeChecked();
  expect(calls).toHaveLength(1);
  await page.getByRole("button", { name: "下载", exact: true }).click();
  await expect.poll(() => calls.length).toBe(2);
  finishSave!("/tmp/export.csv");
  await expect(page.getByRole("alert")).toContainText("磁盘空间不足");
  await expect(page.getByRole("button", { name: "下载", exact: true })).toBeEnabled();
  failWrite = false;
  await page.getByRole("button", { name: "下载", exact: true }).click();
  await expect.poll(() => calls.length).toBe(4);
  finishSave!("/tmp/export.csv");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(calls[3].args.options.defaultPath).toBe("用户反馈.csv");
  expect(new TextDecoder().decode(new Uint8Array(calls[4].args.content))).toContain("新的导出功能很方便");
});

test("backward Shift selection and visible counts agree with exported rows and columns", async ({ page }) => {
  await page.goto("/");
  await openFixture(page);
  await row(page, 4).locator(".row-index").click();
  await row(page, 1).locator(".row-index").click({ modifiers: ["Shift"] });
  await expect(page.locator("tr.row-selected")).toHaveCount(4);
  await page.getByLabel("全局筛选").fill("访谈");
  await expect(page.locator(".scope-box")).toContainText("2 行");
  await exportTable(page);
  await page.getByLabel("导出范围").selectOption("selected");
  await expect(page.locator(".export-preview-heading")).toContainText("2 行 · 3 列");
  await expect(page.locator(".export-preview-table tbody th")).toHaveText(["3", "5"]);
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await page.locator('th[data-column-index="2"]').getByText("渠道", { exact: true }).click();
  await page.locator('th[data-column-index="0"]').getByText("编号", { exact: true }).click({ modifiers: ["Shift"] });
  await expect(page.locator("th.column-selected")).toHaveCount(3);
  await page.getByRole("button", { name: "列", exact: true }).click();
  await page.locator(".column-visibility-menu").getByLabel("渠道", { exact: true }).uncheck();
  await page.keyboard.press("Escape");
  await expect(page.locator(".scope-box")).toContainText("2 列");
  await exportTable(page);
  await page.getByLabel("导出范围").selectOption("selected");
  await page.getByLabel("导出内容").selectOption("data");
  await expect(page.locator(".export-preview-heading")).toContainText("3 行 · 2 列");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载", exact: true }).click();
  const parsed = parseDelimited(await readFile((await (await download).path())!, "utf8"), ",");
  expect(parsed.headers).toEqual(["编号", "反馈原文"]);
  expect(parsed.rows.map(values => values[0])).toEqual(["001", "003", "005"]);
});

test("export help preserves choices and the preview matches formula text and empty rows", async ({ page }) => {
  await page.goto("/");
  await openFixture(page);
  await page.getByTestId("table-import").setInputFiles({
    name: "公式.tsv", mimeType: "text/tab-separated-values", buffer: Buffer.from('内容\n=2+2\n -10\n""\n'),
  });
  await expect(page.locator(".file-title")).toContainText("3 行");
  await annotate(page, 2, "正向");
  await exportTable(page);
  const exported = page.getByRole("dialog", { name: "导出表格", exact: true });
  await exported.getByLabel("导出范围").selectOption("visible");
  await exported.getByLabel("导出内容").selectOption("data");
  await exported.getByLabel("公式按文本导出").check();
  await expect(exported.locator("tbody td").first()).toHaveText("'=2+2");
  await exported.getByRole("button", { name: "导出指南", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "指南", exact: true });
  await expect(guide.getByRole("table", { name: "导出格式选择" })).toContainText("离线结果");
  await expect(guide.getByRole("button", { name: "示范项目", exact: true })).toHaveCount(0);
  await guide.getByLabel("搜索指南").fill("CSV Excel");
  await expect(guide.locator(".guide-results")).toContainText("仅保存原始数据");
  await guide.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(guide).toHaveCount(0);
  await expect(exported.getByRole("button", { name: "导出指南", exact: true })).toBeFocused();
  await expect(exported.getByLabel("导出范围")).toHaveValue("visible");
  await expect(exported.getByLabel("导出内容")).toHaveValue("data");
  await expect(exported.getByLabel("公式按文本导出")).toBeChecked();
  await exported.getByRole("button", { name: "导出指南", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(guide).toHaveCount(0);
  await exported.getByLabel("导出内容").selectOption("jsonl");
  await expect(exported.locator("tbody td").first()).toHaveText("=2+2");
  await exported.getByLabel("导出内容").selectOption("bundle");
  await expect(exported.locator("tbody td").first()).toHaveText("'=2+2");
  const download = page.waitForEvent("download");
  await exported.getByRole("button", { name: "下载", exact: true }).click();
  const entries = unzipFiles(new Uint8Array(await readFile((await (await download).path())!)));
  const data = parseDelimited(entries.find(entry => entry.name.endsWith(".tsv"))!.content, "\t");
  const tags = JSON.parse(entries.find(entry => entry.name.endsWith(".tags.json"))!.content);
  expect(data.rows).toEqual([["'=2+2"], ["' -10"], [""]]);
  expect(tags.annotations.rows["row-2"]).toEqual(["正向"]);
  expect(tags.annotations.timestamps.rows["row-2"].正向).toBeTruthy();
});
