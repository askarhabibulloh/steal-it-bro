/* Worker: run a John the Ripper "*2john" extractor from the WASM build.
 * One worker per file. The extractor is chosen from the file extension via
 * Module.detectTool(), or forced by the caller with `tool`.
 */
"use strict";

const ASSET_BASE = new URL("./assets/", self.location.href).href;

const SUPPORTED_TOOLS = [
  "7z2john",
  "rar2john",
  "zip2john",
  "dmg2john",
  "pdf2john",
  "office2john",
];

function friendlyError(errLines) {
  const s = errLines.join("\n");
  if (/No such file|not found/i.test(s)) {
    return "The extractor could not open this file.";
  }
  if (
    /not encrypted|Did not find a valid encrypted candidate|no password/i.test(
      s,
    )
  ) {
    return "No encrypted content was found in this file.";
  }
  if (/Too old .* version|unsupported version/i.test(s)) {
    return "This file version is too old or not supported by the extractor.";
  }
  if (/Solid, can't handle/i.test(s)) {
    return "Solid archives are not supported by this extractor.";
  }
  if (/UsePswCheck is OFF/i.test(s)) {
    return "This archive has no password check and cannot be extracted.";
  }
  if (/not a .* file|Invalid|corrupt|bad magic/i.test(s)) {
    return "This file is not a valid archive of the selected type.";
  }
  return s.trim() || "Failed to extract a hash from this file.";
}

self.onmessage = async (e) => {
  const { file, tool: forcedTool } = e.data || {};
  const out = [];
  const err = [];

  if (!file) {
    self.postMessage({
      type: "error",
      code: "NO_FILE",
      message: "No file was provided.",
      detail: "",
    });
    return;
  }

  const isPdf =
    forcedTool === "pdf2john" ||
    (!forcedTool && String(file.name).toLowerCase().endsWith(".pdf"));

  if (isPdf) {
    try {
      importScripts(new URL("./pdf2john.js", self.location.href).href);
      const buf = await file.arrayBuffer();
      const line = self.extractPdfHash(buf, file.name);
      self.postMessage({
        type: "result",
        lines: [line],
        tool: "pdf2john",
        bytes: file.size,
        detail: "",
      });
    } catch (ex) {
      const msg = ex && ex.message ? ex.message : String(ex);
      self.postMessage({
        type: "error",
        code: "NO_HASH",
        message: msg,
        detail: ex && ex.stack ? ex.stack : msg,
      });
    }
    return;
  }

  try {
    importScripts(ASSET_BASE + "jtr.js");
  } catch (ex) {
    self.postMessage({
      type: "error",
      code: "ASSETS_MISSING",
      message: "WASM assets are missing from the assets/ folder.",
      detail: String(ex),
    });
    return;
  }

  try {
    const probe = await JohnTheRipper({
      thisProgram: "/john/zip2john",
      noInitialRun: true,
      locateFile: (f) => ASSET_BASE + f,
    });

    const tool = forcedTool || probe.detectTool(file.name);
    if (SUPPORTED_TOOLS.indexOf(tool) === -1) {
      self.postMessage({
        type: "error",
        code: "UNSUPPORTED",
        message: "Unsupported file type for hash extraction.",
        detail: "No extractor available for " + file.name,
      });
      return;
    }

    // Fresh module per command: JtR CLI tools keep global state.
    const mod = await JohnTheRipper({
      thisProgram: "/john/" + tool,
      noInitialRun: true,
      locateFile: (f) => ASSET_BASE + f,
      print: (s) => out.push(s),
      printErr: (s) => err.push(s),
    });

    const vpath = mod.mountArchive(file, "/in");
    let code = 0;
    try {
      code = mod.callMain([vpath]);
    } catch (ex) {
      err.push("THROW " + (ex && ex.message ? ex.message : ex));
    }

    const lines = out
      .map((l) => String(l).trim())
      .filter((l) => l.indexOf("$") >= 0)
      .filter((l, i, a) => a.indexOf(l) === i);

    if (lines.length === 0) {
      self.postMessage({
        type: "error",
        code: "NO_HASH",
        message: friendlyError(err),
        detail: err.join("\n"),
        exitCode: code,
      });
      return;
    }

    self.postMessage({
      type: "result",
      lines,
      tool,
      bytes: file.size,
      detail: err.join("\n"),
    });
  } catch (ex) {
    self.postMessage({
      type: "error",
      code: "WASM_ERROR",
      message: "An error occurred while running the extractor.",
      detail: ex && ex.stack ? ex.stack : String(ex),
    });
  }
};
