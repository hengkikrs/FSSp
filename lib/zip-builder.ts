export interface ZipFileEntry {
  name: string;
  content: string | Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isPureAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x7f) return false;
  }
  return true;
}

function normalizeWindowsScriptLineEndings(name: string, content: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.bat') || lower.endsWith('.cmd') || lower.endsWith('.ps1')) {
    return content.replace(/\r?\n/g, '\r\n');
  }
  return content;
}

interface NormalizedRecord {
  name: string;
  data: Uint8Array;
  isDir: boolean;
}

/**
 * Builds a strict, Windows Explorer / WinRAR / 7-Zip / PowerShell Expand-Archive
 * compatible PKZIP (STORE / method 0) archive in memory with explicit directory
 * entries and MS-DOS external attributes.
 */
export function buildZipArchive(entries: ZipFileEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const dirSet = new Set<string>();
  const fileRecords: NormalizedRecord[] = [];

  for (const entry of entries) {
    const cleanName = entry.name
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
      .replace(/\/{2,}/g, '/');

    if (!cleanName || cleanName.endsWith('/')) continue;

    // Collect every parent directory so Windows Explorer always sees clean folder nodes
    const segments = cleanName.split('/');
    for (let i = 1; i < segments.length; i++) {
      dirSet.add(`${segments.slice(0, i).join('/')}/`);
    }

    const dataBytes =
      typeof entry.content === 'string'
        ? encoder.encode(normalizeWindowsScriptLineEndings(cleanName, entry.content))
        : entry.content;

    fileRecords.push({
      name: cleanName,
      data: dataBytes,
      isDir: false,
    });
  }

  const orderedRecords: NormalizedRecord[] = [
    ...Array.from(dirSet)
      .sort()
      .map((dirName) => ({
        name: dirName,
        data: new Uint8Array(0),
        isDir: true,
      })),
    ...fileRecords,
  ];

  // Valid MS-DOS timestamp: 2026-12-04 12:00:00
  const dosTime = 0x6000;
  const dosDate = ((2026 - 1980) << 9) | (12 << 5) | 4;

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const record of orderedRecords) {
    const nameBytes = encoder.encode(record.name);
    const dataBytes = record.data;
    const checksum = record.isDir ? 0 : crc32(dataBytes);
    const size = dataBytes.length;
    const flags = isPureAscii(record.name) ? 0x0000 : 0x0800;
    // MS-DOS external attributes: 0x10 = Directory, 0x20 = Regular archive file
    const externalAttr = record.isDir ? 0x00000010 : 0x00000020;

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature (PK\x03\x04)
    lv.setUint16(4, 20, true); // Version needed to extract (2.0)
    lv.setUint16(6, flags, true); // General purpose bit flag
    lv.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lv.setUint16(10, dosTime, true); // Last mod file time
    lv.setUint16(12, dosDate, true); // Last mod file date
    lv.setUint32(14, checksum, true); // CRC-32
    lv.setUint32(18, size, true); // Compressed size
    lv.setUint32(22, size, true); // Uncompressed size
    lv.setUint16(26, nameBytes.length, true); // File name length
    lv.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader);
    if (size > 0) {
      localParts.push(dataBytes);
    }

    // Central directory header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature (PK\x01\x02)
    cv.setUint16(4, 20, true); // Version made by: MS-DOS (0x00) + 2.0 (20)
    cv.setUint16(6, 20, true); // Version needed to extract (2.0)
    cv.setUint16(8, flags, true); // General purpose bit flag
    cv.setUint16(10, 0, true); // Compression method: 0 (STORE)
    cv.setUint16(12, dosTime, true); // Last mod file time
    cv.setUint16(14, dosDate, true); // Last mod file date
    cv.setUint32(16, checksum, true); // CRC-32
    cv.setUint32(20, size, true); // Compressed size
    cv.setUint32(24, size, true); // Uncompressed size
    cv.setUint16(28, nameBytes.length, true); // File name length
    cv.setUint16(30, 0, true); // Extra field length
    cv.setUint16(32, 0, true); // File comment length
    cv.setUint16(34, 0, true); // Disk number start
    cv.setUint16(36, 0, true); // Internal file attributes
    cv.setUint32(38, externalAttr, true); // External file attributes (MS-DOS)
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + size;
  }

  const centralDirSize = centralParts.reduce((acc, p) => acc + p.length, 0);

  // End of central directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // EOCD signature (PK\x05\x06)
  ev.setUint16(4, 0, true); // Number of this disk
  ev.setUint16(6, 0, true); // Disk where central directory starts
  ev.setUint16(8, orderedRecords.length, true); // Total entries on this disk
  ev.setUint16(10, orderedRecords.length, true); // Total entries
  ev.setUint32(12, centralDirSize, true); // Size of central directory
  ev.setUint32(16, offset, true); // Offset of start of central directory
  ev.setUint16(20, 0, true); // Comment length

  const totalLength = offset + centralDirSize + eocd.length;
  const output = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  output.set(eocd, cursor);

  return output;
}

/**
 * Verifies a byte array begins with a PKZIP local header signature (PK\x03\x04)
 * and ends with a valid End of Central Directory signature (PK\x05\x06).
 */
export function isValidZipBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 22) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== 0x04034b50) return false;

  // Locate EOCD signature within last 22 bytes (we emit zero comment)
  const eocdOffset = bytes.byteLength - 22;
  const eocdSig = view.getUint32(eocdOffset, true);
  return eocdSig === 0x06054b50;
}
