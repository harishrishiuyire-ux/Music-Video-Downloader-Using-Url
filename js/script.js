/* =====================================================
   GrabWave – front-end logic (js/script.js)
   ===================================================== */
(() => {
  "use strict";

  // ---------- config per tab ----------
  const MODES = {
    "ig-video": {
      placeholder: "https://www.instagram.com/reel/...",
      pattern: /^https?:\/\/(www\.)?instagram\.com\/(reel|reels|p|tv)\/[\w-]+/i,
      error: "Please paste a valid Instagram reel or post link.",
      qualities: [["max", "Best available (MP4)"], ["720", "720p (MP4)"], ["480", "480p (MP4)"]],
      type: "video",
    },
    "ig-audio": {
      placeholder: "https://www.instagram.com/reel/...",
      pattern: /^https?:\/\/(www\.)?instagram\.com\/(reel|reels|p|tv)\/[\w-]+/i,
      error: "Please paste a valid Instagram reel or post link.",
      qualities: [["320", "MP3 · 320 kbps"], ["256", "MP3 · 256 kbps"], ["128", "MP3 · 128 kbps"]],
      type: "audio",
    },
    "yt-video": {
      placeholder: "https://www.youtube.com/watch?v=...  or  https://youtu.be/...",
      pattern: /^https?:\/\/((www|m)\.)?(youtube\.com\/(watch\?v=|shorts\/|embed\/)|youtu\.be\/)[\w-]{6,}/i,
      error: "Please paste a valid YouTube video or Shorts link.",
      notice: "Heads up: YouTube often blocks server downloads, so some videos may not work.",
      qualities: [["1080", "1080p (MP4)"], ["720", "720p (MP4)"], ["480", "480p (MP4)"], ["360", "360p (MP4)"], ["audio", "Audio only (MP3)"]],
      type: "video",
    },
  };

  // ---------- DOM ----------
  const $ = (s) => document.querySelector(s);
  const tabs = document.querySelectorAll(".tab-btn");
  const form = $("#dlForm");
  const input = $("#urlInput");
  const wrap = $(".input-wrap");
  const err = $("#urlError");
  const quality = $("#quality");
  const submitBtn = $("#submitBtn");
  const result = $("#result");
  const toastEl = $("#toast");
  const toast = new bootstrap.Toast(toastEl, { delay: 3000 });
  $("#year").textContent = new Date().getFullYear();

  let mode = "ig-video";

  // ---------- helpers ----------
  const notify = (msg) => { $("#toastMsg").textContent = msg; toast.show(); };
  const escapeHTML = (s) => String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function setMode(newMode) {
    mode = newMode;
    const cfg = MODES[mode];
    tabs.forEach((t) => t.classList.toggle("active", t.dataset.mode === mode));
    document.body.classList.toggle("yt-mode", mode.startsWith("yt"));
    input.placeholder = cfg.placeholder;
    quality.innerHTML = cfg.qualities.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
    clearError();
    result.classList.add("d-none");
    const n = document.getElementById("modeNotice");
    n.textContent = cfg.notice || "";
    n.classList.toggle("d-none", !cfg.notice);
  }

  function showError(msg) {
    err.textContent = msg;
    err.classList.remove("d-none");
    wrap.classList.add("invalid");
  }
  function clearError() {
    err.classList.add("d-none");
    wrap.classList.remove("invalid");
  }

  function setLoading(on) {
    submitBtn.disabled = on;
    submitBtn.querySelector(".spinner-border").classList.toggle("d-none", !on);
    submitBtn.querySelector(".btn-label").classList.toggle("d-none", on);
  }

  // auto-switch tab if user pastes a link from the other platform
  function autoDetect(url) {
    if (MODES["yt-video"].pattern.test(url) && !mode.startsWith("yt")) setMode("yt-video");
    else if (MODES["ig-video"].pattern.test(url) && mode.startsWith("yt")) setMode("ig-video");
  }

  // ---------- history (localStorage, wrapped in try/catch) ----------
  const HKEY = "grabwave_history";
  const loadHistory = () => { try { return JSON.parse(localStorage.getItem(HKEY)) || []; } catch { return []; } };
  const saveHistory = (h) => { try { localStorage.setItem(HKEY, JSON.stringify(h)); } catch {} };

  function addHistory(url, m) {
    const h = loadHistory().filter((x) => x.url !== url || x.mode !== m);
    h.unshift({ url, mode: m, t: Date.now() });
    saveHistory(h.slice(0, 5));
    renderHistory();
  }

  function renderHistory() {
    const h = loadHistory();
    $("#historyWrap").classList.toggle("d-none", h.length === 0);
    const icon = { "ig-video": "bi-camera-reels", "ig-audio": "bi-music-note", "yt-video": "bi-play-btn" };
    $("#historyList").innerHTML = h.map((x, i) =>
      `<li data-i="${i}"><i class="bi ${icon[x.mode]}"></i><span class="h-url">${escapeHTML(x.url)}</span><i class="bi bi-arrow-repeat"></i></li>`
    ).join("");
  }

  // ---------- render result ----------
  function renderResult(data) {
    const links = (data.links || []).map((l) =>
      `<a class="dl-link" href="${escapeHTML(l.url)}" target="_blank" rel="noopener" download>
         <span><i class="bi bi-file-earmark-arrow-down me-2"></i>${escapeHTML(l.label)}</span>
         <i class="bi bi-download"></i></a>`).join("");

    result.innerHTML = `
      <div class="row g-3 align-items-center">
        <div class="col-md-5">
          ${data.thumbnail ? `<img class="result-thumb" src="${escapeHTML(data.thumbnail)}" alt="thumbnail" />`
                           : `<div class="result-thumb d-grid" style="place-items:center;"><i class="bi bi-film fs-1 text-white-50"></i></div>`}
        </div>
        <div class="col-md-7">
          <h6 class="fw-bold mb-1">${escapeHTML(data.title || "Your file is ready")}</h6>
          ${data.author ? `<p class="small text-white-50 mb-3">by ${escapeHTML(data.author)}</p>` : ""}
          <div class="d-flex flex-column gap-2">${links || '<span class="text-white-50 small">No download links returned.</span>'}</div>
        </div>
      </div>`;
    result.classList.remove("d-none");
  }

  function renderNotice(title, msg) {
    result.innerHTML = `
      <div class="d-flex gap-3 align-items-start">
        <i class="bi bi-exclamation-triangle-fill fs-3" style="color: var(--gw-orange);"></i>
        <div><h6 class="fw-bold mb-1">${escapeHTML(title)}</h6><p class="small text-white-50 mb-0">${escapeHTML(msg)}</p></div>
      </div>`;
    result.classList.remove("d-none");
  }

  // ---------- events ----------
  tabs.forEach((t) => t.addEventListener("click", () => setMode(t.dataset.mode)));

  input.addEventListener("input", () => { clearError(); autoDetect(input.value.trim()); });

  $("#pasteBtn").addEventListener("click", async () => {
    try {
      const text = await navigator.clipboard.readText();
      input.value = text.trim();
      autoDetect(input.value);
      input.focus();
    } catch {
      notify("Clipboard blocked – press Ctrl+V / long-press to paste.");
    }
  });

  $("#historyList").addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    const item = loadHistory()[+li.dataset.i];
    setMode(item.mode);
    input.value = item.url;
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  $("#clearHistory").addEventListener("click", () => { saveHistory([]); renderHistory(); });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const url = input.value.trim();
    const cfg = MODES[mode];
    if (!url) return showError("Paste a link first.");
    if (!cfg.pattern.test(url)) return showError(cfg.error);

    setLoading(true);
    result.classList.add("d-none");
    try {
      const params = new URLSearchParams({
        url,
        platform: mode.startsWith("yt") ? "youtube" : "instagram",
        type: quality.value === "audio" ? "audio" : cfg.type,
        quality: quality.value,
      });
      const res = await fetch(`/api/download?${params}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
      renderResult(data);
      addHistory(url, mode);
      notify("Links ready!");
    } catch (ex) {
      if (ex.status === 501) renderNotice("Backend not configured yet", ex.message);
      else if (/YouTube is blocking/.test(ex.message)) renderNotice("YouTube download not available", ex.message);
      else renderNotice("Couldn't fetch that link", ex.message || "Check the link and try again.");
    } finally {
      setLoading(false);
    }
  });

  // init
  setMode(mode);
  renderHistory();
})();
