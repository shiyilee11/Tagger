import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

const MAX_UNPACKED_BYTES = 256 * 1024 * 1024;

export function zipFiles(files: Array<{ name: string; content: string }>) {
  const entries: Record<string, Uint8Array> = Object.create(null);
  for (const file of files) {
    if (entries[file.name]) throw new Error(`ZIP 文件重名：${file.name}`);
    entries[file.name] = strToU8(file.content);
  }
  return zipSync(entries, { level: 6 });
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++)
    crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc >>> 0;
});

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

export function unzipFiles(input: Uint8Array) {
  // Validate the central directory before allocating decompressed content.
  const bytes = input.slice();
  const view = new DataView(bytes.buffer);
  let end = bytes.length - 22;
  while (
    end >= Math.max(0, bytes.length - 65557) &&
    view.getUint32(end, true) !== 0x06054b50
  )
    end--;
  if (end < 0 || end < bytes.length - 65557) throw new Error("ZIP 文件不完整");
  const count = view.getUint16(end + 10, true);
  if (count > 2048) throw new Error("ZIP 中的文件过多");
  let offset = view.getUint32(end + 16, true);
  let total = 0;
  const metadata = new Map<string, { size: number; crc: number }>();
  for (let index = 0; index < count; index++) {
    if (
      offset + 46 > bytes.length ||
      view.getUint32(offset, true) !== 0x02014b50
    )
      throw new Error("ZIP 目录损坏");
    const flags = view.getUint16(offset + 8, true);
    if (flags & 1) throw new Error("请先解密 ZIP 文件");
    const size = view.getUint32(offset + 24, true);
    total += size;
    if (total > MAX_UNPACKED_BYTES)
      throw new Error("ZIP 解压后超过 256 MB，请拆分项目");
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    if (offset + 46 + nameLength + extraLength + commentLength > bytes.length)
      throw new Error("ZIP 目录不完整");
    const rawName = bytes.subarray(offset + 46, offset + 46 + nameLength);
    let name: string;
    try {
      name = new TextDecoder("utf-8", { fatal: true }).decode(rawName);
      // Older Tagger ZIPs used UTF-8 names without setting the UTF-8 flag.
      view.setUint16(offset + 8, flags | 0x800, true);
      const localOffset = view.getUint32(offset + 42, true);
      if (localOffset + 30 > bytes.length) throw new Error("ZIP 文件头不完整");
      view.setUint16(
        localOffset + 6,
        view.getUint16(localOffset + 6, true) | 0x800,
        true,
      );
    } catch {
      throw new Error("ZIP 文件名不是有效的 UTF-8 编码");
    }
    if (
      name.startsWith("/") ||
      name.includes("\\") ||
      name.split("/").includes("..") ||
      /^[a-z]:/i.test(name)
    )
      throw new Error("ZIP 包含无效路径");
    if (metadata.has(name)) throw new Error(`ZIP 文件重名：${name}`);
    metadata.set(name, { size, crc: view.getUint32(offset + 16, true) });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  const unpacked = unzipSync(bytes, {
    filter: (file) => file.originalSize <= MAX_UNPACKED_BYTES,
  });
  const result: Array<{ name: string; content: string }> = [];
  for (const [name, content] of Object.entries(unpacked)) {
    const expected = metadata.get(name);
    if (
      !expected ||
      content.length !== expected.size ||
      crc32(content) !== expected.crc
    )
      throw new Error(`ZIP 校验失败：${name}`);
    if (!name.endsWith("/")) result.push({ name, content: strFromU8(content) });
  }
  if (!result.length) throw new Error("ZIP 中没有可导入的文件");
  return result;
}
