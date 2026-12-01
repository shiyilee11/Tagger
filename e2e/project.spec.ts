import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { unzipFiles } from "../src/zip";
const row = (page: Page, index: number) =>
  page.locator(`tr[data-row-index="${index}"]`);
async function annotate(page: Page, index: number, label: string) {
  await row(page, index).locator(".row-index").click();
  await page
    .locator(".tag-row")
    .filter({ has: page.getByText(label, { exact: true }) })
    .click();
  await expect(row(page, index).locator(".tag-chip")).toContainText(label);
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
  await page.getByRole("button", { name: "示例项目" }).click();
  await annotate(page, 0, "正向");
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
  await expect(row(member, 0).locator(".tag-chip")).toHaveText("正向");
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
  await expect(row(page, 1).locator(".tag-chip")).toHaveText("负向");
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
  await page.locator(".project-card-open").first().click();
  await expect(row(page, 1).locator(".tag-chip")).toHaveText("负向");
  await page.getByRole("button", { name: "删除表格：补充访谈.tsv", exact: true }).click();
  await page.getByRole("dialog", { name: "删除表格", exact: true })
    .getByRole("button", { name: "删除", exact: true }).click();
  await sync(page);
  await sync(member);
  await expect(member.locator(".project-table-open")).toHaveCount(1);
  await expect(member.locator(".file-title")).toContainText("用户反馈.csv");
  await page.getByRole("button", { name: "返回项目首页" }).click();
  await page.getByRole("button", { name: "删除本机副本：产品反馈 · 示例项目", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "删除本机副本", exact: true });
  await expect(confirmation).toContainText("共享项目仍会保留");
  await confirmation.getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.locator(".project-card")).toHaveCount(0);
  await annotate(member, 2, "待确认");
  await sync(member);
  await expect(row(member, 2).locator(".tag-chip")).toHaveText("待确认");
  expect(errors).toEqual([]);
  await memberContext.close();
});

test("scope export preserves selection, project backup restores, large CSV uses worker", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "示例项目" }).click();
  await page.getByLabel("全局筛选").fill("访谈");
  await row(page, 0).locator("td").nth(2).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page
    .locator(".tag-row")
    .filter({ has: page.getByText("正向", { exact: true }) })
    .click();
  await page.getByRole("button", { name: "导出", exact: true }).first().click();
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
  await page.getByRole("button", { name: "导出", exact: true }).first().click();
  const backupDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载" }).click();
  const backup = await readFile((await (await backupDownload).path())!);
  await page.getByTestId("project-import").setInputFiles({
    name: "backup.zip",
    mimeType: "application/zip",
    buffer: backup,
  });
  await expect(page.locator(".project-breadcrumb")).toContainText("副本");
  await expect(row(page, 1).locator(".tag-chip")).toHaveText("负向");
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
  await page.getByLabel("适用条件").fill("出现明确的主题证据");
  await page.getByLabel("快捷键", { exact: true }).fill("1");
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await annotate(page, 0, "相关");
  await expect(page.locator(".command-status")).toContainText("已保存到本机");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row(page, 0).locator(".tag-chip")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(row(page, 0).locator(".tag-chip")).toHaveText("相关");
  await page.locator(".project-table-open").filter({ hasText: "second.tsv" }).click();
  await annotate(page, 0, "相关");
  await page.getByRole("button", { name: "标注台", exact: true }).click();
  await page.getByLabel("标签名称").fill("保留");
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
  await expect(row(page, 0).locator(".tag-chip")).toHaveText("保留");
  await page.locator(".project-table-open").filter({ hasText: "first.csv" }).click();
  await expect(row(page, 0).locator(".tag-chip")).toHaveText("保留");
  await row(page, 0).locator(".row-index").click();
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
  await expect(row(page, 0).locator(".tag-chip")).toHaveText("保留");
  await expect(page.locator(".tag-copy")).toContainText("更新的定义");
  await page.reload();
  await page.locator(".project-card-open").first().click();
  await expect(row(page, 0).locator(".tag-chip")).toHaveText("保留");
  await page.getByRole("button", { name: "导出", exact: true }).first().click();
  await page.getByLabel("导出内容").selectOption("tags");
  const sidecarEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载" }).click();
  const sidecar = await readFile((await (await sidecarEvent).path())!);
  const parsed = JSON.parse(sidecar.toString());
  expect(parsed.annotations.rows["row-0"]).toEqual(["保留"]);
  expect(parsed.tags["保留"].examples).toBe("更新的示例");
  await row(page, 0).locator(".row-index").click();
  await page.keyboard.press("Delete");
  await expect(row(page, 0).locator(".tag-chip")).toHaveCount(0);
  page.once("dialog", (dialog) => void dialog.accept());
  await page
    .getByTestId("project-import")
    .setInputFiles({
      name: "first.tags.json",
      mimeType: "application/json",
      buffer: sidecar,
    });
  await expect(row(page, 0).locator(".tag-chip")).toHaveText("保留");
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.screenshot({ path: "test-results/workspace-1200.png" });
});

test("project and table deletion requires confirmation and preserves other data", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "示例项目", exact: true }).click();
  await annotate(page, 0, "正向");
  await page.getByRole("button", { name: "返回项目首页" }).click();
  await page.getByRole("button", { name: "＋ 创建项目", exact: true }).click();
  await page.getByLabel("项目名称", { exact: true }).fill("保留项目");
  await page.getByRole("dialog").getByRole("button", { name: "创建", exact: true }).click();
  await page.getByRole("button", { name: "返回项目首页" }).click();

  const deleteProject = page.getByRole("button", { name: "删除项目：产品反馈 · 示例项目", exact: true });
  await deleteProject.click();
  const projectDialog = page.getByRole("dialog", { name: "删除项目", exact: true });
  await expect(projectDialog).toContainText("确定删除「产品反馈 · 示例项目」吗？");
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
  await expect(row(page, 0).locator(".tag-chip")).toHaveText("正向");
  const deleteOtherTable = page.getByRole("button", { name: "删除表格：补充访谈.tsv", exact: true });
  const tableDialog = page.getByRole("dialog", { name: "删除表格", exact: true });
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

  await deleteOtherTable.click();
  await tableDialog.getByRole("button", { name: "删除", exact: true }).click();
  await expect(tableDialog).toHaveCount(0);
  await expect(page.locator(".project-table-open")).toHaveCount(1);
  await expect(page.locator(".file-title")).toContainText("用户反馈.csv");
  await expect(row(page, 0).locator(".tag-chip")).toHaveText("正向");
  await page.reload();
  await page.locator(".project-card-open").filter({ hasText: "产品反馈 · 示例项目" }).click();
  await expect(page.locator(".project-table-open")).toHaveCount(1);
  await expect(row(page, 0).locator(".tag-chip")).toHaveText("正向");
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
  await expect(page.locator(".project-card")).toHaveCount(1);
  await expect(page.locator(".project-card")).toContainText("保留项目");
});

test("discussion quotes cells, filtered ranges and tables with stable content and navigation", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const cell = (index: number, column: number) => row(page, index).locator(`td[data-column-index="${column}"]`);
  const message = (body: string) => page.locator(".discussion-message").filter({ has: page.getByText(body, { exact: true }) });
  await page.goto("/");
  await page.getByRole("button", { name: "示例项目", exact: true }).click();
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
  await page.locator(".project-card-open").first().click();
  await page.getByRole("button", { name: "讨论", exact: true }).click();
  await expect(page.locator(".discussion-message")).toHaveCount(3);
  await expect(message("核对两个单元格").locator(".reference-excerpt").first()).toContainText("新的导出功能很方便");
  await page.getByRole("button", { name: "删除表格：补充访谈.tsv", exact: true }).click();
  await page.getByRole("dialog", { name: "删除表格", exact: true }).getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "删除表格", exact: true })).not.toBeVisible();
  await expect(message("复核整张表").locator(".reference-chip")).toContainText("原内容已移除");
  await expect(message("复核整张表").locator(".reference-excerpt")).toContainText("用户希望多张表共用标注规范");
  await page.screenshot({ path: "test-results/discussion-content-references.png" });
  expect(errors).toEqual([]);
});
