/* =====================================================
   GrabWave – front-end logic (js/script.js)
   ===================================================== */
(() => {
  "use strict";

  // ---------- opening banner ----------
  const splash = document.getElementById("splash");
  const closeSplash = () => {
    if (!splash || splash.classList.contains("hide")) return;
    splash.classList.add("hide");
    document.body.classList.remove("splash-on");
    setTimeout(() => splash.remove(), 700);
  };
  const splashTimer = setTimeout(closeSplash, 2600);
  document.getElementById("splashSkip")?.addEventListener("click", () => { clearTimeout(splashTimer); closeSplash(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" || e.key === "Enter") closeSplash(); }, { once: true });

  // ---------- config per tab ----------
  // Instagram links: /reel/ID, /reels/ID, /p/ID, /tv/ID, /share/ID, /share/reel/ID,
  // and the newer /username/reel/ID form (also m. and other subdomains).
  const IG_PATTERN = /^https?:\/\/([\w-]+\.)?instagram\.com\/(([\w.]+\/)?(reel|reels|p|tv)\/[\w-]+|share\/((reel|reels|p|tv)\/)?[\w-]+)/i;
  // YouTube isn't supported; detect its links only to show a clear message.
  const YT_LINK = /^https?:\/\/((www|m|music)\.)?(youtube\.com|youtu\.be)\//i;
  const YT_MSG = "YouTube links aren't supported. Paste an Instagram reel or post link.";

  const MODES = {
    "ig-video": {
      placeholder: "https://www.instagram.com/reel/...",
      pattern: IG_PATTERN,
      error: "Please paste a valid Instagram link (reel, post, IGTV or share link).",
      qualities: [["max", "Best available (MP4)"], ["720", "720p (MP4)"], ["480", "480p (MP4)"]],
      type: "video",
    },
    "ig-audio": {
      placeholder: "https://www.instagram.com/reel/...",
      pattern: IG_PATTERN,
      error: "Please paste a valid Instagram link (reel, post, IGTV or share link).",
      qualities: [["320", "MP3 · 320 kbps"], ["256", "MP3 · 256 kbps"], ["128", "MP3 · 128 kbps"]],
      type: "audio",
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
  const progress = $("#progress");
  const toast = new bootstrap.Toast($("#toast"), { delay: 3200 });
  $("#year").textContent = new Date().getFullYear();

  const REQUEST_TIMEOUT_MS = 40000;
  const ERROR_TITLES = {
    invalid_url: "Link not supported",
    private: "Private content",
    unavailable: "Not available",
    age_restricted: "Age-restricted content",
    region_locked: "Not available in this region",
    live: "Live stream",
    paid: "Paid content",
    protected: "Protected video",
    too_long: "Video too long",
    unsupported_format: "Format not available",
    rate_limited: "Too many requests",
    timeout: "Request timed out",
    network: "Can't reach the download server",
    fetch_failed: "Couldn't fetch the media",
    service_changed: "Download server needs an update",
    service_disabled: "Service disabled",
    auth: "API key rejected",
    not_configured: "Backend not configured yet",
    bad_response: "Unexpected server reply",
    offline: "You're offline",
  };

  let mode = "ig-video";
  let busy = false;

  // ---------- helpers ----------
  const notify = (msg, icon = "bi-info-circle") => {
    $("#toastIcon").className = `bi ${icon}`;
    $("#toastMsg").textContent = msg;
    toast.show();
  };
  const escapeHTML = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtBytes = (b) => !b ? "" : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`;
  const safeName = (s) => String(s || "grabwave").replace(/[\\/:*?"<>|]+/g, "").trim().slice(0, 120) || "grabwave";

  function setMode(newMode) {
    mode = newMode;
    const cfg = MODES[mode];
    tabs.forEach((t) => {
      const on = t.dataset.mode === mode;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", on);
    });
    input.placeholder = cfg.placeholder;
    quality.innerHTML = cfg.qualities.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
    clearError();
    result.classList.add("d-none");
  }

  function showError(msg) {
    err.textContent = msg;
    err.classList.remove("d-none");
    wrap.classList.add("invalid", "shake");
    setTimeout(() => wrap.classList.remove("shake"), 450);
  }
  function clearError() {
    err.classList.add("d-none");
    wrap.classList.remove("invalid");
  }

  function setLoading(on) {
    busy = on;
    submitBtn.disabled = on;
    submitBtn.querySelector(".spinner-border").classList.toggle("d-none", !on);
    submitBtn.querySelector(".btn-label").classList.toggle("d-none", on);
  }

  function autoDetect(url) {
    $("#clearBtn").classList.toggle("d-none", !input.value);
  }

  // ---------- progress stepper ----------
  const STEPS = ["Checking link", "Fetching media", "Downloading"];
  function setStep(i, pct = null, label = "") {
    progress.classList.remove("d-none");
    progress.querySelectorAll(".pstep").forEach((el, k) => {
      el.classList.toggle("done", k < i);
      el.classList.toggle("current", k === i);
    });
    const bar = progress.querySelector(".pbar-fill");
    const text = progress.querySelector(".pbar-text");
    if (pct === null) {
      bar.classList.add("indeterminate");
      bar.style.width = "";
    } else {
      bar.classList.remove("indeterminate");
      bar.style.width = `${Math.max(2, Math.min(100, pct))}%`;
    }
    text.textContent = label || STEPS[i] + "…";
  }
  const hideProgress = () => progress.classList.add("d-none");

  // ---------- direct download ----------
  // Downloads the file inside the page (with real progress) and saves it,
  // so it goes straight to the Downloads folder instead of opening a new tab.
  async function directDownload(url, filename) {
    try {
      setStep(2, 0, "Starting download…");
      const res = await fetch(url);
      if (!res.ok || !res.body) throw new Error("stream");
      const total = +res.headers.get("Content-Length") || +res.headers.get("Estimated-Content-Length") || 0;
      const sz = result.querySelector(".file-size");
      if (sz && total) { sz.innerHTML = `<i class="bi bi-hdd me-1"></i>File size: ${fmtBytes(total)}`; sz.classList.remove("d-none"); }
      const reader = res.body.getReader();
      const chunks = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        setStep(2, total ? (got / total) * 100 : null,
          total ? `Downloading… ${fmtBytes(got)} / ${fmtBytes(total)}` : `Downloading… ${fmtBytes(got)}`);
      }
      const blob = new Blob(chunks, { type: res.headers.get("Content-Type") || "application/octet-stream" });
      saveBlob(blob, filename);
      setStep(3, 100, `Saved · ${fmtBytes(blob.size)}`);
      if (sz) { sz.innerHTML = `<i class="bi bi-hdd me-1"></i>File size: ${fmtBytes(blob.size)}`; sz.classList.remove("d-none"); }
      notify("Saved to your Downloads folder", "bi-check-circle-fill");
      return true;
    } catch {
      // Fallback: the server sends the file as an attachment, so this still
      // downloads without leaving the page.
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setStep(3, 100, "Download started");
      notify("Download started", "bi-download");
      return false;
    }
  }

  function saveBlob(blob, filename) {
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10000);
  }

  // ---------- history ----------
  const HKEY = "grabwave_history";
  const loadHistory = () => { try { return JSON.parse(localStorage.getItem(HKEY)) || []; } catch { return []; } };
  const saveHistory = (h) => { try { localStorage.setItem(HKEY, JSON.stringify(h)); } catch {} };

  function addHistory(url, m, title) {
    const h = loadHistory().filter((x) => x.url !== url || x.mode !== m);
    h.unshift({ url, mode: m, title, t: Date.now() });
    saveHistory(h.slice(0, 6));
    renderHistory();
  }

  function timeAgo(t) {
    const s = Math.floor((Date.now() - t) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return `${Math.floor(s / 86400)} d ago`;
  }

  function renderHistory() {
    const h = loadHistory();
    $("#historyWrap").classList.toggle("d-none", h.length === 0);
    const icon = { "ig-video": "bi-camera-reels", "ig-audio": "bi-music-note-beamed" };
    $("#historyList").innerHTML = h.map((x, i) =>
      `<li data-i="${i}" title="Use this link again">
         <span class="h-icon h-${x.mode.slice(0, 2)}"><i class="bi ${icon[x.mode]}"></i></span>
         <span class="h-body"><span class="h-url">${escapeHTML(x.title || x.url)}</span>
           <span class="h-time">${timeAgo(x.t)}</span></span>
         <i class="bi bi-arrow-repeat"></i></li>`
    ).join("");
  }

  // ---------- render result ----------
  function renderResult(data, ext) {
    const links = (data.links || []).map((l, i) =>
      `<button type="button" class="dl-link" data-i="${i}">
         <span><i class="bi bi-file-earmark-arrow-down me-2"></i>${escapeHTML(l.label)}</span>
         <i class="bi bi-download"></i></button>`).join("");

    result.innerHTML = `
      <div class="row g-3 align-items-center">
        <div class="col-md-4">
          ${data.thumbnail ? `<img class="result-thumb" src="${escapeHTML(data.thumbnail)}" alt="" />`
            : `<div class="result-thumb d-grid" style="place-items:center;">
                 <i class="bi ${ext === "mp3" ? "bi-music-note-beamed" : "bi-film"} fs-1 text-white-50"></i></div>`}
        </div>
        <div class="col-md-8">
          <span class="badge rounded-pill fmt-badge mb-2">${ext.toUpperCase()}</span>
          <h6 class="fw-bold mb-1 text-break">${escapeHTML(data.title || "Your file is ready")}</h6>
          ${data.author ? `<p class="small text-white-50 mb-1"><i class="bi bi-person-circle me-1"></i>${escapeHTML(data.author)}</p>` : ""}
          <p class="small text-white-50 mb-3 file-size d-none"></p>
          <div class="d-flex flex-column gap-2">${links || '<span class="text-white-50 small">No download links returned.</span>'}</div>
        </div>
      </div>`;
    result.classList.remove("d-none");

    result.querySelectorAll(".dl-link").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (busy) return;
        const l = data.links[+btn.dataset.i];
        const name = safeName(l.filename || data.title);
        setLoading(true);
        await directDownload(l.url, /\.\w{2,4}$/.test(name) ? name : `${name}.${ext}`);
        setLoading(false);
      });
    });
  }

  function renderNotice(title, msg, info = {}) {
    const preview = info.title || info.thumbnail
      ? `<div class="d-flex gap-3 align-items-center mt-3 pt-3 notice-preview">
           ${info.thumbnail ? `<img src="${escapeHTML(info.thumbnail)}" alt="" class="notice-thumb" />` : ""}
           <div class="small min-w-0"><div class="fw-semibold text-break">${escapeHTML(info.title || "")}</div>
             ${info.author ? `<div class="text-white-50">${escapeHTML(info.author)}</div>` : ""}</div>
         </div>` : "";
    result.innerHTML = `
      <div class="d-flex gap-3 align-items-start">
        <i class="bi bi-exclamation-triangle-fill fs-3" style="color: var(--gw-orange);"></i>
        <div><h6 class="fw-bold mb-1">${escapeHTML(title)}</h6><p class="small text-white-50 mb-0">${escapeHTML(msg)}</p></div>
      </div>${preview}`;
    result.classList.remove("d-none");
  }

  // ---------- events ----------
  tabs.forEach((t) => t.addEventListener("click", () => setMode(t.dataset.mode)));

  input.addEventListener("input", () => { clearError(); autoDetect(input.value.trim()); });

  // Paste a link (Ctrl+V, right-click → Paste, or long-press on a phone) → download starts by itself.
  function startIfValid() {
    const url = input.value.trim();
    if (!busy && url && MODES[mode].pattern.test(url)) form.requestSubmit();
  }
  input.addEventListener("paste", () => setTimeout(startIfValid, 0));

  $("#clearBtn").addEventListener("click", () => {
    input.value = "";
    autoDetect("");
    result.classList.add("d-none");
    hideProgress();
    input.focus();
  });

  $("#pasteBtn").addEventListener("click", async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      input.value = text;
      autoDetect(text);
      if (MODES[mode].pattern.test(text)) form.requestSubmit();
      else input.focus();
    } catch {
      notify("Clipboard blocked – press Ctrl+V or long-press to paste.", "bi-clipboard-x");
    }
  });

  // drag & drop a link onto the card
  const card = $(".glass-card");
  ["dragenter", "dragover"].forEach((ev) => card.addEventListener(ev, (e) => { e.preventDefault(); card.classList.add("drop"); }));
  ["dragleave", "drop"].forEach((ev) => card.addEventListener(ev, () => card.classList.remove("drop")));
  card.addEventListener("drop", (e) => {
    e.preventDefault();
    const text = (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "").trim();
    if (text) { input.value = text; autoDetect(text); clearError(); startIfValid(); }
  });

  // spotlight that follows the cursor on the card
  card.addEventListener("pointermove", (e) => {
    const r = card.getBoundingClientRect();
    card.style.setProperty("--mx", `${e.clientX - r.left}px`);
    card.style.setProperty("--my", `${e.clientY - r.top}px`);
  });

  // keyboard: "/" focuses the link box
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement !== input) { e.preventDefault(); input.focus(); }
  });

  $("#historyList").addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    const item = loadHistory()[+li.dataset.i];
    setMode(MODES[item.mode] ? item.mode : "ig-video");
    input.value = item.url;
    autoDetect(item.url);
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  $("#clearHistory").addEventListener("click", () => { saveHistory([]); renderHistory(); });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    const url = input.value.trim();
    const cfg = MODES[mode];
    if (!url) return showError("Paste a link first.");
    if (YT_LINK.test(url)) return showError(YT_MSG);
    if (!cfg.pattern.test(url)) return showError(cfg.error);

    const isAudio = cfg.type === "audio";
    const ext = isAudio ? "mp3" : "mp4";

    setLoading(true);
    result.classList.add("d-none");
    setStep(0);
    try {
      const params = new URLSearchParams({
        url,
        platform: "instagram",
        type: isAudio ? "audio" : "video",
        quality: quality.value,
      });
      setTimeout(() => busy && setStep(1), 400);
      if (!navigator.onLine) throw Object.assign(new Error("Check your internet connection and try again."), { kind: "offline" });
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
      let res;
      try {
        res = await fetch(`/api/download?${params}`, { signal: ctrl.signal });
      } catch (netErr) {
        throw netErr.name === "AbortError"
          ? Object.assign(new Error("The request took too long. Try again, or pick a lower quality."), { kind: "timeout" })
          : Object.assign(new Error("Couldn't reach this site's server. Check your connection and try again."), { kind: "network" });
      } finally {
        clearTimeout(timer);
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw Object.assign(new Error(data.error || `Request failed (HTTP ${res.status}).`), {
          kind: data.kind || (res.status === 504 ? "timeout" : "unknown"),
          info: { title: data.title, author: data.author, thumbnail: data.thumbnail },
        });
      }

      renderResult(data, ext);
      addHistory(url, mode, data.title);

      // one file → start the download right away
      if (data.links?.length === 1) {
        const l = data.links[0];
        const name = safeName(l.filename || data.title);
        await directDownload(l.url, /\.\w{2,4}$/.test(name) ? name : `${name}.${ext}`);
      } else {
        hideProgress();
        notify("Pick a file to download", "bi-collection");
      }
    } catch (ex) {
      hideProgress();
      renderNotice(ERROR_TITLES[ex.kind] || "Couldn't fetch that link", ex.message || "Check the link and try again.", ex.info);
    } finally {
      setLoading(false);
    }
  });

  // ---------- scroll reveal ----------
  const io = new IntersectionObserver((entries) => entries.forEach((en) => {
    if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
  }), { threshold: 0.15 });
  document.querySelectorAll(".reveal").forEach((el) => io.observe(el));

  // navbar shadow on scroll
  const nav = $(".glass-nav");
  addEventListener("scroll", () => nav.classList.toggle("scrolled", scrollY > 20), { passive: true });

  // init
  setMode(mode);
  renderHistory();

  // Opening the site as /?url=<instagram link>[&type=audio] fills the box and starts the download.
  try {
    const qs = new URLSearchParams(location.search);
    const shared = qs.get("url");
    if (shared) {
      if (qs.get("type") === "audio") setMode("ig-audio");
      input.value = shared.trim();
      autoDetect(input.value);
      history.replaceState(null, "", location.pathname);
      setTimeout(startIfValid, 2800); // after the opening banner
    }
  } catch {}
})();
