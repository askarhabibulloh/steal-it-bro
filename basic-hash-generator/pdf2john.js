/* Pure-JS PDF hash extractor ($pdf$...) compatible with John the Ripper & Hashcat.
 * Replaces the WASM pdf2john for .pdf files because the WASM build mishandles
 * PDF literal string delimiters '(' / ')' and escape sequences in /U, /O, /UE, /OE.
 */
(function (root) {
  "use strict";

  function isWhitespace(b) {
    return (
      b === 0x00 ||
      b === 0x09 ||
      b === 0x0a ||
      b === 0x0c ||
      b === 0x0d ||
      b === 0x20
    );
  }

  function isDelimiter(b) {
    return (
      b === 0x28 || // (
      b === 0x29 || // )
      b === 0x3c || // <
      b === 0x3e || // >
      b === 0x5b || // [
      b === 0x5d || // ]
      b === 0x7b || // {
      b === 0x7d || // }
      b === 0x2f || // /
      b === 0x25    // %
    );
  }

  function bytesToAscii(bytes, start, end) {
    let s = "";
    for (let i = start; i < end; i++) {
      s += String.fromCharCode(bytes[i]);
    }
    return s;
  }

  function bytesToHex(bytes) {
    let hex = "";
    for (let i = 0; i < bytes.length; i++) {
      const h = bytes[i].toString(16);
      hex += h.length === 1 ? "0" + h : h;
    }
    return hex;
  }

  function skipWsAndComments(bytes, pos, end) {
    while (pos < end) {
      const b = bytes[pos];
      if (isWhitespace(b)) {
        pos++;
      } else if (b === 0x25) {
        // '%' comment until CR or LF
        while (pos < end && bytes[pos] !== 0x0a && bytes[pos] !== 0x0d) {
          pos++;
        }
      } else {
        break;
      }
    }
    return pos;
  }

  function parseLiteralString(bytes, pos, end) {
    // bytes[pos] === 0x28 ('(')
    pos++;
    const out = [];
    let depth = 1;
    while (pos < end && depth > 0) {
      const b = bytes[pos++];
      if (b === 0x28) {
        depth++;
        out.push(b);
      } else if (b === 0x29) {
        depth--;
        if (depth > 0) out.push(b);
      } else if (b === 0x5c) {
        // Backslash escape
        if (pos >= end) break;
        const next = bytes[pos++];
        if (next === 0x6e) out.push(0x0a); // \n
        else if (next === 0x72) out.push(0x0d); // \r
        else if (next === 0x74) out.push(0x09); // \t
        else if (next === 0x62) out.push(0x08); // \b
        else if (next === 0x66) out.push(0x0c); // \f
        else if (next === 0x28) out.push(0x28); // \(
        else if (next === 0x29) out.push(0x29); // \)
        else if (next === 0x5c) out.push(0x5c); // \\
        else if (next === 0x0d) {
          // Line continuation: \r or \r\n
          if (pos < end && bytes[pos] === 0x0a) pos++;
        } else if (next === 0x0a) {
          // Line continuation: \n
        } else if (next >= 0x30 && next <= 0x37) {
          // Octal \ddd (1 to 3 digits)
          let oct = String.fromCharCode(next);
          if (pos < end && bytes[pos] >= 0x30 && bytes[pos] <= 0x37) {
            oct += String.fromCharCode(bytes[pos++]);
            if (pos < end && bytes[pos] >= 0x30 && bytes[pos] <= 0x37) {
              oct += String.fromCharCode(bytes[pos++]);
            }
          }
          out.push(parseInt(oct, 8) & 0xff);
        } else {
          out.push(next);
        }
      } else {
        out.push(b);
      }
    }
    return { value: new Uint8Array(out), nextPos: pos };
  }

  function parseHexString(bytes, pos, end) {
    // bytes[pos] === 0x3c ('<')
    pos++;
    let hex = "";
    while (pos < end) {
      const b = bytes[pos++];
      if (b === 0x3e) break; // '>'
      if (isWhitespace(b)) continue;
      hex += String.fromCharCode(b);
    }
    if (hex.length % 2 === 1) hex += "0";
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0;
    }
    return { value: out, nextPos: pos };
  }

  function parseName(bytes, pos, end) {
    // bytes[pos] === 0x2f ('/')
    pos++;
    let name = "";
    while (pos < end) {
      const b = bytes[pos];
      if (isWhitespace(b) || isDelimiter(b)) break;
      if (b === 0x23 && pos + 2 < end) {
        const hex = bytesToAscii(bytes, pos + 1, pos + 3);
        const code = parseInt(hex, 16);
        if (!Number.isNaN(code)) {
          name += String.fromCharCode(code);
          pos += 3;
          continue;
        }
      }
      name += String.fromCharCode(b);
      pos++;
    }
    return { value: name, nextPos: pos };
  }

  function parseValue(bytes, pos, end) {
    pos = skipWsAndComments(bytes, pos, end);
    if (pos >= end) return { value: undefined, nextPos: pos };

    const b = bytes[pos];
    if (b === 0x3c && pos + 1 < end && bytes[pos + 1] === 0x3c) {
      return parseDict(bytes, pos, end);
    }
    if (b === 0x3c) {
      return parseHexString(bytes, pos, end);
    }
    if (b === 0x28) {
      return parseLiteralString(bytes, pos, end);
    }
    if (b === 0x5b) {
      // Array [...]
      pos++;
      const arr = [];
      while (pos < end) {
        pos = skipWsAndComments(bytes, pos, end);
        if (pos >= end || bytes[pos] === 0x5d) {
          pos++;
          break;
        }
        const item = parseValue(bytes, pos, end);
        if (item.nextPos <= pos) break;
        arr.push(item.value);
        pos = item.nextPos;
      }
      // Collapse indirect references inside arrays: [ N M R ... ]
      const collapsed = [];
      for (let i = 0; i < arr.length; i++) {
        if (
          i + 2 < arr.length &&
          typeof arr[i] === "number" &&
          typeof arr[i + 1] === "number" &&
          arr[i + 2] &&
          arr[i + 2].__keyword === "R"
        ) {
          collapsed.push({ __ref: true, obj: arr[i], gen: arr[i + 1] });
          i += 2;
        } else {
          collapsed.push(arr[i]);
        }
      }
      return { value: collapsed, nextPos: pos };
    }
    if (b === 0x2f) {
      const n = parseName(bytes, pos, end);
      return { value: { __name: n.value }, nextPos: n.nextPos };
    }

    // Scalar token (number, boolean, null, keyword)
    const start = pos;
    while (pos < end && !isWhitespace(bytes[pos]) && !isDelimiter(bytes[pos])) {
      pos++;
    }
    const tok = bytesToAscii(bytes, start, pos);
    if (tok === "true") return { value: true, nextPos: pos };
    if (tok === "false") return { value: false, nextPos: pos };
    if (tok === "null") return { value: null, nextPos: pos };
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(tok)) {
      return { value: Number(tok), nextPos: pos };
    }
    return { value: { __keyword: tok }, nextPos: pos };
  }

  function parseDict(bytes, pos, end) {
    // Expect '<<'
    pos = skipWsAndComments(bytes, pos, end);
    if (pos + 1 >= end || bytes[pos] !== 0x3c || bytes[pos + 1] !== 0x3c) {
      return { value: null, nextPos: pos };
    }
    pos += 2;
    const dict = Object.create(null);
    while (pos < end) {
      pos = skipWsAndComments(bytes, pos, end);
      if (pos + 1 < end && bytes[pos] === 0x3e && bytes[pos + 1] === 0x3e) {
        pos += 2;
        break;
      }
      if (pos >= end) break;
      if (bytes[pos] !== 0x2f) {
        // Unexpected token; advance to avoid infinite loop
        pos++;
        continue;
      }
      const keyRes = parseName(bytes, pos, end);
      const key = keyRes.value;
      pos = keyRes.nextPos;

      const v1 = parseValue(bytes, pos, end);
      pos = v1.nextPos;

      // Check for indirect reference: N M R
      if (typeof v1.value === "number") {
        const saved = pos;
        const v2 = parseValue(bytes, pos, end);
        if (typeof v2.value === "number") {
          const v3 = parseValue(bytes, v2.nextPos, end);
          if (v3.value && v3.value.__keyword === "R") {
            dict[key] = { __ref: true, obj: v1.value, gen: v2.value };
            pos = v3.nextPos;
            continue;
          }
        }
        pos = saved;
      }
      dict[key] = v1.value;
    }
    return { value: dict, nextPos: pos };
  }

  function findAllKeywordPositions(bytes, keyword) {
    const kBytes = [];
    for (let i = 0; i < keyword.length; i++) kBytes.push(keyword.charCodeAt(i));
    const positions = [];
    const kLen = kBytes.length;
    const startsWithSlash = keyword.charCodeAt(0) === 0x2f;
    outer: for (let i = 0; i <= bytes.length - kLen; i++) {
      for (let j = 0; j < kLen; j++) {
        if (bytes[i + j] !== kBytes[j]) continue outer;
      }
      const before = i === 0 ? 0x20 : bytes[i - 1];
      const after = i + kLen >= bytes.length ? 0x20 : bytes[i + kLen];
      if (
        (startsWithSlash || isWhitespace(before) || isDelimiter(before)) &&
        (isWhitespace(after) || isDelimiter(after))
      ) {
        positions.push(i);
      }
    }
    return positions;
  }

  function findObjectDict(bytes, objNum, genNum) {
    const header = `${objNum} ${genNum} obj`;
    const hBytes = [];
    for (let i = 0; i < header.length; i++) hBytes.push(header.charCodeAt(i));
    let lastMatch = -1;

    // Also allow arbitrary whitespace between objNum, genNum, and "obj"
    const objStr = String(objNum);
    const genStr = String(genNum);
    const firstByte = objStr.charCodeAt(0);

    for (let i = 0; i < bytes.length - 6; i++) {
      if (bytes[i] !== firstByte) continue;
      if (i > 0 && !isWhitespace(bytes[i - 1]) && !isDelimiter(bytes[i - 1])) {
        continue;
      }
      let p = i;
      let match = true;
      for (let j = 0; j < objStr.length; j++) {
        if (bytes[p++] !== objStr.charCodeAt(j)) {
          match = false;
          break;
        }
      }
      if (!match || p >= bytes.length || !isWhitespace(bytes[p])) continue;
      while (p < bytes.length && isWhitespace(bytes[p])) p++;
      for (let j = 0; j < genStr.length; j++) {
        if (p >= bytes.length || bytes[p++] !== genStr.charCodeAt(j)) {
          match = false;
          break;
        }
      }
      if (!match || p >= bytes.length || !isWhitespace(bytes[p])) continue;
      while (p < bytes.length && isWhitespace(bytes[p])) p++;
      if (
        p + 3 <= bytes.length &&
        bytes[p] === 0x6f &&
        bytes[p + 1] === 0x62 &&
        bytes[p + 2] === 0x6a &&
        (p + 3 >= bytes.length ||
          isWhitespace(bytes[p + 3]) ||
          isDelimiter(bytes[p + 3]))
      ) {
        lastMatch = p + 3;
      }
    }

    if (lastMatch < 0) return null;
    const res = parseValue(bytes, lastMatch, bytes.length);
    return res.value;
  }

  function resolveValue(bytes, val) {
    if (val && val.__ref) {
      return findObjectDict(bytes, val.obj, val.gen);
    }
    return val;
  }

  function findEnclosingDict(bytes, pos) {
    let depth = 0;
    let foundStart = -1;
    for (let p = pos; p >= 1; p--) {
      if (bytes[p - 1] === 0x3e && bytes[p] === 0x3e) {
        depth++;
        p--;
      } else if (bytes[p - 1] === 0x3c && bytes[p] === 0x3c) {
        if (depth === 0) {
          foundStart = p - 1;
          break;
        }
        depth--;
        p--;
      }
    }
    if (foundStart < 0) return null;
    const res = parseDict(bytes, foundStart, bytes.length);
    return res.value;
  }

  function parseXrefSectionDict(bytes, offset) {
    if (offset < 0 || offset >= bytes.length) return null;
    let pos = skipWsAndComments(bytes, offset, bytes.length);
    // Classic xref table: starts with "xref"
    if (
      pos + 4 <= bytes.length &&
      bytesToAscii(bytes, pos, pos + 4) === "xref" &&
      (pos + 4 >= bytes.length || isWhitespace(bytes[pos + 4]))
    ) {
      // Find next "trailer" keyword after xref
      const tail = findAllKeywordPositions(bytes.subarray(pos), "trailer");
      if (tail.length > 0) {
        const res = parseDict(bytes, pos + tail[0] + 7, bytes.length);
        return res.value;
      }
      return null;
    }
    // XRef stream: "<obj> <gen> obj << ... >>"
    const v1 = parseValue(bytes, pos, bytes.length);
    if (typeof v1.value === "number") {
      const v2 = parseValue(bytes, v1.nextPos, bytes.length);
      if (typeof v2.value === "number") {
        const v3 = parseValue(bytes, v2.nextPos, bytes.length);
        if (v3.value && v3.value.__keyword === "obj") {
          const dictRes = parseValue(bytes, v3.nextPos, bytes.length);
          if (dictRes.value && typeof dictRes.value === "object") {
            return dictRes.value;
          }
        }
      }
    }
    return null;
  }

  function findTrailerInfo(bytes) {
    let encryptRef = null;
    let idVal = null;

    // 1. Follow startxref -> trailer / XRef stream (+ /Prev chain)
    const tailStart = Math.max(0, bytes.length - 2048);
    const tailPositions = findAllKeywordPositions(
      bytes.subarray(tailStart),
      "startxref",
    );
    if (tailPositions.length > 0) {
      const sxPos = tailStart + tailPositions[tailPositions.length - 1] + 9;
      const offsetVal = parseValue(bytes, sxPos, bytes.length);
      let offset = typeof offsetVal.value === "number" ? offsetVal.value : -1;
      const visited = new Set();
      while (offset >= 0 && !visited.has(offset) && visited.size < 32) {
        visited.add(offset);
        const dict = parseXrefSectionDict(bytes, offset);
        if (!dict) break;
        if (!encryptRef && dict.Encrypt !== undefined) encryptRef = dict.Encrypt;
        if (!idVal && dict.ID !== undefined) idVal = dict.ID;
        if (encryptRef && idVal) return { encryptRef, idVal };
        offset = typeof dict.Prev === "number" ? dict.Prev : -1;
      }
    }

    // 2. Fallback: scan classic 'trailer << ... >>' from last to first
    const trailerPositions = findAllKeywordPositions(bytes, "trailer");
    for (let i = trailerPositions.length - 1; i >= 0; i--) {
      const res = parseDict(bytes, trailerPositions[i] + 7, bytes.length);
      const dict = res.value;
      if (!dict) continue;
      if (!encryptRef && dict.Encrypt !== undefined) encryptRef = dict.Encrypt;
      if (!idVal && dict.ID !== undefined) idVal = dict.ID;
      if (encryptRef && idVal) return { encryptRef, idVal };
    }

    // 3. Fallback: scan /XRef stream dictionaries (PDF 1.5+)
    const xrefPositions = findAllKeywordPositions(bytes, "/XRef");
    for (let i = xrefPositions.length - 1; i >= 0; i--) {
      const dict = findEnclosingDict(bytes, xrefPositions[i]);
      if (!dict) continue;
      if (dict.Type && dict.Type.__name === "XRef") {
        if (!encryptRef && dict.Encrypt !== undefined) {
          encryptRef = dict.Encrypt;
        }
        if (!idVal && dict.ID !== undefined) idVal = dict.ID;
        if (encryptRef && idVal) return { encryptRef, idVal };
      }
    }

    // 4. Fallback: scan for /Encrypt directly
    if (!encryptRef) {
      const encPositions = findAllKeywordPositions(bytes, "/Encrypt");
      for (let i = encPositions.length - 1; i >= 0; i--) {
        const dict = findEnclosingDict(bytes, encPositions[i]);
        if (dict && dict.Encrypt !== undefined) {
          encryptRef = dict.Encrypt;
          if (!idVal && dict.ID !== undefined) idVal = dict.ID;
          break;
        }
      }
    }

    return { encryptRef, idVal };
  }

  function extractPdfHash(buffer, fileName) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

    // Check %PDF- header within first 1024 bytes
    const headerLimit = Math.min(bytes.length, 1024);
    const headerStr = bytesToAscii(bytes, 0, headerLimit);
    if (headerStr.indexOf("%PDF-") < 0) {
      throw new Error("This file is not a valid PDF document.");
    }

    const { encryptRef, idVal } = findTrailerInfo(bytes);
    if (!encryptRef) {
      throw new Error("No encrypted content was found in this file.");
    }

    const encryptDict = resolveValue(bytes, encryptRef);
    if (!encryptDict || typeof encryptDict !== "object") {
      throw new Error("Could not locate the PDF /Encrypt dictionary.");
    }

    const filterName =
      encryptDict.Filter && encryptDict.Filter.__name
        ? encryptDict.Filter.__name
        : "Standard";
    if (filterName !== "Standard") {
      throw new Error(
        `Unsupported PDF security handler: /${filterName} (only /Standard is supported).`,
      );
    }

    const V = typeof encryptDict.V === "number" ? encryptDict.V : 0;
    const R = typeof encryptDict.R === "number" ? encryptDict.R : 0;
    if (!V || !R) {
      throw new Error("Invalid or unsupported PDF encryption version (/V or /R).");
    }

    let lengthBits = encryptDict.Length;
    if (typeof lengthBits !== "number") {
      if (V === 1) lengthBits = 40;
      else if (V === 5) lengthBits = 256;
      else lengthBits = 128;
    }

    const P = typeof encryptDict.P === "number" ? encryptDict.P : 0;
    const encryptMetadata = encryptDict.EncryptMetadata === false ? 0 : 1;

    // Document ID
    let idBytes = new Uint8Array(0);
    const resolvedId = resolveValue(bytes, idVal);
    if (Array.isArray(resolvedId) && resolvedId.length > 0) {
      const firstId = resolveValue(bytes, resolvedId[0]);
      if (firstId instanceof Uint8Array) idBytes = firstId;
    }

    const uVal = resolveValue(bytes, encryptDict.U);
    const oVal = resolveValue(bytes, encryptDict.O);
    if (!(uVal instanceof Uint8Array) || !(oVal instanceof Uint8Array)) {
      throw new Error("Missing /U or /O entry in PDF /Encrypt dictionary.");
    }

    const parts = [
      `$pdf$${V}`,
      R,
      lengthBits,
      P,
      encryptMetadata,
      idBytes.length,
      bytesToHex(idBytes),
    ];

    if (R >= 5) {
      const uSlice = uVal.length > 48 ? uVal.slice(0, 48) : uVal;
      const oSlice = oVal.length > 48 ? oVal.slice(0, 48) : oVal;
      const ueVal = resolveValue(bytes, encryptDict.UE);
      const oeVal = resolveValue(bytes, encryptDict.OE);
      if (!(ueVal instanceof Uint8Array) || !(oeVal instanceof Uint8Array)) {
        throw new Error("Missing /UE or /OE entry for AES-256 PDF.");
      }
      const ueSlice = ueVal.length > 32 ? ueVal.slice(0, 32) : ueVal;
      const oeSlice = oeVal.length > 32 ? oeVal.slice(0, 32) : oeVal;

      parts.push(
        uSlice.length,
        bytesToHex(uSlice),
        oSlice.length,
        bytesToHex(oSlice),
        oeSlice.length,
        bytesToHex(oeSlice),
        ueSlice.length,
        bytesToHex(ueSlice),
      );
    } else {
      const uSlice = uVal.length > 32 ? uVal.slice(0, 32) : uVal;
      const oSlice = oVal.length > 32 ? oVal.slice(0, 32) : oVal;
      parts.push(
        uSlice.length,
        bytesToHex(uSlice),
        oSlice.length,
        bytesToHex(oSlice),
      );
    }

    return `${fileName || "document.pdf"}:${parts.join("*")}`;
  }

  root.extractPdfHash = extractPdfHash;
})(typeof self !== "undefined" ? self : globalThis);
