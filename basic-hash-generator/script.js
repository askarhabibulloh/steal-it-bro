(function () {
  "use strict";

  const THEME_STORAGE_KEY = "hash-generator-theme";
  const MODE_STORAGE_KEY = "hash-generator-mode";
  const LARGE_FILE_THRESHOLD = 50 * 1024 * 1024;
  const MAX_RANDOM_LENGTH = 256;
  const RANDOM_CHARSET =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const ALGORITHMS = [
    { label: "MD5", name: "MD5" },
    { label: "SHA-1", name: "SHA-1" },
    { label: "SHA-256", name: "SHA-256" },
    { label: "SHA-512", name: "SHA-512" },
  ];

  const themeToggle = document.getElementById("themeToggle");
  const navButtons = Array.from(
    document.querySelectorAll("[data-mode-target]"),
  );
  const modePanels = Array.from(document.querySelectorAll("[data-mode-panel]"));

  const textInput = document.getElementById("textInput");
  const textGenerate = document.getElementById("textGenerate");
  const textClear = document.getElementById("textClear");
  const textCharCount = document.getElementById("textCharCount");
  const textResults = document.getElementById("textResults");

  const fileDropZone = document.getElementById("fileDropZone");
  const filePickButton = document.getElementById("filePickButton");
  const fileInput = document.getElementById("fileInput");
  const fileMeta = document.getElementById("fileMeta");
  const fileSizeNotice = document.getElementById("fileSizeNotice");
  const fileError = document.getElementById("fileError");
  const fileResults = document.getElementById("fileResults");

  const randomLength = document.getElementById("randomLength");
  const randomGenerate = document.getElementById("randomGenerate");
  const randomValue = document.getElementById("randomValue");
  const randomNotice = document.getElementById("randomNotice");
  const randomResults = document.getElementById("randomResults");

  const extractDropZone = document.getElementById("extractDropZone");
  const extractPickButton = document.getElementById("extractPickButton");
  const extractInput = document.getElementById("extractInput");
  const extractMeta = document.getElementById("extractMeta");
  const extractError = document.getElementById("extractError");
  const extractResults = document.getElementById("extractResults");
  const extractTools = document.getElementById("extractTools");
  const extractHashSelect = document.getElementById("extractHashSelect");
  const extractWordlist = document.getElementById("extractWordlist");
  const extractMaskLength = document.getElementById("extractMaskLength");
  const extractMaskChars = document.getElementById("extractMaskChars");
  const extractMaskPreview = document.getElementById("extractMaskPreview");
  const extractCmdWordlist = document.getElementById("extractCmdWordlist");
  const extractCmdBrute = document.getElementById("extractCmdBrute");
  const extractCmdMask = document.getElementById("extractCmdMask");
  const extractCmdWarn = document.getElementById("extractCmdWarn");
  const extractDownload = document.getElementById("extractDownload");
  const extractVastButton = document.getElementById("extractVastButton");

  const vastModal = document.getElementById("vastModal");
  const vastModalClose = document.getElementById("vastModalClose");
  const vastModalDone = document.getElementById("vastModalDone");
  const vastSetupCmd = document.getElementById("vastSetupCmd");
  const vastBlacklistSample = document.getElementById("vastBlacklistSample");
  const vastRunCommand = document.getElementById("vastRunCommand");
  const vastDownloadScript = document.getElementById("vastDownloadScript");
  const vastDownloadBlacklist = document.getElementById(
    "vastDownloadBlacklist",
  );

  let textDebounceTimer = null;
  let copyResetTimers = new WeakMap();
  let extractWorker = null;
  let extractLines = [];
  let extractFileName = "";
  let vastModalTrigger = null;

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function bytesToHex(bytes) {
    let hex = "";
    for (const byte of bytes) {
      hex += byte.toString(16).padStart(2, "0");
    }
    return hex;
  }

  function formatBytes(size) {
    if (!Number.isFinite(size) || size < 0) return "unknown size";
    if (size < 1024) return `${size} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let value = size / 1024;
    let index = 0;
    while (value >= 1024 && index < units.length - 1) {
      value /= 1024;
      index += 1;
    }
    return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[index]}`;
  }

  function hasCryptoJS() {
    return typeof window.CryptoJS !== "undefined";
  }

  function hasWebCrypto() {
    return (
      typeof window.crypto !== "undefined" &&
      typeof window.crypto.subtle !== "undefined"
    );
  }

  function cryptoJSName(algorithm) {
    return algorithm === "MD5" ? "MD5" : algorithm.replace("-", "");
  }

  function hashWithCryptoJS(algorithm, input) {
    if (!hasCryptoJS()) {
      throw new Error(
        "CryptoJS failed to load. Check your internet connection and reload.",
      );
    }
    const method = cryptoJSName(algorithm);
    if (typeof window.CryptoJS[method] !== "function") {
      throw new Error(`CryptoJS does not support ${algorithm}.`);
    }
    return window.CryptoJS[method](input).toString(window.CryptoJS.enc.Hex);
  }

  async function hashWithWebCrypto(algorithm, data) {
    const digest = await window.crypto.subtle.digest(algorithm, data);
    return bytesToHex(new Uint8Array(digest));
  }

  async function hashText(text) {
    const encoded = new TextEncoder().encode(text);
    const hashes = {};

    hashes.MD5 = hashWithCryptoJS("MD5", text);

    for (const algorithm of ALGORITHMS.slice(1)) {
      if (hasWebCrypto()) {
        try {
          hashes[algorithm.label] = await hashWithWebCrypto(
            algorithm.name,
            encoded,
          );
          continue;
        } catch (error) {
          console.warn(
            `Web Crypto ${algorithm.label} failed, using fallback.`,
            error,
          );
        }
      }
      hashes[algorithm.label] = hashWithCryptoJS(algorithm.label, text);
    }

    return hashes;
  }

  async function hashBytes(buffer) {
    const bytes = new Uint8Array(buffer);
    const hashes = {};

    if (!hasCryptoJS()) {
      throw new Error(
        "CryptoJS failed to load. Check your internet connection and reload.",
      );
    }
    hashes.MD5 = window.CryptoJS.MD5(
      window.CryptoJS.lib.WordArray.create(bytes),
    ).toString(window.CryptoJS.enc.Hex);

    for (const algorithm of ALGORITHMS.slice(1)) {
      if (hasWebCrypto()) {
        try {
          hashes[algorithm.label] = await hashWithWebCrypto(
            algorithm.name,
            bytes,
          );
          continue;
        } catch (error) {
          console.warn(
            `Web Crypto ${algorithm.label} failed, using fallback.`,
            error,
          );
        }
      }
      hashes[algorithm.label] = hashWithCryptoJS(
        algorithm.label,
        window.CryptoJS.lib.WordArray.create(bytes),
      );
    }

    return hashes;
  }

  function renderEmptyState(container, message) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(message)}</div>`;
  }

  function renderResults(container, hashes, sourceLabel) {
    const source = sourceLabel
      ? `<span class="result-card__source" title="${escapeHtml(sourceLabel)}">${escapeHtml(sourceLabel)}</span>`
      : "";

    container.innerHTML = ALGORITHMS.map(
      (algorithm) => `
      <article class="result-card">
        <div class="result-card__header">
          <span class="result-card__label">${algorithm.label}</span>
          ${source}
        </div>
        <div class="result-card__body">
          <code class="result-card__value">${escapeHtml(hashes[algorithm.label] || "")}</code>
          <button
            class="copy-btn"
            type="button"
            data-copy-value="${escapeHtml(hashes[algorithm.label] || "")}"
          >Copy</button>
        </div>
      </article>`,
    ).join("");
  }

  function renderHashingState(container) {
    renderEmptyState(container, "Hashing…");
  }

  function fallbackCopy(text) {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch (error) {
      console.warn("Fallback copy failed.", error);
    }
    document.body.removeChild(textarea);
    return copied;
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (error) {
        console.warn("Clipboard API failed, using fallback.", error);
      }
    }
    return fallbackCopy(text);
  }

  function setCopyButtonState(button, state) {
    const labels = {
      copied: "Copied!",
      failed: "Failed",
      idle: "Copy",
    };
    button.textContent = labels[state];
    button.classList.toggle("is-copied", state === "copied");
    button.classList.toggle("is-failed", state === "failed");

    const existingTimer = copyResetTimers.get(button);
    if (existingTimer) clearTimeout(existingTimer);
    if (state !== "idle") {
      const timer = setTimeout(() => setCopyButtonState(button, "idle"), 1500);
      copyResetTimers.set(button, timer);
    }
  }

  document.addEventListener("click", async function (event) {
    const button = event.target.closest(".copy-btn");
    if (!button) return;
    let value = button.dataset.copyValue;
    if (value === undefined && button.dataset.copyTarget) {
      const target = document.getElementById(button.dataset.copyTarget);
      value = target ? target.textContent : "";
    }
    const success = await copyText(value || "");
    setCopyButtonState(button, success ? "copied" : "failed");
  });

  function setTheme(theme) {
    document.body.dataset.theme = theme;
    const isLight = theme === "light";
    themeToggle.textContent = isLight ? "Dark mode" : "Light mode";
    themeToggle.setAttribute("aria-pressed", String(isLight));
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (error) {
      console.warn("Could not save theme preference.", error);
    }
  }

  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem(THEME_STORAGE_KEY);
    } catch (error) {
      console.warn("Could not read theme preference.", error);
    }
    setTheme(saved === "light" || saved === "dark" ? saved : "dark");
  }

  function setMode(mode) {
    navButtons.forEach((button) => {
      const active = button.dataset.modeTarget === mode;
      button.classList.toggle("is-active", active);
      if (active) {
        button.setAttribute("aria-current", "true");
      } else {
        button.removeAttribute("aria-current");
      }
    });

    modePanels.forEach((panel) => {
      panel.hidden = panel.dataset.modePanel !== mode;
    });

    try {
      localStorage.setItem(MODE_STORAGE_KEY, mode);
    } catch (error) {
      console.warn("Could not save mode preference.", error);
    }
  }

  function initMode() {
    let saved = null;
    try {
      saved = localStorage.getItem(MODE_STORAGE_KEY);
    } catch (error) {
      console.warn("Could not read mode preference.", error);
    }
    const validModes = navButtons.map((button) => button.dataset.modeTarget);
    setMode(validModes.includes(saved) ? saved : "text");
  }

  navButtons.forEach((button) => {
    button.addEventListener("click", () => setMode(button.dataset.modeTarget));
  });

  themeToggle.addEventListener("click", () => {
    setTheme(document.body.dataset.theme === "light" ? "dark" : "light");
  });

  // ---------- Text mode ----------

  async function updateTextResults() {
    const text = textInput.value;
    textCharCount.textContent = `${text.length} character${text.length === 1 ? "" : "s"}`;

    if (!text) {
      renderEmptyState(textResults, "Enter text to see hashes.");
      return;
    }

    renderHashingState(textResults);
    try {
      const hashes = await hashText(text);
      if (textInput.value !== text) return;
      renderResults(textResults, hashes, null);
    } catch (error) {
      renderEmptyState(textResults, error.message || "Failed to hash text.");
    }
  }

  function scheduleTextUpdate() {
    if (textDebounceTimer) clearTimeout(textDebounceTimer);
    textDebounceTimer = setTimeout(updateTextResults, 200);
  }

  textInput.addEventListener("input", scheduleTextUpdate);

  textGenerate.addEventListener("click", () => {
    if (textDebounceTimer) clearTimeout(textDebounceTimer);
    updateTextResults();
  });

  textClear.addEventListener("click", () => {
    if (textDebounceTimer) clearTimeout(textDebounceTimer);
    textInput.value = "";
    updateTextResults();
    textInput.focus();
  });

  // ---------- File mode ----------

  function showFileError(message) {
    fileError.textContent = message;
    fileError.hidden = false;
  }

  function clearFileMessages() {
    fileError.hidden = true;
    fileSizeNotice.hidden = true;
  }

  function readFileAsArrayBuffer(file) {
    if (typeof file.arrayBuffer === "function") {
      return file.arrayBuffer();
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () =>
        reject(reader.error || new Error("Failed to read file."));
      reader.readAsArrayBuffer(file);
    });
  }

  async function processFile(file) {
    clearFileMessages();

    if (!file) {
      showFileError("No file selected.");
      return;
    }

    fileMeta.hidden = false;
    fileMeta.innerHTML = `<span>File: <strong>${escapeHtml(file.name)}</strong></span><span>Size: <strong>${formatBytes(file.size)}</strong></span>`;

    if (file.size > LARGE_FILE_THRESHOLD) {
      fileSizeNotice.textContent =
        "This is a large file. Hashing may take a while, and larger files will take longer. Please keep this tab open.";
      fileSizeNotice.hidden = false;
    }

    renderHashingState(fileResults);
    try {
      const buffer = await readFileAsArrayBuffer(file);
      const hashes = await hashBytes(buffer);
      renderResults(fileResults, hashes, file.name);
    } catch (error) {
      showFileError(error.message || "Failed to read or hash the file.");
      renderEmptyState(fileResults, "File hashing failed.");
    }
  }

  filePickButton.addEventListener("click", (event) => {
    event.stopPropagation();
    fileInput.click();
  });

  fileDropZone.addEventListener("click", () => fileInput.click());

  fileDropZone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener("change", () => {
    processFile(fileInput.files && fileInput.files[0]);
  });

  ["dragenter", "dragover"].forEach((eventName) => {
    fileDropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      fileDropZone.classList.add("is-dragover");
    });
  });

  ["dragleave", "drop"].forEach((eventName) => {
    fileDropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      fileDropZone.classList.remove("is-dragover");
    });
  });

  fileDropZone.addEventListener("drop", (event) => {
    const files = event.dataTransfer && event.dataTransfer.files;
    if (!files || !files.length) {
      showFileError("No file was dropped.");
      return;
    }
    processFile(files[0]);
  });

  // ---------- Random ID mode ----------

  function generateRandomId(length) {
    const max = MAX_RANDOM_LENGTH;
    const safeLength = Math.min(max, Math.max(1, Math.floor(length) || 16));
    randomLength.value = String(safeLength);

    let id = "";
    if (hasWebCrypto()) {
      const values = new Uint32Array(safeLength);
      window.crypto.getRandomValues(values);
      for (const value of values) {
        id += RANDOM_CHARSET[value % RANDOM_CHARSET.length];
      }
      randomNotice.hidden = true;
    } else {
      for (let i = 0; i < safeLength; i += 1) {
        id += RANDOM_CHARSET[Math.floor(Math.random() * RANDOM_CHARSET.length)];
      }
      randomNotice.textContent =
        "Secure randomness is unavailable in this context. This ID was generated with Math.random().";
      randomNotice.hidden = false;
    }
    return id;
  }

  async function generateAndHashRandomId() {
    const id = generateRandomId(Number(randomLength.value));
    randomValue.value = id;
    renderHashingState(randomResults);
    try {
      const hashes = await hashText(id);
      renderResults(randomResults, hashes, id);
    } catch (error) {
      renderEmptyState(randomResults, error.message || "Failed to hash ID.");
    }
  }

  randomGenerate.addEventListener("click", generateAndHashRandomId);

  // ---------- JTR Hash Extractor mode ----------

  const EXTRACT_EXTENSIONS = [
    ".7z",
    ".rar",
    ".zip",
    ".zipx",
    ".dmg",
    ".pdf",
    ".doc",
    ".docx",
    ".xls",
    ".xlsx",
    ".ppt",
    ".pptx",
  ];

  // RAR3 -p hashes embed the whole encrypted file as hex, so a single line can
  // be megabytes long. Above this threshold hashcat commands reference a file.
  const HUGE_HASH = 2000;

  const MASK_TYPES = [
    ["?l", "a-z"],
    ["?u", "A-Z"],
    ["?d", "0-9"],
    ["?s", "symbols"],
    ["?a", "all"],
    ["?h", "hex lower"],
    ["?H", "hex upper"],
    ["?b", "binary"],
    ["=", "literal"],
  ];

  function hasExtractExtension(name) {
    const lower = String(name).toLowerCase();
    return EXTRACT_EXTENSIONS.some((ext) => lower.endsWith(ext));
  }

  // JtR extractor output is "name:hash:type::gecos". hashcat wants only the
  // hash body, starting at the first '$' and ending before the ":type::gecos"
  // trailer. RAR3 bodies never contain ':', so the first ':' after the '$'
  // marks the trailer; other formats are trimmed at the first ':' too.
  function toHashcatHash(line) {
    const s = String(line == null ? "" : line).trim();
    const start = s.indexOf("$");
    if (start < 0) return s;
    let body = s.slice(start);
    const colon = body.indexOf(":");
    if (colon >= 0) body = body.slice(0, colon);
    return body;
  }

  // Map a hash line to its hashcat mode number. Returns null when unknown.
  function hashcatMode(line) {
    const h = toHashcatHash(line);
    if (h.startsWith("$7z$")) return 11600;
    if (h.startsWith("$zip2$")) return 17200;
    if (h.startsWith("$pkzip$") || h.startsWith("$pkzip2$")) return 13600;
    if (h.startsWith("$rar5$")) return 13000;
    if (/^\$RAR3\$/i.test(h)) {
      const m = /^\$RAR3\$\*(\d+)\*/i.exec(h);
      return m && m[1] === "0" ? 12500 : 23800;
    }
    if (h.startsWith("$dmg$")) return 19800;
    if (h.startsWith("$pdf$")) {
      const m = /^\$pdf\$(\d+)\*(\d+)\*/.exec(h);
      if (m) {
        const v = Number(m[1]);
        const r = Number(m[2]);
        if (v === 1 || r === 2) return 10400;
        if (r === 5) return 10600;
        if (r >= 6) return 10700;
      }
      return 10500;
    }
    if (h.startsWith("$office$")) {
      const m = /^\$office\$\*(\d+)\*/i.exec(h);
      const ver = m ? m[1] : "";
      if (ver === "2007") return 9400;
      if (ver === "2010") return 9500;
      if (ver === "2013") return 9600;
      return 25300;
    }
    if (h.startsWith("$oldoffice$")) {
      const m = /^\$oldoffice\$\*(\d+)\*/i.exec(h);
      const ver = m ? m[1] : "";
      if (ver === "1") return 9700;
      if (ver === "2") return 9720;
      return 9800;
    }
    return null;
  }

  function shellQuote(value) {
    return "'" + String(value).replace(/'/g, "'\\''") + "'";
  }

  function activeExtractHash() {
    return extractLines[Number(extractHashSelect.value) || 0] || "";
  }

  function buildMask() {
    return Array.from(extractMaskChars.children)
      .map((row) => {
        const select = row.querySelector("select");
        if (select.value === "=") {
          const literal = row.querySelector("input.literal").value;
          return literal ? literal.replace(/\?/g, "??") : "??";
        }
        return select.value;
      })
      .join("");
  }

  function renderExtractCommands() {
    const raw = activeExtractHash();
    if (!raw) return;
    const hash = toHashcatHash(raw);
    const mode = hashcatMode(hash);
    const modeArg = mode === null ? "" : " -m " + mode;
    const wordlist = (extractWordlist.value.trim() || "wordlist.txt").replace(
      /[\r\n]+/g,
      " ",
    );
    const mask = buildMask();
    const n = Math.max(1, Math.min(32, Number(extractMaskLength.value) || 1));

    const huge = hash.length > HUGE_HASH;
    const target = huge ? "hashes.txt" : shellQuote(hash);

    // Masks are quoted: some shells treat '?' as a globbing character.
    extractCmdWordlist.textContent =
      "hashcat" + modeArg + " -a 0 " + target + " " + wordlist;
    extractCmdBrute.textContent =
      "hashcat" +
      modeArg +
      " -a 3 -i --increment-max " +
      n +
      " " +
      target +
      " " +
      shellQuote("?a".repeat(n));
    extractCmdMask.textContent =
      "hashcat" + modeArg + " -a 3 " + target + " " + shellQuote(mask);

    extractMaskPreview.textContent = mask;

    extractCmdWarn.hidden = !huge;
    if (huge) {
      extractCmdWarn.textContent =
        "This hash is " +
        formatBytes(hash.length) +
        " long (RAR3 -p embeds the whole encrypted file). Save it to hashes.txt and run the commands above — hashcat reads the hash from the file.";
    }
  }

  function renderMaskBuilder() {
    const n = Math.max(1, Math.min(32, Number(extractMaskLength.value) || 1));
    extractMaskLength.value = String(n);
    extractMaskChars.innerHTML = "";
    for (let i = 0; i < n; i += 1) {
      const row = document.createElement("div");
      row.className = "mask-char";

      const label = document.createElement("label");
      label.textContent = "#" + (i + 1);

      const select = document.createElement("select");
      MASK_TYPES.forEach(([value, text]) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value + "  " + text;
        select.appendChild(option);
      });
      select.value = i === 0 ? "?u" : i < 5 ? "?l" : i < 9 ? "?d" : "?a";

      const literal = document.createElement("input");
      literal.type = "text";
      literal.className = "literal";
      literal.value = "a";
      literal.maxLength = 8;
      literal.hidden = true;
      literal.setAttribute("aria-label", "Literal character #" + (i + 1));

      select.addEventListener("change", () => {
        literal.hidden = select.value !== "=";
        renderExtractCommands();
      });
      literal.addEventListener("input", renderExtractCommands);

      label.appendChild(select);
      row.appendChild(label);
      row.appendChild(literal);
      extractMaskChars.appendChild(row);
    }
    extractMaskPreview.textContent = buildMask();
    renderExtractCommands();
  }

  function renderExtractResults(lines, tool, bytes) {
    extractResults.innerHTML = lines
      .map((line, index) => {
        const hash = toHashcatHash(line);
        const mode = hashcatMode(hash);
        const label =
          "HASH " + (index + 1) + (mode === null ? "" : " · -m " + mode);
        return `
      <article class="result-card">
        <div class="result-card__header">
          <span class="result-card__label">${escapeHtml(label)}</span>
          <span class="result-card__source" title="${escapeHtml(tool)}">${escapeHtml(tool)}</span>
        </div>
        <div class="result-card__body">
          <code class="result-card__value">${escapeHtml(line)}</code>
          <button
            class="copy-btn"
            type="button"
            data-copy-value="${escapeHtml(line)}"
          >Copy</button>
        </div>
      </article>`;
      })
      .join("");

    extractMeta.hidden = false;
    extractMeta.innerHTML = `<span>Extractor: <strong>${escapeHtml(tool)}</strong></span><span>Hashes: <strong>${lines.length}</strong></span><span>Input: <strong>${escapeHtml(formatBytes(bytes))}</strong></span>`;

    extractHashSelect.innerHTML = lines
      .map((line, index) => {
        const preview = line.length > 48 ? line.slice(0, 48) + "…" : line;
        return `<option value="${index}">Hash ${index + 1} — ${escapeHtml(preview)}</option>`;
      })
      .join("");
    extractHashSelect.value = "0";

    extractTools.hidden = false;
    renderMaskBuilder();
  }

  function showExtractError(message) {
    extractError.textContent = message;
    extractError.hidden = false;
  }

  function resetExtract() {
    if (extractWorker) {
      extractWorker.terminate();
      extractWorker = null;
    }
    extractLines = [];
    extractError.hidden = true;
    extractTools.hidden = true;
    extractMeta.hidden = true;
    extractMeta.innerHTML = "";
    extractHashSelect.innerHTML = "";
    extractMaskChars.innerHTML = "";
    extractInput.value = "";
  }

  function processExtractFile(file) {
    resetExtract();

    if (!file) {
      showExtractError("No file selected.");
      return;
    }
    if (!hasExtractExtension(file.name)) {
      showExtractError(
        "Unsupported file type. Use .7z, .rar, .zip, .dmg, .pdf, or an Office document.",
      );
      return;
    }

    extractFileName = file.name;
    extractMeta.hidden = false;
    extractMeta.innerHTML = `<span>File: <strong>${escapeHtml(file.name)}</strong></span><span>Size: <strong>${escapeHtml(formatBytes(file.size))}</strong></span>`;
    renderEmptyState(extractResults, "Extracting hash…");

    const worker = new Worker("jtr-worker.js");
    extractWorker = worker;

    worker.onmessage = (event) => {
      const message = event.data || {};
      worker.terminate();
      if (extractWorker === worker) extractWorker = null;

      if (message.type === "error") {
        showExtractError(message.message || "Failed to extract a hash.");
        renderEmptyState(extractResults, "No hash extracted.");
        if (message.detail) console.warn("[jtr] detail:", message.detail);
        return;
      }

      extractLines = message.lines.slice();
      renderExtractResults(
        extractLines,
        message.tool,
        message.bytes || file.size,
      );
    };

    worker.onerror = (event) => {
      worker.terminate();
      if (extractWorker === worker) extractWorker = null;
      showExtractError(
        "The extractor worker failed to load: " +
          (event.message || "unknown error") +
          ". Make sure the site is served over HTTP(S).",
      );
      renderEmptyState(extractResults, "No hash extracted.");
    };

    worker.postMessage({ file });
  }

  extractPickButton.addEventListener("click", (event) => {
    event.stopPropagation();
    extractInput.click();
  });

  extractDropZone.addEventListener("click", () => extractInput.click());

  extractDropZone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      extractInput.click();
    }
  });

  extractInput.addEventListener("change", () => {
    processExtractFile(extractInput.files && extractInput.files[0]);
  });

  ["dragenter", "dragover"].forEach((eventName) => {
    extractDropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      extractDropZone.classList.add("is-dragover");
    });
  });

  ["dragleave", "drop"].forEach((eventName) => {
    extractDropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      extractDropZone.classList.remove("is-dragover");
    });
  });

  extractDropZone.addEventListener("drop", (event) => {
    const files = event.dataTransfer && event.dataTransfer.files;
    if (!files || !files.length) {
      showExtractError("No file was dropped.");
      return;
    }
    processExtractFile(files[0]);
  });

  extractWordlist.addEventListener("input", renderExtractCommands);
  extractHashSelect.addEventListener("change", renderExtractCommands);
  extractMaskLength.addEventListener("input", renderMaskBuilder);

  extractDownload.addEventListener("click", () => {
    if (!extractLines.length) return;
    const blob = new Blob([extractLines.join("\n") + "\n"], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = (extractFileName || "hashes") + ".txt";
    anchor.click();
    URL.revokeObjectURL(url);
  });

  // ---------- Run on Vast.ai ----------

  const VAST_SETUP_CMD = [
    "mkdir -p vastai && cd vastai",
    "python3 -m venv venvVastai",
    "source venvVastai/bin/activate",
    "pip install --upgrade vastai",
    "",
    'vastai set api-key "$VAST_API_KEY"',
    'ssh-keygen -t ed25519 -f "$PWD/kunci_vastai" -N ""',
    'vastai create ssh-key "$(cat "$PWD/kunci_vastai.pub")"',
  ].join("\n");

  const VAST_BLACKLIST_SAMPLE = [
    "# machine_id (Host in the Vast.ai console) to skip, one per line",
    "# 159460",
  ].join("\n");

  function buildVastRunCommand() {
    const raw = activeExtractHash();
    if (!raw) return "./crack-vast.sh '<hash>' <mode> mask '<mask>'";
    const hash = toHashcatHash(raw);
    const mode = hashcatMode(hash);
    const mask = buildMask();
    const modeArg = mode === null ? "<mode>" : String(mode);
    return (
      "./crack-vast.sh " +
      shellQuote(hash) +
      " " +
      modeArg +
      " mask " +
      shellQuote(mask)
    );
  }

  function refreshVastModal() {
    vastSetupCmd.textContent = VAST_SETUP_CMD;
    vastBlacklistSample.textContent = VAST_BLACKLIST_SAMPLE;
    vastRunCommand.textContent = buildVastRunCommand();
  }

  function openVastModal(trigger) {
    vastModalTrigger = trigger || null;
    refreshVastModal();
    vastModal.hidden = false;
    document.body.classList.add("modal-open");
    vastModalClose.focus();
  }

  function closeVastModal() {
    vastModal.hidden = true;
    document.body.classList.remove("modal-open");
    if (vastModalTrigger && typeof vastModalTrigger.focus === "function") {
      vastModalTrigger.focus();
    }
    vastModalTrigger = null;
  }

  function downloadTextFile(name, text) {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  extractVastButton.addEventListener("click", () =>
    openVastModal(extractVastButton),
  );
  vastModalClose.addEventListener("click", closeVastModal);
  vastModalDone.addEventListener("click", closeVastModal);
  vastModal.addEventListener("click", (event) => {
    if (event.target.hasAttribute("data-modal-close")) closeVastModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !vastModal.hidden) closeVastModal();
  });

  vastDownloadScript.addEventListener("click", () => {
    const anchor = document.createElement("a");
    anchor.href = "crack-vast.sh";
    anchor.download = "crack-vast.sh";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  });
  vastDownloadBlacklist.addEventListener("click", () =>
    downloadTextFile("blacklist.txt", VAST_BLACKLIST_SAMPLE + "\n"),
  );

  // ---------- Init ----------

  initTheme();
  initMode();
  renderEmptyState(textResults, "Enter text to see hashes.");
  renderEmptyState(fileResults, "Choose a file to see its hashes.");
  renderEmptyState(
    extractResults,
    "Choose an archive or document to extract its hash.",
  );
  generateAndHashRandomId();
})();
