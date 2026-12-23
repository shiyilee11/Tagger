import { describe, expect, it } from "vitest";
import { parseDelimited, parseDelimitedFile } from "./csvParser";
import {
  TAG_TEMPLATE,
  createArchiveBundle,
  findTagEntry,
  makeEmptyAnnotations,
  makeEmptyFilters,
  makeEmptyLayout,
  mergeAnnotations,
  parseTagExportContent,
  readStoredZipBytes,
  serializeTagsExport,
  serializeDelimited,
} from "./editorModel";
import { visibleSelection, moveVisible } from "./selection";
import { unzipFiles, zipFiles } from "./zip";

describe("CSV import integrity", () => {
  it.each([",", "\t"])("round-trips single-column empty records with delimiter %j", delimiter => {
    for (const rows of [[[""]], [["text"], [""], [""]], [[""], ["line\n\"quoted\""], [""]]]) {
      const data = { headers: ["内容"], rows, rowCount: rows.length, columnCount: 1 };
      expect(parseDelimited(serializeDelimited(data, delimiter), delimiter)).toEqual(data);
    }
  });
  it("preserves quoted newlines, escaped quotes, BOM and trailing empty fields", () => {
    const parsed = parseDelimited(
      '\uFEFFid,text,extra\r\n1,"line one\n""quoted""",\r\n',
      ",",
    );
    expect(parsed.rows).toEqual([["1", 'line one\n"quoted"', ""]]);
  });
  it("rejects malformed rows and ambiguous headers instead of discarding data", () => {
    expect(() => parseDelimited("id,text\n1,abc,EXTRA", ",")).toThrow(
      "第 2 行",
    );
    expect(() => parseDelimited("id,text,text\n1,a,b", ",")).toThrow(
      "表头重名",
    );
    expect(() => parseDelimited('text\n"unclosed', ",")).toThrow(
      "CSV 格式错误",
    );
  });
  it("can read a file with quoted data around a chunk boundary", async () => {
    const text = 'text\n"' + "x".repeat(512 * 1024 - 8) + '""quoted"""\n';
    const file = new File([text], "example.csv");
    const parsed = await parseDelimitedFile(file, ",");
    expect(parsed.rows[0][0]).toBe("x".repeat(512 * 1024 - 8) + '"quoted"');
  });
});

describe("filtered selection", () => {
  it("uses visible records and columns even when hidden indexes lie between them", () => {
    expect(
      visibleSelection(
        { startRow: 0, endRow: 2, startCol: 0, endCol: 2 },
        [0, 2],
        [0, 2],
      ),
    ).toEqual({ rows: [0, 2], columns: [0, 2] });
    expect(moveVisible(0, 1, [0, 2])).toBe(2);
  });
  it("follows displayed order and never selects a stale hidden anchor", () => {
    expect(
      visibleSelection(
        { startRow: 4, endRow: 2, startCol: 0, endCol: 0 },
        [4, 0, 2],
        [0],
      ).rows,
    ).toEqual([4, 0, 2]);
    expect(
      visibleSelection(
        { startRow: 1, endRow: 2, startCol: 0, endCol: 0 },
        [0, 2],
        [0],
      ).rows,
    ).toEqual([]);
  });
});

describe("tag and project exchange", () => {
  const data = parseDelimited("id,text\n1,hello", ",");
  const tags = {
    keep: { name: "keep", definition: "保留", color: "#2457ff", shortcut: "1" },
  };
  it("imports definitions without erasing labels, including old templates with empty annotations", () => {
    expect(parseTagExportContent(TAG_TEMPLATE).hasAnnotations).toBe(false);
    const old = makeEmptyAnnotations();
    old.rows["row-0"] = ["keep"];
    expect(
      mergeAnnotations(old, makeEmptyAnnotations(), data, tags).rows,
    ).toEqual(old.rows);
    const invalid = makeEmptyAnnotations();
    invalid.rows["row-9"] = ["keep"];
    expect(() => mergeAnnotations(old, invalid, data, tags)).toThrow(
      "标注行不存在",
    );
  });
  it("restores compressed ZIPs with Unicode and duplicate basenames in different directories", () => {
    const entries = readStoredZipBytes(
      zipFiles([
        { name: "01-样例/sample.csv", content: "id\n1" },
        { name: "01-样例/sample.tags.json", content: "alpha" },
        { name: "02-样例/sample.csv", content: "id\n2" },
        { name: "02-样例/sample.tags.json", content: "beta" },
      ]),
    );
    expect(findTagEntry(entries, "01-样例/sample.csv")?.content).toBe("alpha");
    expect(findTagEntry(entries, "02-样例/sample.csv")?.content).toBe("beta");
    expect(() => unzipFiles(new Uint8Array([1, 2, 3]))).toThrow();
  });
  it("preserves the same layout in standalone and ZIP tag exports", async () => {
    const layout = {
      ...makeEmptyLayout(),
      baseRowHeight: 65,
      baseFontSize: 18,
    };
    const annotations = makeEmptyAnnotations();
    const standalone = JSON.parse(
      serializeTagsExport("test.csv", ",", tags, annotations, layout),
    );
    const zip = createArchiveBundle([
      {
        fileName: "test.csv",
        filePath: null,
        delimiter: ",",
        data,
        tags,
        annotations,
        layout,
        filters: makeEmptyFilters(),
        updatedAt: 0,
      },
    ]);
    const entries = readStoredZipBytes(new Uint8Array(await zip.arrayBuffer()));
    const restored = JSON.parse(
      entries.find((entry) => entry.name.endsWith(".tags.json"))!.content,
    );
    expect(restored.layout).toEqual(standalone.layout);
    expect(restored.layout.baseRowHeight).toBe(65);
  });
});
