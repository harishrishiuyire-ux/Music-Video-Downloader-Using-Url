/* =====================================================
   GrabWave – Listen Together (js/listen.js)
   One host plays songs in YouTube's embedded player; everyone in the
   room hears the same song at the same moment. Sync runs over
   Supabase Realtime (broadcast + presence). No database tables.
   ===================================================== */
(() => {
  "use strict";

  // Public project settings. The publishable key is meant to be in the browser.
  const SUPABASE_URL = "https://cfjziuxigqgdihpfimmd.supabase.co";
  const SUPABASE_KEY = "sb_publishable_vxOX4M_jY3r-uQWc3hqLpw_5MUXsTd4";

  const HEARTBEAT_MS = 4000;      // host re-sends the current state this often
  const DRIFT_LIMIT_S = 2;        // listeners re-seek when more than 2 s off
  const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  // ---------- DOM ----------
  const $ = (s) => document.querySelector(s);
  const toast = new bootstrap.Toast($("#toast"), { delay: 3200 });
  $("#year").textContent = new Date().getFullYear();

  const notify = (msg, icon = "bi-info-circle") => {
    $("#toastIcon").className = `bi ${icon}`;
    $("#toastMsg").textContent = msg;
    toast.show();
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- storage (wrapped: storage can throw) ----------
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };

  // ---------- identity ----------
  let myId = store.get("gw_uid");
  if (!myId) { myId = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2); store.set("gw_uid", myId); }
  $("#nameInput").value = store.get("gw_name") || "";

  // ---------- YouTube link parsing (same rules as the downloader) ----------
  const YT_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"];
  function youtubeId(raw) {
    let u;
    try { u = new URL(String(raw).trim()); } catch { return null; }
    const host = u.hostname.toLowerCase();
    if (!/^https?:$/.test(u.protocol) || !YT_HOSTS.includes(host)) return null;
    const parts = u.pathname.split("/").filter(Boolean);
    let id = null;
    if (host.endsWith("youtu.be")) id = parts[0];
    else if (parts[0] === "watch") id = u.searchParams.get("v");
    else if (["shorts", "embed", "live", "v"].includes(parts[0])) id = parts[1];
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  }

  // ---------- room state ----------
  let client = null, channel = null;
  let code = "", isHost = false, myName = "";
  let trustedHost = null;          // listeners accept state only from this host id
  let player = null, playerReady = false, unlocked = false;
  let pendingState = null;         // last state received before the player/autoplay was ready
  let heartbeat = null;
  const suggestions = [];

  // what the host is playing; listeners keep a copy
  let state = { hostId: null, song: null, playing: false, position: 0, queue: [] };

  // ---------- lobby ----------
  function lobbyError(msg) {
    const el = $("#lobbyError");
    el.textContent = msg;
    el.classList.toggle("d-none", !msg);
  }
  function readName() {
    const n = $("#nameInput").value.trim().slice(0, 24);
    if (!n) { lobbyError("Type your name first."); $("#nameInput").focus(); return null; }
    store.set("gw_name", n);
    return n;
  }
  function newCode() {
    const a = new Uint32Array(6);
    crypto.getRandomValues(a);
    return Array.from(a, (x) => CODE_CHARS[x % CODE_CHARS.length]).join("");
  }

  $("#createBtn").addEventListener("click", () => {
    const n = readName(); if (!n) return;
    const c = newCode();
    store.set(`gw_host_${c}`, myId);           // remember that this browser hosts this room
    enterRoom(c, n);
  });
  $("#joinForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const n = readName(); if (!n) return;
    const c = $("#codeInput").value.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(c)) return lobbyError("Room codes are 6 letters or numbers.");
    enterRoom(c, n);
  });
  $("#codeInput").addEventListener("input", () => lobbyError(""));

  // ---------- enter / leave ----------
  function enterRoom(c, n) {
    code = c; myName = n;
    isHost = store.get(`gw_host_${c}`) === myId;
    history.replaceState(null, "", `?room=${c}`);
    $("#lobby").classList.add("d-none");
    $("#room").classList.remove("d-none");
    $("#roomCode").textContent = c;
    const badge = $("#roleBadge");
    badge.textContent = isHost ? "You're the host" : "Listener";
    badge.className = `badge rounded-pill ${isHost ? "fmt-badge" : "pill-badge"}`;
    $("#hostControls").classList.toggle("d-none", !isHost);
    $("#listenerControls").classList.toggle("d-none", isHost);
    $("#searchHeading").textContent = isHost ? "Find a song" : "Suggest a song to the host";
    $("#suggestBox").classList.toggle("d-none", !isHost);
    $("#playerEmptyText").textContent = isHost ? "Search for a song to start the room." : "Waiting for the host to play something…";

    if (isHost) {
      // restore queue and song after a refresh
      try {
        const saved = JSON.parse(store.get(`gw_state_${c}`) || "null");
        if (saved) state = { ...state, ...saved, playing: false };
      } catch {}
      state.hostId = myId;
    } else {
      $("#startListening").classList.remove("d-none");
      setSync("Not started");
    }
    renderNow(); renderQueue();
    loadYouTube();
    connect();
  }

  $("#leaveBtn").addEventListener("click", () => {
    if (channel) channel.unsubscribe();
    location.href = "/listen.html";
  });

  $("#copyBtn").addEventListener("click", async () => {
    const link = `${location.origin}/listen.html?room=${code}`;
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ title: "Listen with me on GrabWave", text: `Join my room ${code}`, url: link });
      } else {
        await navigator.clipboard.writeText(link);
        notify("Invite link copied", "bi-clipboard-check");
      }
    } catch {
      prompt("Copy this invite link:", link);
    }
  });

  // ---------- realtime ----------
  function connect() {
    if (!window.supabase) { notify("Couldn't load the live sync library. Refresh the page.", "bi-wifi-off"); return; }
    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    channel = client.channel(`gw-room-${code}`, {
      config: { broadcast: { self: false }, presence: { key: myId } },
    });

    channel
      .on("broadcast", { event: "state" }, ({ payload }) => { if (!isHost) receiveState(payload); })
      .on("broadcast", { event: "sync_request" }, () => { if (isHost) sendState(); })
      .on("broadcast", { event: "suggest" }, ({ payload }) => { if (isHost) addSuggestion(payload); })
      .on("presence", { event: "sync" }, renderMembers)
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await channel.track({ name: myName, host: isHost, joined: Date.now() });
          if (isHost) {
            sendState();
            clearInterval(heartbeat);
            heartbeat = setInterval(() => { if (state.song) sendState(); }, HEARTBEAT_MS);
          } else {
            channel.send({ type: "broadcast", event: "sync_request", payload: { from: myId } });
          }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          notify("Lost the live connection. Retrying…", "bi-wifi-off");
        }
      });
  }

  function renderMembers() {
    const ps = channel.presenceState();
    const members = Object.entries(ps).map(([id, metas]) => ({ id, ...(metas[0] || {}) }))
      .sort((a, b) => (b.host - a.host) || (a.joined - b.joined));
    $("#memberCount").textContent = members.length;
    $("#memberList").innerHTML = members.map((m) =>
      `<li class="member-chip ${m.host ? "is-host" : ""}">
         ${m.host ? '<i class="bi bi-star-fill"></i>' : '<i class="bi bi-person-fill"></i>'}
         ${esc(m.name || "Guest")}${m.id === myId ? " (you)" : ""}</li>`).join("");
    if (!isHost) {
      const hostOnline = members.some((m) => m.host);
      if (!hostOnline) setSync("Host is offline");
    }
  }

  // ---------- host: broadcast ----------
  function currentPosition() {
    try { return playerReady && player.getCurrentTime ? player.getCurrentTime() : state.position; } catch { return state.position; }
  }
  function sendState() {
    if (!isHost || !channel) return;
    state.position = currentPosition();
    channel.send({ type: "broadcast", event: "state", payload: { ...state, hostId: myId } });
    store.set(`gw_state_${code}`, JSON.stringify({ song: state.song, queue: state.queue, position: state.position }));
  }

  function hostPlay(song) {
    state.song = song;
    state.position = 0;
    state.playing = true;
    renderNow();
    if (playerReady) player.loadVideoById({ videoId: song.id, startSeconds: 0 });
    sendState();
  }
  function hostNext() {
    const next = state.queue.shift();
    renderQueue();
    if (next) hostPlay(next);
    else {
      state.playing = false;
      if (playerReady) player.stopVideo();
      updatePlayButton();
      sendState();
      notify("The queue is empty. Add another song.", "bi-music-note-list");
    }
  }
  function addToQueue(song) {
    if (!state.song) return hostPlay(song);
    state.queue.push(song);
    renderQueue();
    sendState();
    notify(`Added “${song.title}” to the queue`, "bi-plus-circle");
  }

  $("#playPauseBtn").addEventListener("click", () => {
    if (!playerReady || !state.song) return;
    if (state.playing) player.pauseVideo(); else player.playVideo();
  });
  $("#skipBtn").addEventListener("click", hostNext);

  // ---------- host: suggestions ----------
  function addSuggestion(p) {
    if (!p?.song?.id || !/^[\w-]{11}$/.test(p.song.id)) return;
    if (suggestions.some((s) => s.song.id === p.song.id)) return;
    suggestions.unshift({ song: sanitizeSong(p.song), from: String(p.from || "Someone").slice(0, 24) });
    renderSuggestions();
    notify(`${suggestions[0].from} suggested “${suggestions[0].song.title}”`, "bi-lightbulb");
  }
  function renderSuggestions() {
    $("#suggestList").innerHTML = suggestions.length
      ? suggestions.map((s, i) => songRow(s.song, `from ${esc(s.from)}`,
          `<button class="btn btn-sm btn-ghost" data-act="sug-add" data-i="${i}" title="Add to queue"><i class="bi bi-plus-lg"></i></button>
           <button class="btn btn-sm btn-icon" data-act="sug-drop" data-i="${i}" title="Dismiss"><i class="bi bi-x-lg"></i></button>`)).join("")
      : '<li class="small text-white-50">No suggestions yet.</li>';
  }
  $("#suggestList").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const [s] = suggestions.splice(+b.dataset.i, 1);
    if (b.dataset.act === "sug-add" && s) addToQueue(s.song);
    renderSuggestions();
  });

  // ---------- listener: receive ----------
  function receiveState(p) {
    if (!p || !p.hostId) return;
    if (trustedHost && p.hostId !== trustedHost) return;   // ignore anyone pretending to be the host
    trustedHost = p.hostId;
    state = { ...state, song: p.song ? sanitizeSong(p.song) : null, playing: !!p.playing,
              position: +p.position || 0, queue: (p.queue || []).map(sanitizeSong) };
    state.receivedAt = performance.now();
    renderNow(); renderQueue();
    if (!unlocked || !playerReady) { pendingState = true; return; }
    applyState();
  }

  function targetTime() {
    return state.position + (state.playing ? (performance.now() - state.receivedAt) / 1000 : 0);
  }

  function applyState() {
    pendingState = null;
    if (!state.song) {
      if (playerReady) player.stopVideo();
      setSync("Waiting for the host");
      return;
    }
    const loaded = (() => { try { return player.getVideoData().video_id; } catch { return null; } })();
    if (loaded !== state.song.id) {
      if (state.playing) player.loadVideoById({ videoId: state.song.id, startSeconds: targetTime() });
      else player.cueVideoById({ videoId: state.song.id, startSeconds: state.position });
      setSync(state.playing ? "In sync" : "Paused by host");
      return;
    }
    const drift = Math.abs(player.getCurrentTime() - targetTime());
    if (drift > DRIFT_LIMIT_S) player.seekTo(targetTime(), true);
    const ps = player.getPlayerState();
    if (state.playing && ps !== YT.PlayerState.PLAYING && ps !== YT.PlayerState.BUFFERING) player.playVideo();
    if (!state.playing && ps === YT.PlayerState.PLAYING) player.pauseVideo();
    setSync(state.playing ? "In sync" : "Paused by host");
  }

  function setSync(t) {
    const el = $("#syncStatus");
    if (el) el.innerHTML = t ? `<i class="bi bi-broadcast me-1"></i>${esc(t)}` : "";
  }

  $("#startListening").addEventListener("click", () => {
    unlocked = true;                       // a tap lets the browser play sound
    $("#startListening").classList.add("d-none");
    if (playerReady) {
      player.setVolume(+$("#volume").value);
      if (pendingState) applyState(); else setSync(state.song ? "In sync" : "Waiting for the host");
    }
    if (channel) channel.send({ type: "broadcast", event: "sync_request", payload: { from: myId } });
  });
  $("#volume").addEventListener("input", (e) => { if (playerReady) player.setVolume(+e.target.value); });

  // ---------- YouTube player ----------
  function loadYouTube() {
    window.onYouTubeIframeAPIReady = createPlayer;
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => notify("Couldn't load the YouTube player. Check your connection.", "bi-exclamation-triangle");
    document.head.appendChild(s);
  }

  function createPlayer() {
    player = new YT.Player("player", {
      width: "100%", height: "100%",
      playerVars: {
        playsinline: 1, rel: 0, modestbranding: 1,
        controls: isHost ? 1 : 0,           // listeners follow the host and can't seek
        disablekb: isHost ? 0 : 1,
      },
      events: {
        onReady: () => {
          playerReady = true;
          $("#playPauseBtn").disabled = false;
          $("#skipBtn").disabled = false;
          if (isHost && state.song) {
            player.cueVideoById({ videoId: state.song.id, startSeconds: state.position || 0 });
            updatePlayButton();
          }
          if (!isHost && unlocked && pendingState) applyState();
        },
        onStateChange: (e) => {
          if (!isHost) {
            // a listener's video ended or was paused locally while the host is still playing → follow the host
            if (state.playing && e.data === YT.PlayerState.PAUSED && unlocked) setTimeout(applyState, 300);
            return;
          }
          if (e.data === YT.PlayerState.PLAYING) { state.playing = true; sendState(); }
          else if (e.data === YT.PlayerState.PAUSED) { state.playing = false; sendState(); }
          else if (e.data === YT.PlayerState.ENDED) { hostNext(); }
          updatePlayButton();
        },
        onError: (e) => {
          const why = { 2: "That link isn't valid.", 5: "This video can't play in the browser.",
                        100: "This video was removed or is private.",
                        101: "The owner doesn't allow this video to play on other sites.",
                        150: "The owner doesn't allow this video to play on other sites." }[e.data] || "This video can't be played.";
          notify(why + (isHost ? " Skipping to the next song." : ""), "bi-exclamation-triangle");
          if (isHost) setTimeout(hostNext, 800);
        },
      },
    });
  }

  function updatePlayButton() {
    $("#playPauseBtn").innerHTML = state.playing ? '<i class="bi bi-pause-fill"></i>' : '<i class="bi bi-play-fill"></i>';
  }

  // ---------- rendering ----------
  function sanitizeSong(s) {
    return {
      id: String(s?.id || "").slice(0, 11),
      title: String(s?.title || "Untitled").slice(0, 150),
      channel: String(s?.channel || "").slice(0, 80),
      thumbnail: /^https:\/\/i\.ytimg\.com\//.test(s?.thumbnail || "") ? s.thumbnail : `https://i.ytimg.com/vi/${String(s?.id || "").slice(0, 11)}/mqdefault.jpg`,
    };
  }

  function renderNow() {
    const s = state.song;
    $("#playerEmpty").classList.toggle("d-none", !!s);
    $("#nowTitle").textContent = s ? s.title : "—";
    $("#nowChannel").textContent = s ? s.channel : "";
    const t = $("#nowThumb");
    if (s) { t.src = s.thumbnail; t.classList.remove("d-none"); } else t.classList.add("d-none");
    updatePlayButton();
  }

  function songRow(s, sub, actions) {
    return `<li class="song-row">
      <img src="${esc(s.thumbnail)}" alt="" loading="lazy" />
      <div class="min-w-0 flex-grow-1">
        <div class="song-title text-truncate">${esc(s.title)}</div>
        <div class="small text-white-50 text-truncate">${sub || esc(s.channel)}</div>
      </div>
      <div class="d-flex gap-1 flex-none">${actions || ""}</div></li>`;
  }

  function renderQueue() {
    const q = state.queue;
    $("#queueEmpty").classList.toggle("d-none", q.length > 0);
    $("#queueList").innerHTML = q.map((s, i) => songRow(s, `${i + 1}. ${esc(s.channel)}`, isHost
      ? `<button class="btn btn-sm btn-ghost" data-act="q-play" data-i="${i}" title="Play now"><i class="bi bi-play-fill"></i></button>
         <button class="btn btn-sm btn-icon" data-act="q-del" data-i="${i}" title="Remove"><i class="bi bi-x-lg"></i></button>` : "")).join("");
  }
  $("#queueList").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]"); if (!b || !isHost) return;
    const [s] = state.queue.splice(+b.dataset.i, 1);
    if (b.dataset.act === "q-play" && s) hostPlay(s);
    renderQueue();
    sendState();
  });

  // ---------- search ----------
  let results = [];
  function searchMsg(t) {
    const el = $("#searchMsg");
    el.textContent = t || "";
    el.classList.toggle("d-none", !t);
  }

  $("#searchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = $("#searchInput").value.trim();
    if (!q) return;

    // A pasted YouTube link works without search.
    const id = youtubeId(q);
    if (id) {
      results = [sanitizeSong({ id, title: "YouTube video", channel: "Pasted link" })];
      renderResults();
      searchMsg("");
      fetchTitle(id);
      return;
    }

    searchMsg("Searching…");
    $("#searchResults").innerHTML = "";
    try {
      const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Search failed. Try again.");
      results = (d.results || []).map(sanitizeSong);
      searchMsg(results.length ? "" : "No songs found. Try other words.");
      renderResults();
    } catch (err) {
      searchMsg(err.message === "Failed to fetch" ? "Couldn't reach the search. Check your connection." : err.message);
    }
  });

  // title for pasted links, from YouTube's public oEmbed (no key needed)
  async function fetchTitle(id) {
    try {
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/watch?v=" + id)}`);
      if (!r.ok) return;
      const d = await r.json();
      const s = results.find((x) => x.id === id);
      if (s) { s.title = d.title || s.title; s.channel = d.author_name || s.channel; renderResults(); }
    } catch {}
  }

  function renderResults() {
    $("#searchResults").innerHTML = results.map((s, i) => songRow(s, null, isHost
      ? `<button class="btn btn-sm btn-grand" data-act="r-play" data-i="${i}" title="Play now for everyone"><i class="bi bi-play-fill"></i></button>
         <button class="btn btn-sm btn-ghost" data-act="r-queue" data-i="${i}" title="Add to queue"><i class="bi bi-plus-lg"></i></button>`
      : `<button class="btn btn-sm btn-ghost" data-act="r-suggest" data-i="${i}"><i class="bi bi-send me-1"></i>Suggest</button>`)).join("");
  }
  $("#searchResults").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const s = results[+b.dataset.i]; if (!s) return;
    if (b.dataset.act === "r-play" && isHost) hostPlay(s);
    else if (b.dataset.act === "r-queue" && isHost) addToQueue(s);
    else if (b.dataset.act === "r-suggest" && channel) {
      channel.send({ type: "broadcast", event: "suggest", payload: { song: s, from: myName } });
      b.disabled = true;
      b.innerHTML = '<i class="bi bi-check2 me-1"></i>Sent';
      notify("Suggestion sent to the host", "bi-send-check");
    }
  });

  // ---------- open straight into a room from an invite link ----------
  const invited = new URLSearchParams(location.search).get("room");
  if (invited && /^[A-Za-z0-9]{6}$/.test(invited)) {
    const c = invited.toUpperCase();
    $("#codeInput").value = c;
    const savedName = store.get("gw_name");
    if (savedName) enterRoom(c, savedName);
    else { $("#nameInput").focus(); lobbyError("Type your name, then press Join."); }
  }
})();
