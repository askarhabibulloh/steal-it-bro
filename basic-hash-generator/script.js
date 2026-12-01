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

  let textDebounceTimer = null;
  let copyResetTimers = new WeakMap();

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
    const success = await copyText(button.dataset.copyValue || "");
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

  // ---------- Init ----------

  initTheme();
  initMode();
  renderEmptyState(textResults, "Enter text to see hashes.");
  renderEmptyState(fileResults, "Choose a file to see its hashes.");
  generateAndHashRandomId();
})();
