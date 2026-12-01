import Papa from "papaparse";
import type { ParsedData } from "./types";

function normalizeRows(rows: string[][], terminalNewline: boolean): ParsedData {
  // Papa Parse preserves a final empty record after a line terminator.
  if (
    terminalNewline &&
    rows.length > 1 &&
    rows[rows.length - 1].length === 1 &&
    rows[rows.length - 1][0] === ""
  )
    rows.pop();
  if (!rows.length) throw new Error("文件没有表头");
  const headers = rows[0].map(
    (header, index) => header.trim() || `Column ${index + 1}`,
  );
  const duplicates = headers.filter(
    (header, index) => headers.indexOf(header) !== index,
  );
  if (duplicates.length)
    throw new Error(
      `表头重名：${[...new Set(duplicates)].join("、")}。请先为每列设置不同名称。`,
    );
  const dataRows = rows.slice(1);
  const invalid = dataRows.findIndex((row) => row.length !== headers.length);
  if (invalid !== -1)
    throw new Error(
      `第 ${invalid + 2} 行有 ${dataRows[invalid].length} 个字段，表头有 ${headers.length} 列。请检查分隔符和引号。`,
    );
  return {
    headers,
    rows: dataRows,
    rowCount: dataRows.length,
    columnCount: headers.length,
  };
}

function checkErrors(errors: Papa.ParseError[]) {
  if (errors.length) throw new Error(`CSV 格式错误：${errors[0].message}`);
}

export function parseDelimited(text: string, delimiter: string): ParsedData {
  const result = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), {
    delimiter,
    skipEmptyLines: false,
  });
  checkErrors(result.errors);
  return normalizeRows(result.data, /[\r\n]$/.test(text));
}

export async function parseDelimitedFile(
  file: File,
  delimiter: string,
  onProgress?: (progress: number) => void,
): Promise<ParsedData> {
  onProgress?.(0);
  if (
    typeof FileReader === "undefined" &&
    typeof (globalThis as any).FileReaderSync === "undefined"
  ) {
    const result = parseDelimited(await file.text(), delimiter);
    onProgress?.(100);
    return result;
  }
  const terminalNewline = /[\r\n]$/.test(await file.slice(-2).text());
  return new Promise((resolve, reject) => {
    const rows: string[][] = [];
    let failed = false;
    Papa.parse<string[]>(file, {
      delimiter,
      chunkSize: 512 * 1024,
      chunk(result, parser) {
        try {
          checkErrors(result.errors);
          for (const row of result.data) rows.push(row);
          onProgress?.(
            Math.min(
              99,
              Math.round((result.meta.cursor / Math.max(file.size, 1)) * 100),
            ),
          );
        } catch (error) {
          failed = true;
          parser.abort();
          reject(error);
        }
      },
      complete() {
        if (failed) return;
        try {
          const data = normalizeRows(rows, terminalNewline);
          onProgress?.(100);
          resolve(data);
        } catch (error) {
          reject(error);
        }
      },
      error: reject,
    });
  });
}
