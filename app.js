/**
 * BoroHop — Modern NYC Events Finder
 * Static web app for the Borough Hoppers Meetup group.
 */
(function() {
  "use strict";

  // Register PWA Service Worker for offline subway use
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch((err) => {
        console.warn("ServiceWorker registration failed:", err);
      });
    });
  }

  /* ============ State & Data ============ */
  let ALL_EVENTS = [];
  let lastFiltered = [];
  let GALLERY_ALBUMS = null;
  let activeAlbum = null;
  let userCoords = null; // { lat, lng } from Geolocation
  let filterNearMeActive = false;
  let imagesEnabled = true;
  let dateMode = "upcoming"; // "upcoming" | "past"
  let searchText = "";
  let pageIndex = 0;
  const EVENTS_PER_PAGE = 4;
  let pageBreaks = [0];

  // Saved events were removed; clear what older versions stored in this browser.
  try { localStorage.removeItem("borohop_saved_events"); } catch {}

  /* ============ Dark Mode Theme ============ */
  const THEME_KEY = "borohop_theme";
  const themeToggleBtn = document.getElementById("themeToggleBtn");
  const themeIcon = document.getElementById("themeIcon");
  const themeText = document.getElementById("themeText");

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") {
      applyTheme(saved === "dark");
    } else {
      const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
      applyTheme(prefersDark);
    }

    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
        if (!localStorage.getItem(THEME_KEY)) {
          applyTheme(e.matches);
        }
      });
    }
  }
  function applyTheme(isDark) {
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    if (themeIcon) themeIcon.textContent = isDark ? "☀️" : "🌙";
    if (themeText) themeText.textContent = isDark ? "Light" : "Dark";
  }
  if (themeToggleBtn) {
    themeToggleBtn.addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") === "dark";
      const next = !current;
      applyTheme(next);
      localStorage.setItem(THEME_KEY, next ? "dark" : "light");
    });
  }
  initTheme();

  /* ============ Toast Feedback ============ */
  let toastTimer = null;
  function showToast(msg) {
    const toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 2600);
  }

  /* ============ Share View & Deep Linking ============ */
  const shareBtn = document.getElementById("shareBtn");
  if (shareBtn) {
    shareBtn.addEventListener("click", () => {
      updateUrlState();
      if (navigator.clipboard) {
        navigator.clipboard.writeText(window.location.href).then(() => {
          showToast("🔗 Link copied to clipboard!");
        }).catch(() => {
          showToast("URL updated in address bar");
        });
      } else {
        showToast("URL updated in address bar");
      }
    });
  }

  /* ============ View Toggle Helpers & URL State ============ */
  const listLabel = document.getElementById("viewListLabel");
  const mapLabel = document.getElementById("viewMapLabel");
  const galleryLabel = document.getElementById("viewGalleryLabel");
  const ideasLabel = document.getElementById("viewIdeasLabel");
  const VIEW_MODES = ["list", "map", "gallery", "ideas"];
  const VIEW_TITLES = { gallery: "📸 Community Photo Gallery", ideas: "💡 Suggest & vote on hops" };

  function currentView() {
    return VIEW_MODES.find(m => document.body.classList.contains(`view-${m}`)) || "list";
  }

  function setViewMode(mode, pushHistory = false) {
    const validMode = VIEW_MODES.includes(mode) ? mode : "list";
    VIEW_MODES.forEach(m => document.body.classList.toggle(`view-${m}`, validMode === m));
    listLabel?.classList.toggle("active", validMode === "list");
    mapLabel?.classList.toggle("active", validMode === "map");
    galleryLabel?.classList.toggle("active", validMode === "gallery");
    ideasLabel?.classList.toggle("active", validMode === "ideas");
    const viewTitle = document.getElementById("controlsViewLabel");
    if (viewTitle && VIEW_TITLES[validMode]) viewTitle.textContent = VIEW_TITLES[validMode];

    const radio = document.querySelector(`input[name="viewMode"][value="${validMode}"]`);
    if (radio) radio.checked = true;

    if (validMode === "map" && typeof ensureMapAndRender === "function") ensureMapAndRender(lastFiltered);
    if (validMode === "gallery" && typeof initGalleryView === "function") initGalleryView();
    if (validMode === "ideas") initIdeasView();
    updateUrlState(pushHistory);
  }

  function updateUrlState(push = false) {
    const params = new URLSearchParams();
    if (dateMode !== "upcoming") params.set("mode", dateMode);
    if (searchText) params.set("q", searchText);
    if (typeMulti.values.size > 0) params.set("types", [...typeMulti.values].join(","));
    if (locMulti.values.size > 0) params.set("locs", [...locMulti.values].join(","));
    if (priceMulti.values.size > 0) params.set("prices", [...priceMulti.values].join(","));
    const viewMode = currentView();
    if (viewMode !== "list") params.set("view", viewMode);
    if (viewMode === "gallery") {
      const curParams = new URLSearchParams(window.location.search);
      if (activeAlbum && activeAlbum.id) {
        params.set("album", activeAlbum.id);
      }
      if (curParams.get("key")) params.set("key", curParams.get("key"));
    }

    const newUrl = window.location.pathname + (params.toString() ? "?" + params.toString() : "");
    const currentUrl = window.location.pathname + window.location.search;
    if (newUrl !== currentUrl) {
      if (push) {
        window.history.pushState({ view: viewMode, album: activeAlbum ? activeAlbum.id : null }, "", newUrl);
      } else {
        window.history.replaceState({ view: viewMode, album: activeAlbum ? activeAlbum.id : null }, "", newUrl);
      }
    }
  }

  function applyUrlParams() {
    const params = new URLSearchParams(window.location.search);
    if (params.get("mode")) {
      dateMode = params.get("mode") === "past" ? "past" : "upcoming";
      document.querySelectorAll(".dms-btn").forEach(b => {
        b.classList.toggle("active", b.dataset.mode === dateMode);
      });
    }
    if (params.get("q")) {
      searchText = params.get("q");
      document.getElementById("searchBox").value = searchText;
    }
    if (params.get("types")) {
      const types = params.get("types").split(",");
      types.map(toGroupKey).filter(Boolean).forEach(g => typeMulti.values.add(g));
      typeMulti.refreshLabel();
    }
    if (params.get("locs")) {
      const locs = params.get("locs").split(",");
      locs.forEach(l => locMulti.values.add(l));
      locMulti.refreshLabel();
    }
    if (params.get("prices")) {
      const prices = params.get("prices").split(",");
      prices.forEach(p => priceMulti.values.add(p));
      priceMulti.refreshLabel();
    }

    const viewParam = params.get("view") || "list";
    const albumParam = params.get("album");
    if (GALLERY_ALBUMS) {
      activeAlbum = albumParam ? (GALLERY_ALBUMS.find(a => a.id === albumParam) || null) : null;
    }
    setViewMode(viewParam, false);
  }

  /* ============ Category Colors & Emojis ============ */
  const TYPE_COLORS = {
    "Board Games": "#8D6E63",
    "Concerts": "#6A1B9A",
    "Culture": "#B8860B",
    "Dance": "#D81B60",
    "EDM": "#7C4DFF",
    "Field Trip": "#EF6C00",
    "Film": "#37474F",
    "Food": "#E64A19",
    "Museums": "#1A237E",
    "Nature": "#2E7D32",
    "Sports": "#1565C0",
    "Theatre": "#AD1457"
  };
  const TYPE_EMOJIS = {
    "Board Games": "🎲",
    "Concerts": "🎤",
    "Culture": "🎨",
    "Dance": "💃",
    "EDM": "🎧",
    "Field Trip": "🚌",
    "Film": "🎬",
    "Food": "🍔",
    "Museums": "🏛️",
    "Nature": "🌳",
    "Sports": "⚽",
    "Theatre": "🎭"
  };
  function typeColor(t) { return TYPE_COLORS[t] || "#5B584F"; }
  function typeEmoji(t) { return TYPE_EMOJIS[t] || "📍"; }

  /* Broad groups shown in the UI; data keeps the fine-grained Meetup-derived types. */
  const CATEGORY_GROUPS = [
    { key: "Food", label: "Food & Drinks", emoji: "🍜", types: ["Food"] },
    { key: "Shows", label: "Film & Shows", emoji: "🎬", types: ["Film", "Theatre", "Concerts"] },
    { key: "Outdoors", label: "Outdoors", emoji: "🌳", types: ["Nature", "Sports"] },
    { key: "Culture", label: "Culture & Games", emoji: "🎨", types: ["Culture", "Museums", "Board Games"] },
    { key: "Nightlife", label: "Nightlife", emoji: "💃", types: ["Dance", "EDM"] },
    { key: "Trips", label: "Trips", emoji: "✈️", types: ["Field Trip"] },
  ];
  const GROUP_BY_KEY = Object.fromEntries(CATEGORY_GROUPS.map(g => [g.key, g]));
  const GROUP_OF_TYPE = Object.fromEntries(CATEGORY_GROUPS.flatMap(g => g.types.map(t => [t, g.key])));
  function eventGroups(ev) {
    return [...new Set((ev.types || []).map(t => GROUP_OF_TYPE[t]).filter(Boolean))];
  }
  // Accepts a group key or a legacy type name (old shared links used ?types=Board%20Games)
  function toGroupKey(v) { return GROUP_BY_KEY[v] ? v : GROUP_OF_TYPE[v]; }
  function primaryType(ev) { return [...(ev.types || ["Culture"])].sort()[0]; }

  /* ============ Real MTA Subway Bullet Colors ============ */
  const LINE_COLORS = {
    "1":{bg:"#EE352E",fg:"#fff",group:1}, "2":{bg:"#EE352E",fg:"#fff",group:1}, "3":{bg:"#EE352E",fg:"#fff",group:1},
    "4":{bg:"#00933C",fg:"#fff",group:2}, "5":{bg:"#00933C",fg:"#fff",group:2}, "6":{bg:"#00933C",fg:"#fff",group:2},
    "7":{bg:"#B933AD",fg:"#fff",group:3},
    "A":{bg:"#0039A6",fg:"#fff",group:4}, "C":{bg:"#0039A6",fg:"#fff",group:4}, "E":{bg:"#0039A6",fg:"#fff",group:4},
    "B":{bg:"#FF6319",fg:"#fff",group:5}, "D":{bg:"#FF6319",fg:"#fff",group:5}, "F":{bg:"#FF6319",fg:"#fff",group:5}, "M":{bg:"#FF6319",fg:"#fff",group:5},
    "G":{bg:"#6CBE45",fg:"#000",group:6},
    "J":{bg:"#996633",fg:"#fff",group:7}, "Z":{bg:"#996633",fg:"#fff",group:7},
    "L":{bg:"#A7A9AC",fg:"#000",group:8},
    "N":{bg:"#FCCC0A",fg:"#000",group:9}, "Q":{bg:"#FCCC0A",fg:"#000",group:9}, "R":{bg:"#FCCC0A",fg:"#000",group:9}, "W":{bg:"#FCCC0A",fg:"#000",group:9},
    "S":{bg:"#808183",fg:"#fff",group:10}
  };
  function subwayBullets(lines) {
    if (!lines || !lines.length) return "";
    const sorted = [...lines].sort((a,b) => (LINE_COLORS[a]?.group || 99) - (LINE_COLORS[b]?.group || 99) || a.localeCompare(b));
    return sorted.map(l => {
      const c = LINE_COLORS[l] || {bg:"#5B584F",fg:"#fff"};
      return `<span class="subway-bullet" style="background:${c.bg};color:${c.fg}">${escapeAttr(l)}</span>`;
    }).join("");
  }

  /* ============ Directions: Google Maps ============ */
  function googleMapsDirectionsUrl(ev) {
    const dest = (ev.locationName ? ev.locationName + ", " : "") + (ev.address || "");
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
  }

  /* ============ Date & Time Formatting ============ */
  const pad = n => String(n).padStart(2,"0");
  const ymd = (y,m,d) => `${y}-${pad(m+1)}-${pad(d)}`;
  const todayObj = new Date();
  const todayISO = ymd(todayObj.getFullYear(), todayObj.getMonth(), todayObj.getDate());
  const MONTH_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sept","Oct","Nov","Dec"];
  const DOW_FULL = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];

  function ordinalSuffix(n) {
    const v = n % 100;
    if (v >= 11 && v <= 13) return "th";
    switch(n % 10) {
      case 1: return "st";
      case 2: return "nd";
      case 3: return "rd";
      default: return "th";
    }
  }
  function fmtDayCompact(iso) {
    if (!iso) return "";
    const [y,m,d] = iso.split("-").map(Number);
    const dow = DOW_FULL[new Date(y,m-1,d).getDay()];
    return `${dow}, ${MONTH_SHORT[m-1]} ${d}${ordinalSuffix(d)}`;
  }
  function to12(hhmm) {
    if (!hhmm) return { h12: 12, mm: "", period: "pm" };
    const [h,m] = hhmm.split(":").map(Number);
    const period = h >= 12 ? "pm" : "am";
    let h12 = h % 12; if (h12 === 0) h12 = 12;
    const mm = m === 0 ? "" : ":" + pad(m);
    return { h12, mm, period };
  }
  function timeCell(ev) {
    if (!ev.startTime || !ev.endTime) return "";
    const s = to12(ev.startTime), e = to12(ev.endTime);
    const startStr = `${s.h12}${s.mm}`;
    const endStr = `${e.h12}${e.mm}${e.period}`;
    return s.period === e.period ? `${startStr} to ${endStr}` : `${startStr}${s.period} to ${endStr}`;
  }
  function fmtDayShort(iso) {
    const [y,m,d] = iso.split("-").map(Number);
    return new Date(y, m-1, d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  }
  function fmt12(hhmm) {
    const t = to12(hhmm);
    return `${t.h12}${t.mm}${t.period}`;
  }
  // A trip or overnight stay: ends on a later day and lasts 12+ hours.
  // (A 9pm–1am night out also ends "tomorrow" but still reads best as one date.)
  function isMultiDay(ev) {
    if (!ev.end || ev.end === ev.start) return false;
    const [sy,sm,sd] = ev.start.split("-").map(Number);
    const [ey,em,ed] = ev.end.split("-").map(Number);
    const [sh,smin] = (ev.startTime || "00:00").split(":").map(Number);
    const [eh,emin] = (ev.endTime || "23:59").split(":").map(Number);
    const hours = (new Date(ey, em-1, ed, eh, emin) - new Date(sy, sm-1, sd, sh, smin)) / 3600000;
    return hours >= 12;
  }
  function dateLine(ev) {
    return isMultiDay(ev) ? `${fmtDayShort(ev.start)} – ${fmtDayShort(ev.end)}` : fmtDayCompact(ev.start);
  }
  function timeLine(ev) {
    if (isMultiDay(ev)) {
      if (!ev.startTime || !ev.endTime) return "";
      return `Starts ${fmt12(ev.startTime)} · Ends ${fmt12(ev.endTime)}`;
    }
    return timeCell(ev);
  }

  // forecast.weather.gov only covers the US; Canada trips (Montreal, Quebec City) get Windy instead.
  function isUSCoord(lat, lng) {
    if (lat < 24 || lat > 49.4 || lng < -125 || lng > -66.9) return false;
    // East of the Great Plains the border dips to ~45°N, except for northern Maine.
    if (lng > -95 && lat > 45.02) return lng > -71.08 && lat < 47.46;
    return true;
  }
  function forecastUrl(ev) {
    if (!ev.lat || !ev.lng) return null;
    return isUSCoord(ev.lat, ev.lng)
      ? `https://forecast.weather.gov/MapClick.php?lat=${ev.lat}&lon=${ev.lng}`
      : `https://www.windy.com/${ev.lat.toFixed(3)}/${ev.lng.toFixed(3)}`;
  }

  function isUpcoming(ev) {
    const evEnd = ev.end || ev.start;
    if (evEnd > todayISO) return true;
    if (evEnd < todayISO) return false;
    // same day: compare time + 1 hr
    if (!ev.endTime) return true;
    const [h, m] = ev.endTime.split(":").map(Number);
    const endMinutes = h * 60 + m + 60;
    const nowMinutes = todayObj.getHours() * 60 + todayObj.getMinutes();
    return endMinutes >= nowMinutes;
  }

  /* ============ Calendar Export (Google & Apple .ics) ============ */
  function nyWallTimeToUTC(y, mo, d, hh, mm) {
    const guess = new Date(Date.UTC(y, mo-1, d, hh, mm));
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", hour12: false,
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"
    });
    const p = Object.fromEntries(fmt.formatToParts(guess).map(x=>[x.type,x.value]));
    const nyReadAsUTC = Date.UTC(+p.year, +p.month-1, +p.day, (+p.hour)%24, +p.minute, +p.second);
    const diff = nyReadAsUTC - guess.getTime();
    return new Date(guess.getTime() - diff);
  }

  function getEventUTCRange(ev) {
    const [y, mo, d] = ev.start.split("-").map(Number);
    const [ey, emo, ed] = (ev.end || ev.start).split("-").map(Number);
    const [sh, sm] = (ev.startTime || "19:00").split(":").map(Number);
    const [eh, em] = (ev.endTime || "21:00").split(":").map(Number);
    return {
      startUTC: nyWallTimeToUTC(y, mo, d, sh, sm),
      endUTC: nyWallTimeToUTC(ey, emo, ed, eh, em)
    };
  }

  function googleCalendarUrl(ev) {
    const { startUTC, endUTC } = getEventUTCRange(ev);
    const fmt = dt => dt.toISOString().replace(/[-:]/g,"").split(".")[0] + "Z";
    const details = [
      ev.name,
      "",
      `Location: ${ev.locationName ? ev.locationName + ' - ' : ''}${ev.address}`,
      ev.thingsToKnow ? `Note: ${ev.thingsToKnow}` : "",
      ev.rsvpUrl ? `RSVP: ${ev.rsvpUrl}` : "",
      `Google Maps: ${googleMapsDirectionsUrl(ev)}`
    ].filter(Boolean).join("\n");

    const params = new URLSearchParams({
      action: "TEMPLATE",
      text: ev.name,
      dates: `${fmt(startUTC)}/${fmt(endUTC)}`,
      details,
      location: ev.address || ""
    });
    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  }

  function downloadIcsFile(ev) {
    const { startUTC, endUTC } = getEventUTCRange(ev);
    const fmt = dt => dt.toISOString().replace(/[-:]/g,"").split(".")[0] + "Z";
    const uid = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}@borohop.org`;
    const cleanStr = str => (str || "").replace(/[,;\\]/g, "\\$&").replace(/\n/g, "\\n");

    const icsContent = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//BoroHop//Events Finder//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(startUTC)}`,
      `DTEND:${fmt(endUTC)}`,
      `SUMMARY:${cleanStr(ev.name)}`,
      `DESCRIPTION:${cleanStr((ev.thingsToKnow ? ev.thingsToKnow + "\\n\\n" : "") + (ev.rsvpUrl ? "RSVP: " + ev.rsvpUrl : ""))}`,
      `LOCATION:${cleanStr(ev.address || ev.locationName)}`,
      ev.rsvpUrl ? `URL:${ev.rsvpUrl}` : "",
      "END:VEVENT",
      "END:VCALENDAR"
    ].filter(Boolean).join("\r\n");

    const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${ev.name.replace(/[^a-zA-Z0-9]/g, "_").slice(0, 30)}.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast("Downloaded .ics for Apple / Outlook Calendar");
  }

  /* ============ Geolocation: Haversine Distance ============ */
  function haversineMiles(lat1, lon1, lat2, lon2) {
    const R = 3958.8; // Radius in miles
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
  }

  function toggleNearMe() {
    if (filterNearMeActive) {
      filterNearMeActive = false;
      document.getElementById("chipNearMe").classList.remove("active");
      applyFilters();
      return;
    }
    if (!navigator.geolocation) {
      showToast("Geolocation is not supported by your browser");
      return;
    }
    showToast("Finding your location…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        userCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        filterNearMeActive = true;
        document.getElementById("chipNearMe").classList.add("active");
        showToast("📍 Sorted by closest distance!");
        applyFilters();
      },
      (err) => {
        showToast("Location access denied or unavailable");
        console.warn(err);
      },
      { timeout: 8000 }
    );
  }

  /* ============ Quick Preset Chips Handler ============ */
  function updatePresetChipsUI() {
    const chipAll = document.getElementById("chipAll");
    const chipWeekend = document.getElementById("chipWeekend");
    const chipFree = document.getElementById("chipFree");
    const chipNearMe = document.getElementById("chipNearMe");
    if (chipNearMe) chipNearMe.classList.toggle("active", filterNearMeActive);
    if (chipFree) chipFree.classList.toggle("active", priceMulti.values.size === 1 && priceMulti.values.has("free"));
    if (chipWeekend) chipWeekend.classList.toggle("active", datesPicker.isWeekend());
    datesPicker.refreshLabel();

    renderCategoryChips();
    renderActiveFilterChips();

    const anyPresetActive = filterNearMeActive || (priceMulti.values.size > 0) || (typeMulti.values.size > 0) || (locMulti.values.size > 0) || (datesPicker.selected.size > 0) || Boolean(searchText);
    if (chipAll) chipAll.classList.toggle("active", !anyPresetActive);
  }

  let hopToLocation = null; // set by initPresetChips; used by the hero subway stations
  let toggleCategoryGroup = null; // set by initPresetChips; used by the dynamic category chips

  /* Category chips: only groups with events in the current Upcoming/Past view, with counts. */
  function renderCategoryChips() {
    const wrap = document.getElementById("categoryChips");
    if (!wrap || !ALL_EVENTS.length) return;
    const inMode = ALL_EVENTS.filter(ev => (dateMode === "upcoming") === isUpcoming(ev));
    const counts = {};
    inMode.forEach(ev => eventGroups(ev).forEach(g => { counts[g] = (counts[g] || 0) + 1; }));
    const only = typeMulti.values.size === 1 ? [...typeMulti.values][0] : null;
    const html = CATEGORY_GROUPS
      .filter(g => counts[g.key] || only === g.key)
      .sort((a, b) => (counts[b.key] || 0) - (counts[a.key] || 0))
      .map(g => `<button type="button" class="chip${only === g.key ? " active" : ""}" data-group="${g.key}" aria-pressed="${only === g.key}">${g.emoji} ${escapeAttr(g.label)} <span class="chip-count">${counts[g.key] || 0}</span></button>`)
      .join("");
    if (wrap._html !== html) {
      wrap._html = html;
      wrap.innerHTML = html;
      wrap.querySelectorAll("[data-group]").forEach(b => b.addEventListener("click", () => toggleCategoryGroup && toggleCategoryGroup(b.dataset.group)));
    }
  }

  /* Removable chips for filters with no chip of their own: boroughs (from the hero line or a link),
     price ranges other than Free, and multi-category picks from old shared links. */
  function renderActiveFilterChips() {
    const wrap = document.getElementById("activeFilterChips");
    if (!wrap) return;
    const items = [];
    locMulti.values.forEach(v => items.push({ kind: "loc", v, label: `📍 ${v}` }));
    if (!(priceMulti.values.size === 1 && priceMulti.values.has("free"))) {
      priceMulti.values.forEach(v => {
        const b = PRICE_BUCKETS.find(x => x.value === v);
        if (b) items.push({ kind: "price", v, label: `💲 ${b.label}` });
      });
    }
    if (typeMulti.values.size > 1) {
      typeMulti.values.forEach(v => { const g = GROUP_BY_KEY[v]; if (g) items.push({ kind: "type", v, label: `${g.emoji} ${g.label}` }); });
    }
    const html = items.map(it => `<button type="button" class="chip active chip-removable" data-kind="${it.kind}" data-v="${escapeAttr(it.v)}" aria-label="Remove filter ${escapeAttr(it.label)}">${escapeAttr(it.label)} <span aria-hidden="true">×</span></button>`).join("");
    if (wrap._html === html) return;
    wrap._html = html;
    wrap.innerHTML = html;
    wrap.querySelectorAll(".chip-removable").forEach(b => b.addEventListener("click", () => {
      const set = { loc: locMulti, price: priceMulti, type: typeMulti }[b.dataset.kind];
      set.values.delete(b.dataset.v);
      applyFilters();
      updateUrlState();
    }));
  }

  function initPresetChips() {
    const chipAll = document.getElementById("chipAll");
    const chipWeekend = document.getElementById("chipWeekend");
    const chipFree = document.getElementById("chipFree");
    const chipNearMe = document.getElementById("chipNearMe");

    function toggleCategory(catName) {
      if (typeMulti.values.has(catName) && typeMulti.values.size === 1) {
        typeMulti.clear();
      } else {
        typeMulti.clear();
        typeMulti.values.add(catName);
        typeMulti.refreshLabel();
      }
      applyFiltersBtnEl?.classList.remove("has-pending");
      updatePresetChipsUI();
      applyFilters();
      updateUrlState();
    }

    function toggleLocation(locName) {
      if (locMulti.values.has(locName) && locMulti.values.size === 1) {
        locMulti.clear();
      } else {
        locMulti.clear();
        locMulti.values.add(locName);
        locMulti.refreshLabel();
      }
      applyFiltersBtnEl?.classList.remove("has-pending");
      updatePresetChipsUI();
      applyFilters();
      updateUrlState();
    }

    hopToLocation = toggleLocation;
    toggleCategoryGroup = toggleCategory;

    if (chipAll) {
      chipAll.addEventListener("click", () => {
        filterNearMeActive = false;
        datesPicker.clear();
        typeMulti.clear();
        priceMulti.clear();
        locMulti.clear();
        searchText = "";
        const sb = document.getElementById("searchBox");
        if (sb) sb.value = "";
        const csb = document.getElementById("clearSearchBtn");
        if (csb) csb.hidden = true;
        document.querySelectorAll(".chip:not(.chip-more-filters)").forEach(c => c.classList.remove("active"));
        chipAll.classList.add("active");
        applyFiltersBtnEl?.classList.remove("has-pending");
        applyFilters();
        updateUrlState();
        showToast("✨ Showing all events");
      });
    }

    if (chipWeekend) {
      chipWeekend.addEventListener("click", () => {
        if (datesPicker.selected.size > 0) {
          datesPicker.clear();
        } else {
          datesPicker.selectWeekend();
        }
        applyFiltersBtnEl?.classList.remove("has-pending");
        updatePresetChipsUI();
        applyFilters();
        updateUrlState();
      });
    }

    if (chipFree) {
      chipFree.addEventListener("click", () => {
        if (priceMulti.values.has("free") && priceMulti.values.size === 1) {
          priceMulti.clear();
        } else {
          priceMulti.clear();
          priceMulti.values.add("free");
          priceMulti.refreshLabel();
        }
        applyFiltersBtnEl?.classList.remove("has-pending");
        updatePresetChipsUI();
        applyFilters();
        updateUrlState();
      });
    }

    if (chipNearMe) {
      chipNearMe.addEventListener("click", () => {
        toggleNearMe();
        updatePresetChipsUI();
      });
    }
  }

  /* ============ Multi-Select Component ============ */
  // With no btn/pop it runs headless: just the selection, driven by chips, hero stations and URL params.
  function makeMultiSelect({ btn, pop, title, allLabel, sections, onChange }) {
    const selected = new Set();
    if (!btn || !pop) {
      return { get values() { return selected; }, clear() { selected.clear(); }, refreshLabel() {} };
    }

    function refreshLabel() {
      if (selected.size === 0) {
        btn.textContent = allLabel;
      } else if (selected.size <= 2) {
        const labels = [];
        sections.forEach(s => s.items.forEach(it => {
          if (selected.has(it.value)) labels.push(it.label);
        }));
        btn.textContent = labels.join(", ") || allLabel;
      } else {
        btn.textContent = `${selected.size} selected`;
      }
    }

    function renderPop() {
      let html = `<div class="pop-header">
        <span class="pop-title">${title || allLabel}</span>
        <button type="button" class="pop-close-btn" aria-label="Close">×</button>
      </div><div class="ms-list">`;

      sections.forEach(sec => {
        if (sec.title) html += `<div style="font-size:11px;font-weight:700;color:var(--ink-soft);margin-top:6px;">${sec.title}</div>`;
        sec.items.forEach(it => {
          const checked = selected.has(it.value) ? "checked" : "";
          const emoji = it.emoji ? `<span style="margin-right:4px;">${it.emoji}</span>` : "";
          html += `<label class="ms-item">
            <input type="checkbox" value="${escapeAttr(it.value)}" ${checked}>
            <span>${emoji}${escapeAttr(it.label)}</span>
          </label>`;
        });
      });

      html += `</div>
      <div style="margin-top:14px;display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="pop-apply-btn pill-btn primary">Apply</button>
      </div>`;

      pop.innerHTML = html;

      pop.querySelector(".pop-close-btn")?.addEventListener("click", close);
      pop.querySelector(".pop-apply-btn")?.addEventListener("click", close);

      pop.querySelectorAll('input[type="checkbox"]').forEach(cb => {
        cb.addEventListener("change", () => {
          if (cb.checked) selected.add(cb.value);
          else selected.delete(cb.value);
          refreshLabel();
          applyFilters();
          updateUrlState();
          updatePresetChipsUI();
          if (onChange) onChange();
        });
      });
    }

    function open() {
      renderPop();
      pop.hidden = false;
      btn.setAttribute("aria-expanded", "true");
    }
    function close() {
      pop.hidden = true;
      btn.setAttribute("aria-expanded", "false");
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pop.hidden) {
        if (closeActivePopover) closeActivePopover();
        open();
        closeActivePopover = close;
      } else {
        close();
        closeActivePopover = null;
      }
    });

    document.addEventListener("click", (e) => {
      if (!pop.hidden && !pop.contains(e.target) && e.target !== btn) {
        close();
        if (closeActivePopover === close) closeActivePopover = null;
      }
    });

    return {
      get values() { return selected; },
      clear() { selected.clear(); refreshLabel(); },
      refreshLabel
    };
  }

  /* ============ Calendar Date Picker Component ============ */
  let closeActivePopover = null;

  function makeDateRangeCalendar({ btn, pop, onChange }) {
    const selected = new Set();
    let currentYear = todayObj.getFullYear();
    let currentMonth = todayObj.getMonth();

    function weekendDates() {
      const out = [];
      let d = new Date();
      // find next Friday (or today if Fri/Sat/Sun)
      while (d.getDay() !== 5) {
        d.setDate(d.getDate() + 1);
      }
      for (let i = 0; i < 3; i++) {
        const cd = new Date(d);
        cd.setDate(cd.getDate() + i);
        out.push(ymd(cd.getFullYear(), cd.getMonth(), cd.getDate()));
      }
      return out;
    }
    function isWeekend() {
      const wk = weekendDates();
      return selected.size === wk.length && wk.every(d => selected.has(d));
    }

    // The Dates chip: "📅 Dates" until a custom pick, then the picked days. The weekend preset has its own chip.
    function refreshLabel() {
      const custom = selected.size > 0 && !isWeekend();
      btn.classList.toggle("active", custom);
      if (!custom) {
        btn.textContent = "📅 Dates";
      } else if (selected.size <= 2) {
        btn.textContent = "📅 " + [...selected].sort().map(fmtDayShort).join(", ");
      } else {
        btn.textContent = `📅 ${selected.size} days`;
      }
    }

    function selectWeekend() {
      selected.clear();
      weekendDates().forEach(d => selected.add(d));
      refreshLabel();
      showToast("Selected this coming weekend");
    }

    function renderCalendar() {
      let html = `<div class="pop-header">
        <span class="pop-title">Select Dates</span>
        <button type="button" class="pop-close-btn" aria-label="Close">×</button>
      </div>
      <div class="cal-presets">
        <button type="button" class="cal-preset-btn" id="calTodayBtn">Today</button>
        <button type="button" class="cal-preset-btn" id="calWeekendBtn">This Weekend</button>
        <button type="button" class="cal-preset-btn" id="calNextTwoWeeksBtn">Next 2 Weeks</button>
        <button type="button" class="cal-preset-btn" id="calClearBtn">Clear Dates</button>
      </div>
      <div class="cal-grid-header">
        <button type="button" class="cal-nav-btn" id="calPrevMonthBtn">‹</button>
        <span class="cal-month-title">${MONTH_SHORT[currentMonth]} ${currentYear}</span>
        <button type="button" class="cal-nav-btn" id="calNextMonthBtn">›</button>
      </div>
      <table class="cal-table">
        <thead>
          <tr><th>Su</th><th>Mo</th><th>Tu</th><th>We</th><th>Th</th><th>Fr</th><th>Sa</th></tr>
        </thead>
        <tbody>`;

      const firstDay = new Date(currentYear, currentMonth, 1).getDay();
      const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
      let dateNum = 1;

      for (let w = 0; w < 6; w++) {
        html += "<tr>";
        for (let dow = 0; dow < 7; dow++) {
          if ((w === 0 && dow < firstDay) || dateNum > daysInMonth) {
            html += '<td class="cal-day-cell empty-day"></td>';
          } else {
            const iso = ymd(currentYear, currentMonth, dateNum);
            const isSel = selected.has(iso) ? "selected" : "";
            html += `<td class="cal-day-cell ${isSel}" data-date="${iso}">${dateNum}</td>`;
            dateNum++;
          }
        }
        html += "</tr>";
        if (dateNum > daysInMonth) break;
      }

      html += `</tbody></table>
      <div style="margin-top:14px;display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="pill-btn primary" id="calDoneBtn">Apply</button>
      </div>`;

      pop.innerHTML = html;

      pop.querySelector(".pop-close-btn")?.addEventListener("click", close);
      pop.querySelector("#calDoneBtn")?.addEventListener("click", close);

      pop.querySelector("#calPrevMonthBtn")?.addEventListener("click", () => {
        currentMonth--;
        if (currentMonth < 0) { currentMonth = 11; currentYear--; }
        renderCalendar();
      });
      pop.querySelector("#calNextMonthBtn")?.addEventListener("click", () => {
        currentMonth++;
        if (currentMonth > 11) { currentMonth = 0; currentYear++; }
        renderCalendar();
      });

      pop.querySelector("#calTodayBtn")?.addEventListener("click", () => {
        selected.clear();
        selected.add(todayISO);
        refreshLabel();
        applyFilters();
        updateUrlState();
        updatePresetChipsUI();
        if (onChange) onChange();
        renderCalendar();
      });

      pop.querySelector("#calWeekendBtn")?.addEventListener("click", () => {
        selectWeekend();
        applyFilters();
        updateUrlState();
        updatePresetChipsUI();
        if (onChange) onChange();
        renderCalendar();
      });

      pop.querySelector("#calNextTwoWeeksBtn")?.addEventListener("click", () => {
        selected.clear();
        for (let i = 0; i < 14; i++) {
          const d = new Date();
          d.setDate(d.getDate() + i);
          selected.add(ymd(d.getFullYear(), d.getMonth(), d.getDate()));
        }
        refreshLabel();
        applyFilters();
        updateUrlState();
        updatePresetChipsUI();
        if (onChange) onChange();
        renderCalendar();
      });

      pop.querySelector("#calClearBtn")?.addEventListener("click", () => {
        selected.clear();
        refreshLabel();
        applyFilters();
        updateUrlState();
        updatePresetChipsUI();
        if (onChange) onChange();
        renderCalendar();
      });

      pop.querySelectorAll(".cal-day-cell[data-date]").forEach(cell => {
        cell.addEventListener("click", () => {
          const iso = cell.dataset.date;
          if (selected.has(iso)) selected.delete(iso);
          else selected.add(iso);
          refreshLabel();
          applyFilters();
          updateUrlState();
          updatePresetChipsUI();
          if (onChange) onChange();
          renderCalendar();
        });
      });
    }

    function open() {
      renderCalendar();
      pop.hidden = false;
      btn.setAttribute("aria-expanded", "true");
    }
    function close() {
      pop.hidden = true;
      btn.setAttribute("aria-expanded", "false");
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pop.hidden) {
        if (closeActivePopover) closeActivePopover();
        open();
        closeActivePopover = close;
      } else {
        close();
        closeActivePopover = null;
      }
    });

    document.addEventListener("click", (e) => {
      if (!pop.hidden && !pop.contains(e.target) && e.target !== btn) {
        close();
        if (closeActivePopover === close) closeActivePopover = null;
      }
    });

    return {
      get selected() { return selected; },
      clear() { selected.clear(); refreshLabel(); },
      selectWeekend,
      isWeekend,
      refreshLabel
    };
  }

  /* ============ Filter Initialization ============ */
  const applyFiltersBtnEl = null; // the old filter drawer's Apply button; kept so preset handlers stay simple
  function markFiltersPending() {}

  const datesPicker = makeDateRangeCalendar({
    btn: document.getElementById("datesChip"),
    pop: document.getElementById("datesPop"),
    onChange: markFiltersPending
  });

  const typeMulti = makeMultiSelect({
    btn: null,
    pop: null,
    title: "Categories",
    allLabel: "All categories",
    onChange: markFiltersPending,
    sections: [{
      items: CATEGORY_GROUPS.map(g => ({ value: g.key, label: g.label, emoji: g.emoji }))
    }]
  });

  const PRICE_BUCKETS = [
    { value: "free", label: "Free", test: p => p === 0 },
    { value: "u20",  label: "Under $20",  test: p => p < 20 },
    { value: "u40",  label: "Under $40",  test: p => p < 40 },
    { value: "u60",  label: "Under $60",  test: p => p < 60 },
    { value: "u100", label: "Under $100", test: p => p < 100 }
  ];
  const priceMulti = makeMultiSelect({
    btn: null,
    pop: null,
    title: "Expenses",
    allLabel: "All expenses",
    onChange: markFiltersPending,
    sections: [{
      items: PRICE_BUCKETS.map(b => ({ value: b.value, label: b.label }))
    }]
  });

  const BOROUGHS = ["Manhattan", "Brooklyn", "Queens", "Bronx", "Staten Island", "Outside NYC"];
  const locMulti = makeMultiSelect({
    btn: null,
    pop: null,
    title: "Locations",
    allLabel: "All locations",
    onChange: markFiltersPending,
    sections: [{
      items: BOROUGHS.map(b => ({ value: b, label: b }))
    }]
  });

  /* ============ Date Mode Segmented Control (Upcoming / Past) ============ */
  document.querySelectorAll(".dms-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".dms-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      dateMode = btn.dataset.mode === "past" ? "past" : "upcoming";
      applyFilters();
      updateUrlState();
    });
  });

  /* ============ Search Input with Quick-Clear ============ */
  const searchBox = document.getElementById("searchBox");
  const clearSearchBtn = document.getElementById("clearSearchBtn");
  let searchTimer = null;
  if (searchBox) {
    searchBox.addEventListener("input", () => {
      if (clearSearchBtn) clearSearchBtn.hidden = !searchBox.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        searchText = searchBox.value.trim().toLowerCase();
        applyFilters();
        updateUrlState();
      }, 250);
    });
  }
  if (clearSearchBtn) {
    clearSearchBtn.addEventListener("click", () => {
      searchBox.value = "";
      clearSearchBtn.hidden = true;
      searchText = "";
      applyFilters();
      updateUrlState();
    });
  }

  /* ============ View Toggle (List / Map / Gallery) & Photos Toggle ============ */
  document.querySelectorAll('input[name="viewMode"]').forEach(r => {
    r.addEventListener("change", () => {
      setViewMode(r.value, true);
    });
  });

  const imagesToggle = document.getElementById("imagesToggle");
  if (imagesToggle) {
    imagesToggle.addEventListener("change", () => {
      imagesEnabled = imagesToggle.checked;
      renderList(lastFiltered);
    });
  }

  /* ============ Filtering Engine ============ */
  function matchesSearch(ev) {
    if (!searchText) return true;
    const q = searchText;
    if (ev.name && ev.name.toLowerCase().includes(q)) return true;
    if (ev.locationName && ev.locationName.toLowerCase().includes(q)) return true;
    if (ev.neighborhood && ev.neighborhood.toLowerCase().includes(q)) return true;
    if (ev.borough && ev.borough.toLowerCase().includes(q)) return true;
    if (ev.address && ev.address.toLowerCase().includes(q)) return true;
    if (ev.thingsToKnow && ev.thingsToKnow.toLowerCase().includes(q)) return true;
    return false;
  }

  function applyFilters() {
    syncHeroStations();
    renderCategoryChips();
    const selDates = datesPicker.selected;
    const types = typeMulti.values;
    const prices = priceMulti.values;
    const locs = locMulti.values;

    lastFiltered = ALL_EVENTS.filter(ev => {
      // Date mode (Upcoming vs Past)
      const upcoming = isUpcoming(ev);
      if (dateMode === "upcoming" && !upcoming) return false;
      if (dateMode === "past" && upcoming) return false;

      // Specific dates picker
      if (selDates.size > 0) {
        const evEnd = ev.end || ev.start;
        const overlaps = [...selDates].some(d => d >= ev.start && d <= evEnd);
        if (!overlaps) return false;
      }

      // Categories
      if (types.size > 0) {
        const hasType = eventGroups(ev).some(g => types.has(g));
        if (!hasType) return false;
      }

      // Expenses
      if (prices.size > 0) {
        const matchesPrice = [...prices].some(pVal => {
          const bucket = PRICE_BUCKETS.find(b => b.value === pVal);
          return bucket ? bucket.test(ev.price) : false;
        });
        if (!matchesPrice) return false;
      }

      // Locations
      if (locs.size > 0) {
        let matchesLoc = false;
        if (locs.has("Outside NYC") && (ev.region === "outside" || ev.region === "nearby")) matchesLoc = true;
        if (ev.borough && locs.has(ev.borough)) matchesLoc = true;
        if (!matchesLoc) return false;
      }

      // Text search
      if (!matchesSearch(ev)) return false;

      return true;
    });

    // Sorting
    if (filterNearMeActive && userCoords) {
      lastFiltered.sort((a, b) => {
        const da = (a.lat && a.lng) ? haversineMiles(userCoords.lat, userCoords.lng, a.lat, a.lng) : 9999;
        const db = (b.lat && b.lng) ? haversineMiles(userCoords.lat, userCoords.lng, b.lat, b.lng) : 9999;
        return da - db;
      });
    } else {
      // Chronological sort
      lastFiltered.sort((a, b) => {
        const ka = (a.start || "") + "T" + (a.startTime || "00:00");
        const kb = (b.start || "") + "T" + (b.startTime || "00:00");
        return dateMode === "upcoming" ? ka.localeCompare(kb) : kb.localeCompare(ka);
      });
    }

    updatePresetChipsUI();
    displayList(lastFiltered);
    if (document.body.classList.contains("view-map")) {
      ensureMapAndRender(lastFiltered);
    }
  }

  function displayList(list) {
    const countEl = document.getElementById("countLine");
    if (countEl) {
      const modeLabel = dateMode === "past" ? "past" : "upcoming";
      const freeCount = list.filter(e => e.price === 0).length;
      const freeTag = freeCount > 0 ? ` • ${freeCount} Free` : "";
      countEl.textContent = `Showing ${list.length} ${modeLabel} event${list.length === 1 ? "" : "s"}${freeTag}`;
    }
    renderList(list);
    recomputePageBreaks();
    // Only pull the view back to the first card if the user had scrolled past it;
    // otherwise (e.g. first load, or filtering from the top) leave the hero in view.
    const resultsTop = document.getElementById("results")?.getBoundingClientRect().top ?? 0;
    goToPage(0, { scroll: resultsTop < 0 });
  }

  /* ============ Card Generation & Rendering ============ */
  function escapeAttr(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function resolveImageUrl(img) {
    if (!img) return "";
    if (img.startsWith("http://") || img.startsWith("https://") || img.startsWith("data:")) return img;
    return `https://borohop.org/${img}`;
  }

  function buildBadges(ev) {
    let badges = [];

    // Urgency / Spots
    if (ev.spotsLeft !== null && ev.spotsLeft !== undefined) {
      if (ev.spotsLeft === 0) {
        badges.push('<span class="badge badge-urgency">🚫 Full / Waitlist</span>');
      } else if (ev.spotsLeft <= 5) {
        badges.push(`<span class="badge badge-urgency">⚠️ Only ${ev.spotsLeft} spots left</span>`);
      } else {
        badges.push(`<span class="badge badge-timing">🎫 ${ev.spotsLeft} spots left</span>`);
      }
    }

    // Price
    if (ev.price === 0) {
      badges.push('<span class="badge badge-free">🟢 Free</span>');
    } else if (ev.priceDetail && ev.priceDetail.length) {
      badges.push(`<span class="badge badge-timing">💲 ${escapeAttr(ev.priceDetail[0])}</span>`);
    } else if (ev.price) {
      badges.push(`<span class="badge badge-timing">💲 $${ev.price}</span>`);
    }

    // Timing (Today, Tomorrow, Weekend)
    if (ev.start === todayISO) {
      badges.push('<span class="badge badge-urgency">🔥 Happening Today</span>');
    } else {
      const nextDay = new Date();
      nextDay.setDate(nextDay.getDate() + 1);
      const nextISO = ymd(nextDay.getFullYear(), nextDay.getMonth(), nextDay.getDate());
      if (ev.start === nextISO) {
        badges.push('<span class="badge badge-timing">⚡ Tomorrow</span>');
      }
    }

    // Outdoor detection
    const isOutdoor = (ev.types && (ev.types.includes("Nature") || ev.types.includes("Field Trip"))) ||
      (ev.name && /park|garden|walk|hike|island|preserve|trail|parade|outdoor/i.test(ev.name));
    if (isOutdoor) {
      badges.push('<span class="badge badge-timing">🌳 Outdoor</span>');
    }

    // Distance
    if (filterNearMeActive && userCoords && ev.lat && ev.lng) {
      const dist = haversineMiles(userCoords.lat, userCoords.lng, ev.lat, ev.lng).toFixed(1);
      badges.push(`<span class="badge badge-distance">📍 ${dist} mi away</span>`);
    }

    return badges.length ? `<div class="badges-row">${badges.join("")}</div>` : "";
  }

  function locationLine(ev) {
    let area;
    if (ev.region === "nyc") {
      const hood = ev.neighborhood && ev.neighborhood !== ev.borough && ev.neighborhood !== "NYC" ? ev.neighborhood : "";
      area = [hood, ev.borough].filter(Boolean).join(", ");
    } else {
      area = ev.town || "Nearby";
    }
    const venue = ev.locationName || "";
    if (!venue) return area;
    if (area.toLowerCase().startsWith(venue.toLowerCase())) return area; // "Montreal — Montreal, QC"
    return `${venue} — ${area}`;
  }

  function buildRowHtml(ev) {
    const isPast = dateMode === "past";
    const header = `
      <div class="row-header">
        <div class="l1"><span class="swatch" aria-hidden="true">${typeEmoji(primaryType(ev))}</span>${escapeAttr(ev.name)}</div>
      </div>
      ${buildBadges(ev)}
    `;

    const weather = getWeatherForEvent(ev);
    const miniWeather = (!isPast && weather) ? weatherBadgeHtml(ev, weather) : "";
    const dateTime = `
      <div class="l2">${escapeAttr(dateLine(ev))}${miniWeather}</div>
      <div class="l2b">${escapeAttr(timeLine(ev))}</div>
    `;

    const where = `
      <div class="l3">${escapeAttr(locationLine(ev))}</div>
      <div class="l4" style="color:var(--ink-soft);font-size:11.5px;">${escapeAttr(ev.address)}</div>
    `;

    const groups = eventGroups(ev).map(k => GROUP_BY_KEY[k]);
    const tagsHtml = groups.length ? `
      <div class="event-tags-list">
        ${groups.map(g => `<button type="button" class="event-tag" data-type="${g.key}" title="Filter by ${escapeAttr(g.label)}">${g.emoji} ${escapeAttr(g.label)}</button>`).join("")}
      </div>
    ` : "";

    const mtaIssue = getMtaAlertForEvent(ev);
    const mtaAlertHtml = mtaIssue
      ? `<a class="pill-btn mta-alert-btn" href="https://new.mta.info/alerts" target="_blank" rel="noopener noreferrer" title="${escapeAttr(mtaIssue.summary)}">⚠️ ${escapeAttr(mtaIssue.route)} Train: ${escapeAttr(mtaIssue.type)} ↗</a>`
      : "";

    const transit = `
      <div class="l4" style="margin-top:4px;display:flex;align-items:center;flex-wrap:wrap;gap:6px;">
        ${ev.transitLines && ev.transitLines.length ? `${subwayBullets(ev.transitLines)} <span class="station-name">to ${escapeAttr(ev.transitStation)}</span>${mtaAlertHtml}` : escapeAttr(ev.transitText || '')}
        ${ev.ferryNote ? ` <span style="font-size:11px;color:var(--ink-soft);">(${escapeAttr(ev.ferryNote)})</span>` : ''}
      </div>
    `;

    const note = ev.thingsToKnow ? `<div class="things-to-know">ℹ️ ${escapeAttr(ev.thingsToKnow)}</div>` : "";

    let attendeesHtml = "";
    const hasAttendees = ev.attendees && ev.attendees.length > 0;
    const rsvps = ev.rsvpCount || (hasAttendees ? ev.attendees.length : 0);

    if (hasAttendees || rsvps > 0) {
      const displayAvatars = (ev.attendees || []).slice(0, 5).map(a => {
        const photo = a.photo || "";
        const name = escapeAttr(a.name || "Member");
        // Colored initial underneath; the photo fades in over it once loaded (and is dropped if it fails).
        const img = photo ? `<img src="${escapeAttr(photo)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : "";
        return `<span class="attendee-avatar" title="${name}" style="--avatar-hue:${avatarHue(a.name || "")}">${escapeAttr((a.name || "M").trim().charAt(0).toUpperCase())}${img}</span>`;
      }).join("");

      const countLabel = rsvps > 0 ? `${rsvps} going` : `${ev.attendees.length} going`;

      attendeesHtml = `
        <div class="attendees-wrap">
          <button type="button" class="attendees-btn" data-attendee-ev-id="${ev.id}" title="Click to view attendee list" aria-label="View who is going (${countLabel})">
            ${displayAvatars ? `<span class="attendee-avatars">${displayAvatars}</span>` : ''}
            <span class="attendees-label">${countLabel} — View Attendee List ↗</span>
          </button>
        </div>
      `;
    }

    // Action links
    const gmapsUrl = googleMapsDirectionsUrl(ev);
    const rsvpText = isPast ? "Link to Event" : "Link to RSVP";
    const album = (GALLERY_ALBUMS || []).find(a => a.eventId === ev.id);
    const galleryBtnHtml = album
      ? `<button type="button" class="pill-btn event-gallery-btn" data-album-id="${escapeAttr(album.id)}" title="View photo album for this event">📸 Photos (${(album.photos || []).length}) ↗</button>`
      : "";

    const calendarMenu = !isPast ? `
      <details class="menu cal-menu">
        <summary class="pill-btn" title="Add this event to your calendar">📅 Add to Calendar ▾</summary>
        <div class="menu-pop" role="menu">
          <a class="menu-item" role="menuitem" href="${googleCalendarUrl(ev)}" target="_blank" rel="noopener noreferrer">Google Calendar ↗</a>
          <button type="button" class="menu-item ics-btn" role="menuitem" data-ev-id="${ev.id}" title="Download an .ics file for Apple, Outlook, Thunderbird or Android calendars">Apple / Outlook (.ics)</button>
        </div>
      </details>` : "";

    const actions = `
      <div class="action-links">
        <a class="pill-btn" href="${gmapsUrl}" target="_blank" rel="noopener noreferrer">🗺️ Directions</a>
        ${calendarMenu}
        ${galleryBtnHtml}
        <button type="button" class="pill-btn share-event-btn" data-ev-id="${ev.id}" title="Copy direct link to this event">🔗 Share</button>
        ${ev.rsvpUrl ? `<a class="pill-btn primary" href="${ev.rsvpUrl}" target="_blank" rel="noopener noreferrer">${rsvpText} ↗</a>` : ''}
      </div>
    `;

    const imgUrl = resolveImageUrl(ev.customImage);
    const photoHtml = (imagesEnabled && imgUrl) ? `
      <div class="thumb-wrap">
        <img class="thumb" src="${escapeAttr(imgUrl)}" alt="${escapeAttr(ev.name)}" referrerpolicy="no-referrer" loading="lazy">
      </div>
    ` : "";

    return `
      <li class="row" data-id="${ev.id}">
        ${header}
        <div class="row-grid">
          <div class="col-left">
            ${dateTime}
            ${photoHtml}
          </div>
          <div class="col-right">
            <div class="col-right-top">
              ${where}
              ${tagsHtml}
              ${transit}
              ${note}
              ${attendeesHtml}
            </div>
            <div class="col-right-bottom">
              ${actions}
            </div>
          </div>
        </div>
      </li>
    `;
  }

  function renderList(list) {
    const resultsEl = document.getElementById("results");
    if (!resultsEl) return;

    if (list.length === 0) {
      resultsEl.innerHTML = `
        <li class="empty">
          <strong>Nothing found in this view.</strong>
          Try clearing search, widening dates, or deselecting a category.
        </li>
      `;
      return;
    }

    resultsEl.innerHTML = list.map(buildRowHtml).join("");

    // Attach .ics calendar download buttons
    resultsEl.querySelectorAll(".ics-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const menu = btn.closest("details");
        if (menu) menu.open = false;
        const id = Number(btn.dataset.evId);
        const ev = ALL_EVENTS.find(e => e.id === id);
        if (ev) downloadIcsFile(ev);
      });
    });

    // Attach Category Tag filter buttons
    resultsEl.querySelectorAll(".event-tag").forEach(tagBtn => {
      tagBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const t = tagBtn.dataset.type;
        typeMulti.values.clear();
        typeMulti.values.add(t);
        typeMulti.refreshLabel();
        applyFilters();
        updateUrlState();
        updatePresetChipsUI();
        showToast(`Filtered by ${GROUP_BY_KEY[t]?.label || t}`);
      });
    });

    // Attach direct Share Event buttons
    resultsEl.querySelectorAll(".share-event-btn").forEach(sBtn => {
      sBtn.addEventListener("click", () => {
        const id = sBtn.dataset.evId;
        const shareUrl = `${window.location.origin}${window.location.pathname}?event=${id}`;
        if (navigator.clipboard) {
          navigator.clipboard.writeText(shareUrl).then(() => {
            showToast("🔗 Direct link to event copied!");
          });
        } else {
          showToast("🔗 Event URL copied");
        }
      });
    });

    // Attach Attendees modal popup buttons
    resultsEl.querySelectorAll(".attendees-btn").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.attendeeEvId);
        const ev = ALL_EVENTS.find(e => e.id === id);
        if (ev) openAttendeesModal(ev);
      });
    });
  }

  /* ============ Pager Logic ============ */
  const prevBtn = document.getElementById("prevPageBtn");
  const nextBtn = document.getElementById("nextPageBtn");
  const pagerLabel = document.getElementById("pagerLabel");

  function recomputePageBreaks() {
    pageBreaks = [0];
    if (!lastFiltered.length) return;
    for (let i = EVENTS_PER_PAGE; i < lastFiltered.length; i += EVENTS_PER_PAGE) {
      pageBreaks.push(i);
    }
  }
  function totalPages() { return Math.max(1, pageBreaks.length); }

  const pagerEl = document.getElementById("pager");
  function updatePager() {
    const tp = totalPages();
    if (pagerEl) pagerEl.hidden = tp <= 1;
    if (pagerLabel) pagerLabel.textContent = `Page ${pageIndex + 1} of ${tp}`;
    if (prevBtn) prevBtn.disabled = pageIndex <= 0;
    if (nextBtn) nextBtn.disabled = pageIndex >= tp - 1;
  }

  function goToPage(idx, { scroll = true } = {}) {
    const tp = totalPages();
    pageIndex = Math.max(0, Math.min(idx, tp - 1));
    const rows = document.querySelectorAll("#results .row");
    const target = rows[pageBreaks[pageIndex]];
    if (target && scroll) target.scrollIntoView({ behavior: "smooth", block: "start" });
    updatePager();
  }

  if (prevBtn) prevBtn.addEventListener("click", () => goToPage(pageIndex - 1));
  if (nextBtn) nextBtn.addEventListener("click", () => goToPage(pageIndex + 1));
  document.getElementById("backToFiltersBtn")?.addEventListener("click", () => {
    document.querySelector(".preset-chips-scroll")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  document.getElementById("randomBtn")?.addEventListener("click", () => {
    if (!lastFiltered.length) return;
    const randIdx = Math.floor(Math.random() * lastFiltered.length);
    const pIdx = Math.floor(randIdx / EVENTS_PER_PAGE);
    goToPage(pIdx);
    const rows = document.querySelectorAll("#results .row");
    if (rows[randIdx]) {
      rows[randIdx].style.outline = "2px solid var(--accent)";
      rows[randIdx].scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => { rows[randIdx].style.outline = ""; }, 2000);
    }
    showToast(`🎲 Jumped to: ${lastFiltered[randIdx].name}`);
  });

  /* ============ Map View (Leaflet + OpenStreetMap) ============ */
  let mapInstance = null;
  let mapMarkers = [];
  let mapIndex = 0;
  const MAPTILER_KEY = "ca8JsbHWnCygPqpohfcm";

  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css";
      document.head.appendChild(link);

      const script = document.createElement("script");
      script.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
      script.onload = resolve;
      script.onerror = () => reject(new Error("Could not load Leaflet."));
      document.body.appendChild(script);
    });
  }

  function ensureMapAndRender(list) {
    loadLeaflet().then(() => {
      if (!mapInstance) {
        mapInstance = L.map("mapEl").setView([40.73, -73.98], 11);
        const tileUrl = `https://api.maptiler.com/maps/streets-v4/256/{z}/{x}/{y}.png?key=${MAPTILER_KEY}`;
        L.tileLayer(tileUrl, {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.maptiler.com">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        }).addTo(mapInstance);
      }
      renderMapPins(list);
    }).catch(err => {
      console.warn("Map load failed:", err);
      const note = document.getElementById("mapNote");
      if (note) note.textContent = "Map tiles could not be loaded offline.";
    });
  }

  const NYC_CENTER = { lat: 40.73, lng: -73.98 };
  const FAR_TRIP_MILES = 100;
  let mapScope = "nyc"; // "nyc" | "all" — only matters when far-away trips are in the list
  let mapLastList = [];

  // Pins that share (nearly) the same spot get fanned out in a small circle so each stays clickable.
  function spreadOverlaps(events) {
    const groups = new Map();
    events.forEach(ev => {
      const key = `${ev.lat.toFixed(3)},${ev.lng.toFixed(3)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(ev);
    });
    const pos = new Map();
    groups.forEach(group => {
      group.forEach((ev, i) => {
        if (group.length === 1) { pos.set(ev, [ev.lat, ev.lng]); return; }
        const angle = (2 * Math.PI * i) / group.length;
        const r = 0.0009 + 0.0002 * group.length; // ~100m+
        pos.set(ev, [ev.lat + r * Math.sin(angle), ev.lng + (r * Math.cos(angle)) / Math.cos(ev.lat * Math.PI / 180)]);
      });
    });
    return pos;
  }

  function renderMapPins(list) {
    if (!mapInstance) return;
    mapMarkers.forEach(m => mapInstance.removeLayer(m));
    mapMarkers = [];
    mapLastList = list;

    const withCoords = list.filter(e => e.lat && e.lng);
    if (!withCoords.length) {
      document.getElementById("mapSelectedInfo").innerHTML = "<p class='empty'>No geocoded events found for this filter.</p>";
      return;
    }

    const isFar = ev => haversineMiles(NYC_CENTER.lat, NYC_CENTER.lng, ev.lat, ev.lng) > FAR_TRIP_MILES;
    const near = withCoords.filter(ev => !isFar(ev));
    const mixed = near.length > 0 && near.length < withCoords.length;
    const scopeBtn = document.getElementById("mapScopeBtn");
    if (scopeBtn) {
      scopeBtn.hidden = !mixed;
      const farCount = withCoords.length - near.length;
      scopeBtn.textContent = mapScope === "nyc" ? `✈️ Show All Trips (${farCount})` : "🗽 Focus NYC";
      scopeBtn.onclick = () => {
        mapScope = mapScope === "nyc" ? "all" : "nyc";
        renderMapPins(mapLastList);
      };
    }

    const positions = spreadOverlaps(withCoords);
    const bounds = L.latLngBounds();
    const fitTo = (mixed && mapScope === "nyc") ? near : withCoords;

    withCoords.forEach((ev, idx) => {
      const emoji = typeEmoji(primaryType(ev));
      const icon = L.divIcon({
        className: "custom-map-pin",
        html: `<div class="map-pin-dot">${emoji}</div>`,
        iconSize: [32, 32],
        iconAnchor: [16, 16]
      });

      const marker = L.marker(positions.get(ev), { icon }).addTo(mapInstance);
      marker.on("click", () => {
        selectMapEvent(idx, withCoords);
      });
      mapMarkers.push(marker);
      if (fitTo.includes(ev)) bounds.extend(positions.get(ev));
    });

    mapInstance.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 });
    // Start on the first event inside the focused area so the initial pan doesn't leave NYC.
    selectMapEvent(Math.max(0, withCoords.indexOf(fitTo[0])), withCoords, { pan: false });

    // Map pager handlers
    const mapPrev = document.getElementById("mapPrevBtn");
    const mapNext = document.getElementById("mapNextBtn");
    const mapRandom = document.getElementById("mapRandomBtn");
    const mapHome = document.getElementById("mapHomeBtn");

    if (mapPrev) mapPrev.onclick = () => selectMapEvent(mapIndex - 1, withCoords);
    if (mapNext) mapNext.onclick = () => selectMapEvent(mapIndex + 1, withCoords);
    if (mapRandom) mapRandom.onclick = () => selectMapEvent(Math.floor(Math.random() * withCoords.length), withCoords);
    if (mapHome) mapHome.onclick = () => {
      document.querySelector(".preset-chips-scroll")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
  }

  function selectMapEvent(idx, list, { pan = true } = {}) {
    if (!list.length) return;
    mapIndex = Math.max(0, Math.min(idx, list.length - 1));
    const ev = list[mapIndex];

    const label = document.getElementById("mapPagerLabel");
    if (label) label.textContent = `${mapIndex + 1} of ${list.length}: ${ev.name}`;

    const prev = document.getElementById("mapPrevBtn");
    const next = document.getElementById("mapNextBtn");
    if (prev) prev.disabled = mapIndex <= 0;
    if (next) next.disabled = mapIndex >= list.length - 1;

    if (pan && mapInstance && ev.lat && ev.lng) {
      const marker = mapMarkers[mapIndex];
      mapInstance.panTo(marker ? marker.getLatLng() : [ev.lat, ev.lng], { animate: true });
    }

    const info = document.getElementById("mapSelectedInfo");
    if (info) {
      info.innerHTML = `<ul class="results" style="margin-top:0;">${buildRowHtml(ev)}</ul>`;
      info.querySelectorAll(".ics-btn").forEach(b => b.addEventListener("click", () => {
        const menu = b.closest("details");
        if (menu) menu.open = false;
        downloadIcsFile(ev);
      }));
      info.querySelectorAll(".attendees-btn").forEach(b => b.addEventListener("click", () => openAttendeesModal(ev)));
    }
  }

  /* ============ Who's Going Attendees Modal ============ */
  const attendeesModal = document.getElementById("attendeesModal");
  const modalBackdrop = document.getElementById("modalBackdrop");
  const attendeesModalTitle = document.getElementById("attendeesModalTitle");
  const attendeesModalSub = document.getElementById("attendeesModalSub");
  const attendeesModalList = document.getElementById("attendeesModalList");
  const attendeesModalFooter = document.getElementById("attendeesModalFooter");
  const attendeesCloseBtn = document.getElementById("attendeesCloseBtn");

  function closeAttendeesModal() {
    if (attendeesModal) attendeesModal.hidden = true;
    if (modalBackdrop) modalBackdrop.hidden = true;
    document.body.classList.remove("modal-open");
  }

  function openAttendeesModal(ev) {
    if (!attendeesModal) return;
    const attendees = ev.attendees || [];
    const rsvps = ev.rsvpCount || attendees.length;

    if (attendeesModalTitle) attendeesModalTitle.textContent = `👥 Attendees (${rsvps})`;
    if (attendeesModalSub) {
      const parts = [ev.name];
      if (ev.start) parts.push(fmtDayCompact(ev.start));
      if (ev.locationName || ev.borough) parts.push(ev.locationName || ev.borough);
      attendeesModalSub.textContent = parts.join(" · ");
    }

    if (!attendees.length) {
      attendeesModalList.innerHTML = `
        <div style="grid-column:1/-1;text-align:center;padding:32px 14px;color:var(--ink-soft);font-size:13px;">
          <div style="font-size:28px;margin-bottom:8px;">👥</div>
          <div>No attendee photos preview available for this listing.</div>
          ${ev.rsvpUrl ? `<div style="margin-top:12px;"><a class="pill-btn primary" href="${escapeAttr(ev.rsvpUrl)}" target="_blank" rel="noopener noreferrer">View RSVPs on Meetup ↗</a></div>` : ''}
        </div>
      `;
    } else {
      attendeesModalList.innerHTML = attendees.map((a, idx) => {
        const photo = a.photo;
        const name = escapeAttr(a.name || "Member");
        const avatarHtml = photo
          ? `<img class="attendee-card-avatar" src="${escapeAttr(photo)}" alt="${name}" referrerpolicy="no-referrer" loading="lazy">`
          : `<span class="attendee-card-initial">${name.charAt(0)}</span>`;

        // Badges: Host, First Event, Guests, Going
        const badges = [];
        if (a.isHost) {
          badges.push(`<span class="attendee-pill host-pill" title="Event Host">👑 Host</span>`);
        }
        if (a.isFirstEvent) {
          badges.push(`<span class="attendee-pill first-timer-pill" title="First event with Borough Hoppers!">👋 1st Event</span>`);
        }
        if (a.guestsCount > 0) {
          badges.push(`<span class="attendee-pill guest-pill" title="Bringing ${a.guestsCount} guest(s)">+${a.guestsCount} ${a.guestsCount === 1 ? 'guest' : 'guests'}</span>`);
        }
        badges.push(`<span class="attendee-pill going-pill">✓ Going</span>`);

        // Occupation / Location meta
        const meta = [];
        if (a.job) meta.push(`💼 ${escapeAttr(a.job)}`);
        if (a.city) meta.push(`📍 ${escapeAttr(a.city)}`);
        const metaHtml = meta.length ? `<div class="attendee-meta">${meta.join(" · ")}</div>` : "";

        // Bio: either short inline or expandable
        let bioHtml = "";
        const rawBio = (a.bio || "").trim();
        const hasBio = Boolean(rawBio);
        if (hasBio) {
          const isLong = rawBio.length > 95 || rawBio.includes("\n");
          if (!isLong) {
            bioHtml = `<div class="attendee-bio">“${escapeAttr(rawBio)}”</div>`;
          } else {
            const shortBio = escapeAttr(rawBio.slice(0, 90).trim()) + "…";
            const fullBio = escapeAttr(rawBio).replace(/\n/g, "<br>");
            bioHtml = `
              <div class="attendee-bio attendee-bio-expandable" data-bio-idx="${idx}">
                <div class="attendee-bio-short">“${shortBio}”</div>
                <div class="attendee-bio-full" style="display:none;">“${fullBio}”</div>
                <button type="button" class="attendee-bio-toggle" data-bio-idx="${idx}" aria-label="Toggle full bio">Read full bio ▾</button>
              </div>
            `;
          }
        }

        const cardClass = hasBio ? "attendee-card has-bio" : "attendee-card";

        return `
          <div class="${cardClass}" data-card-idx="${idx}">
            ${avatarHtml}
            <div class="attendee-card-info">
              <div class="attendee-card-top">
                <div class="attendee-card-name" title="${name}">${name}</div>
                <div class="attendee-card-badges">${badges.join("")}</div>
              </div>
              ${metaHtml}
              ${bioHtml}
            </div>
          </div>
        `;
      }).join("");

      // Bio expand/collapse click handling
      attendeesModalList.querySelectorAll(".attendee-bio-toggle").forEach(btn => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const wrap = btn.closest(".attendee-bio-expandable");
          if (!wrap) return;
          const isExpanded = wrap.classList.contains("is-expanded");
          const shortEl = wrap.querySelector(".attendee-bio-short");
          const fullEl = wrap.querySelector(".attendee-bio-full");
          if (isExpanded) {
            wrap.classList.remove("is-expanded");
            if (shortEl) shortEl.style.display = "";
            if (fullEl) fullEl.style.display = "none";
            btn.textContent = "Read full bio ▾";
          } else {
            wrap.classList.add("is-expanded");
            if (shortEl) shortEl.style.display = "none";
            if (fullEl) fullEl.style.display = "";
            btn.textContent = "Show less ▴";
          }
        });
      });

      // Tapping anywhere on a card with an expandable bio also expands it
      attendeesModalList.querySelectorAll(".attendee-card.has-bio").forEach(card => {
        card.addEventListener("click", (e) => {
          if (e.target.closest(".attendee-bio-toggle")) return;
          const toggleBtn = card.querySelector(".attendee-bio-toggle");
          if (toggleBtn) toggleBtn.click();
        });
      });
    }

    let footerNote = `${attendees.length} ${attendees.length === 1 ? 'member' : 'members'} listed`;
    if (rsvps > attendees.length) {
      footerNote = `Showing ${attendees.length} of ${rsvps} RSVPs`;
    }

    let footerHtml = "";
    if (ev.rsvpUrl) {
      footerHtml = `
        <span class="attendees-modal-footer-note">${footerNote}</span>
        <div style="display:flex;gap:8px;">
          <button type="button" class="pill-btn" id="attendeesModalDoneBtn">Close</button>
          <a class="pill-btn primary" href="${escapeAttr(ev.rsvpUrl)}" target="_blank" rel="noopener noreferrer">RSVP on Meetup ↗</a>
        </div>
      `;
    } else {
      footerHtml = `
        <span class="attendees-modal-footer-note">${footerNote}</span>
        <button type="button" class="pill-btn" id="attendeesModalDoneBtn">Close</button>
      `;
    }
    if (attendeesModalFooter) {
      attendeesModalFooter.innerHTML = footerHtml;
      document.getElementById("attendeesModalDoneBtn")?.addEventListener("click", closeAttendeesModal);
    }

    if (modalBackdrop) modalBackdrop.hidden = false;
    attendeesModal.hidden = false;
    document.body.classList.add("modal-open");
  }

  attendeesCloseBtn?.addEventListener("click", closeAttendeesModal);
  modalBackdrop?.addEventListener("click", closeAttendeesModal);

  // Global event delegation for all .attendees-btn elements
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".attendees-btn");
    if (btn) {
      e.preventDefault();
      e.stopPropagation();
      const id = Number(btn.dataset.attendeeEvId);
      const ev = ALL_EVENTS.find(item => item.id === id);
      if (ev) openAttendeesModal(ev);
      return;
    }
    if (attendeesModal && !attendeesModal.hidden && !attendeesModal.contains(e.target) && e.target === modalBackdrop) {
      closeAttendeesModal();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (attendeesModal && !attendeesModal.hidden) {
        closeAttendeesModal();
      }
      if (pdfModal && !pdfModal.hidden) {
        pdfModal.hidden = true;
      }
    }
  });

  /* ============ Small dropdown menus (<details class="menu">) ============ */
  document.addEventListener("click", (e) => {
    document.querySelectorAll("details.menu[open]").forEach(d => {
      if (!d.contains(e.target)) d.open = false;
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") document.querySelectorAll("details.menu[open]").forEach(d => { d.open = false; });
  });

  /* ============ PDF Export Feature ============ */
  function loadJsPDF() {
    if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
      s.onload = resolve;
      s.onerror = () => reject(new Error("Could not load jsPDF library."));
      document.body.appendChild(s);
    });
  }

  const pdfModal = document.getElementById("pdfModal");
  let pdfMode = "filtered"; // "filtered" | "all"

  const pdfMenu = document.getElementById("pdfMenu");
  document.getElementById("pdfFilteredBtn")?.addEventListener("click", () => {
    if (pdfMenu) pdfMenu.open = false;
    pdfMode = "filtered";
    pdfModal.hidden = false;
  });
  document.getElementById("pdfShowAllBtn")?.addEventListener("click", () => {
    if (pdfMenu) pdfMenu.open = false;
    pdfMode = "all";
    pdfModal.hidden = false;
  });
  document.getElementById("pdfCancelBtn")?.addEventListener("click", () => {
    pdfModal.hidden = true;
  });
  document.getElementById("pdfCloseBtn")?.addEventListener("click", () => {
    pdfModal.hidden = true;
  });

  document.getElementById("pdfConfirmBtn")?.addEventListener("click", () => {
    pdfModal.hidden = true;
    showToast("Generating PDF…");
    const title = document.getElementById("pdfTitleInput").value || "NYC Events";
    const list = pdfMode === "all" ? ALL_EVENTS : lastFiltered;

    loadJsPDF().then(() => {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ unit: "pt", format: "letter" });
      const pageW = doc.internal.pageSize.getWidth();
      let y = 50;

      doc.setFont("helvetica", "bold");
      doc.setFontSize(20);
      doc.text(title, 40, y);
      y += 24;

      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(100);
      doc.text(`Exported on ${fmtDayCompact(todayISO)} • ${list.length} events listed`, 40, y);
      y += 20;
      doc.line(40, y, pageW - 40, y);
      y += 20;

      list.forEach((ev, i) => {
        if (y > 700) {
          doc.addPage();
          y = 50;
        }
        doc.setFont("helvetica", "bold");
        doc.setFontSize(13);
        doc.setTextColor(0);
        doc.text(`${i + 1}. ${ev.name}`, 40, y);
        y += 16;

        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        doc.setTextColor(60);
        doc.text(`When: ${dateLine(ev)} ${timeLine(ev)}`, 50, y);
        y += 14;
        doc.text(`Where: ${ev.locationName ? ev.locationName + ' - ' : ''}${ev.address}`, 50, y);
        y += 14;
        if (ev.transitLines?.length) {
          doc.text(`Transit: Subway ${ev.transitLines.join(", ")} to ${ev.transitStation}`, 50, y);
          y += 14;
        }
        if (ev.rsvpUrl) {
          doc.setTextColor(0, 57, 166);
          doc.textWithLink("RSVP on Meetup", 50, y, { url: ev.rsvpUrl });
          y += 16;
        } else {
          y += 6;
        }
        y += 8;
      });

      doc.save(`${title.replace(/[^a-zA-Z0-9]/g, "_")}.pdf`);
      showToast("PDF downloaded successfully!");
    }).catch(err => {
      showToast("Could not generate PDF: " + err.message);
    });
  });

  /* ============ Real-time MTA Subway Alerts ============ */
  const MTA_ALERTS_URL = "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/camsys%2Fsubway-alerts.json";
  let activeMtaAlerts = new Map(); // routeId -> { route, type, summary }

  function getMtaAlertForEvent(ev) {
    if (!ev.transitLines || !ev.transitLines.length || activeMtaAlerts.size === 0) return null;
    for (const rawLine of ev.transitLines) {
      const clean = String(rawLine).replace(/X$/, "").toUpperCase();
      if (activeMtaAlerts.has(clean)) {
        return activeMtaAlerts.get(clean);
      }
    }
    return null;
  }

  function loadMtaAlerts() {
    fetch(MTA_ALERTS_URL)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(data => {
        const criticalTypes = new Set([
          "Delays", "Expect Delays", "Suspension", "Planned - Suspended",
          "Planned - Part Suspended", "Planned - Reroute", "Service Change", "Slow Speeds"
        ]);
        const map = new Map();
        (data.entity || []).forEach(ent => {
          const alert = ent.alert;
          if (!alert) return;
          const header = alert.header_text?.translation?.[0]?.text || "";
          const mercury = alert["transit_realtime.mercury_alert"] || {};
          const alertType = mercury.alert_type || "";
          const isIssue = criticalTypes.has(alertType) || /delay|suspend|reroute|slow speed|no trains/i.test(header);
          if (!isIssue) return;

          (alert.informed_entity || []).forEach(inf => {
            const raw = inf.route_id;
            if (!raw) return;
            const route = raw.replace(/X$/, "").toUpperCase();
            if (!map.has(route)) {
              let labelType = alertType.replace(/^Planned - /, "");
              map.set(route, {
                route,
                type: labelType || "Alert",
                summary: header.replace(/\[|\]/g, "")
              });
            }
          });
        });
        activeMtaAlerts = map;
        // Re-render list if alerts found so specific warning badges show up
        if (activeMtaAlerts.size > 0 && lastFiltered && lastFiltered.length) {
          renderList(lastFiltered);
        }
      })
      .catch(err => {
        console.warn("MTA alerts feed unavailable:", err);
      });
  }

  /* ============ Real-time Weather Forecast (Open-Meteo) ============ */
  const WMO_WEATHER = {
    0: { label: "Clear / Sunny", emoji: "☀️" },
    1: { label: "Mainly Clear", emoji: "🌤️" },
    2: { label: "Partly Cloudy", emoji: "⛅" },
    3: { label: "Overcast", emoji: "☁️" },
    45: { label: "Foggy", emoji: "🌫️" },
    48: { label: "Rime Fog", emoji: "🌫️" },
    51: { label: "Light Drizzle", emoji: "🌦️" },
    53: { label: "Moderate Drizzle", emoji: "🌦️" },
    55: { label: "Dense Drizzle", emoji: "🌧️" },
    56: { label: "Freezing Drizzle", emoji: "🌨️" },
    57: { label: "Heavy Freezing Drizzle", emoji: "🌨️" },
    61: { label: "Slight Rain", emoji: "🌧️" },
    63: { label: "Moderate Rain", emoji: "🌧️" },
    65: { label: "Heavy Rain", emoji: "🌧️" },
    66: { label: "Freezing Rain", emoji: "🌧️" },
    67: { label: "Heavy Freezing Rain", emoji: "🌧️" },
    71: { label: "Slight Snow", emoji: "🌨️" },
    73: { label: "Moderate Snow", emoji: "🌨️" },
    75: { label: "Heavy Snow", emoji: "🌨️" },
    77: { label: "Snow Grains", emoji: "🌨️" },
    80: { label: "Light Showers", emoji: "🌦️" },
    81: { label: "Showers", emoji: "🌧️" },
    82: { label: "Violent Rain Showers", emoji: "⛈️" },
    85: { label: "Snow Showers", emoji: "🌨️" },
    86: { label: "Heavy Snow Showers", emoji: "🌨️" },
    95: { label: "Thunderstorm", emoji: "⛈️" },
    96: { label: "Thunderstorm with Hail", emoji: "⛈️" },
    99: { label: "Thunderstorm with Heavy Hail", emoji: "⛈️" },
  };

  let WEATHER_CACHE = {}; // key: `${lat.toFixed(1)},${lng.toFixed(1)}` -> daily

  function getWeatherForEvent(ev) {
    if (!ev.lat || !ev.lng || !ev.start) return null;
    const cacheKey = `${ev.lat.toFixed(1)},${ev.lng.toFixed(1)}`;
    const daily = WEATHER_CACHE[cacheKey];
    if (!daily || !daily.time) return null;

    const dateIdx = daily.time.indexOf(ev.start);
    if (dateIdx === -1) return null;

    const code = daily.weathercode ? daily.weathercode[dateIdx] : 0;
    const info = WMO_WEATHER[code] || { label: "Fair", emoji: "🌤️" };
    const tempMax = Math.round(daily.temperature_2m_max[dateIdx]);
    const tempMin = Math.round(daily.temperature_2m_min[dateIdx]);
    const precip = daily.precipitation_probability_max ? daily.precipitation_probability_max[dateIdx] : null;

    let tooltip = `${info.label} • High ${tempMax}°F / Low ${tempMin}°F`;
    if (precip !== null && precip > 0) tooltip += ` • ${precip}% Rain`;
    tooltip += isUSCoord(ev.lat, ev.lng) ? ` • NWS forecast ↗` : ` • Windy forecast ↗`;

    return {
      code,
      emoji: info.emoji,
      label: info.label,
      tempMax,
      tempMin,
      precip,
      tooltip
    };
  }

  // Inline forecast badge beside the date; links to the full forecast for that spot.
  function weatherBadgeHtml(ev, weather) {
    const url = forecastUrl(ev);
    const inner = `${weather.emoji} ${weather.tempMax}°`;
    return url
      ? `<a class="date-weather" href="${url}" target="_blank" rel="noopener noreferrer" title="${escapeAttr(weather.tooltip)}" aria-label="Forecast: ${escapeAttr(weather.tooltip)}">${inner}</a>`
      : `<span class="date-weather" title="${escapeAttr(weather.tooltip)}">${inner}</span>`;
  }

  function updateRenderedWeather() {
    if (dateMode === "past") return;
    document.querySelectorAll(".row[data-id]").forEach(row => {
      const id = Number(row.dataset.id);
      const ev = ALL_EVENTS.find(e => e.id === id);
      if (ev) {
        const weather = getWeatherForEvent(ev);
        const l2 = row.querySelector(".l2");
        if (weather && l2 && !l2.querySelector(".date-weather")) {
          l2.insertAdjacentHTML("beforeend", weatherBadgeHtml(ev, weather));
        }
      }
    });
  }

  function avatarHue(name) {
    let h = 0;
    for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) % 360;
    return h;
  }
  // Attendee photos: reveal once loaded, drop on error so the colored initial shows through.
  document.addEventListener("load", (e) => {
    if (e.target.matches?.(".attendee-avatar img")) e.target.classList.add("loaded");
  }, true);
  document.addEventListener("error", (e) => {
    if (e.target.matches?.(".attendee-avatar img")) e.target.remove();
  }, true);

  async function loadWeatherForecasts() {
    const today = new Date().toISOString().slice(0, 10);
    const maxDate = new Date(Date.now() + 16 * 86400000).toISOString().slice(0, 10);

    const targetEvents = ALL_EVENTS.filter(e => e.start && e.start >= today && e.start <= maxDate && e.lat && e.lng);
    if (!targetEvents.length) return;

    const coordMap = new Map();
    targetEvents.forEach(e => {
      const key = `${e.lat.toFixed(1)},${e.lng.toFixed(1)}`;
      if (!coordMap.has(key)) {
        coordMap.set(key, { lat: Number(e.lat.toFixed(2)), lng: Number(e.lng.toFixed(2)) });
      }
    });

    const coords = Array.from(coordMap.values());
    if (!coords.length) return;

    const latParam = coords.map(c => c.lat).join(",");
    const lngParam = coords.map(c => c.lng).join(",");

    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${latParam}&longitude=${lngParam}&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max&temperature_unit=fahrenheit&timezone=America%2FNew_York&forecast_days=16`;
      const res = await fetch(url);
      if (!res.ok) return;
      const data = await res.json();
      const results = Array.isArray(data) ? data : [data];

      results.forEach((item, idx) => {
        const coord = coords[idx];
        if (coord && item.daily) {
          const cacheKey = `${coord.lat.toFixed(1)},${coord.lng.toFixed(1)}`;
          WEATHER_CACHE[cacheKey] = item.daily;
        }
      });

      updateRenderedWeather();
    } catch (err) {
      console.warn("Forecast fetch error:", err);
    }
  }

  /* ============ Data Bootstrap ============ */
  async function loadEventsData() {
    try {
      const [resp, _gallery] = await Promise.all([
        fetch("data/events.json"),
        loadGalleryData().catch(() => [])
      ]);
      if (!resp.ok) throw new Error("Could not load data/events.json");
      ALL_EVENTS = await resp.json();
      showLastUpdated(resp.headers.get("Last-Modified"));
    } catch (e) {
      console.warn("Fetch failed, falling back to empty:", e);
      ALL_EVENTS = [];
    }

    ALL_EVENTS.forEach((ev, idx) => { ev.id = idx; });
    initPresetChips();
    applyUrlParams();
    applyFilters();
    loadMtaAlerts();
    loadWeatherForecasts();

    // Check for deep-linked event (?event=ID)
    const params = new URLSearchParams(window.location.search);
    const targetEventId = params.get("event");
    if (targetEventId !== null) {
      focusEvent(Number(targetEventId), 400);
    }
    renderHero();
  }

  function showLastUpdated(header) {
    const el = document.getElementById("lastUpdated");
    const when = header ? new Date(header) : null;
    if (!el || !when || isNaN(when)) return;
    el.textContent = `Events updated ${when.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
    el.title = when.toLocaleString();
    el.hidden = false;
    const sep = document.getElementById("lastUpdatedSep");
    if (sep) sep.hidden = false;
  }

  /* Scroll to one event's card, switching Upcoming/Past and clearing filters if it is hidden. */
  function focusEvent(id, delay = 0) {
    const ev = ALL_EVENTS.find(e => e.id === id);
    if (!ev) return;
    if (!document.body.classList.contains("view-list")) setViewMode("list", true);
    const wantMode = isUpcoming(ev) ? "upcoming" : "past";
    if (dateMode !== wantMode) {
      dateMode = wantMode;
      document.querySelectorAll(".dms-btn").forEach(b => b.classList.toggle("active", b.dataset.mode === wantMode));
      applyFilters();
    }
    if (!lastFiltered.includes(ev)) document.getElementById("chipAll")?.click();
    setTimeout(() => {
      const row = document.querySelector(`.row[data-id="${id}"]`);
      if (!row) return;
      document.querySelectorAll(".row.highlighted").forEach(r => r.classList.remove("highlighted"));
      row.classList.add("highlighted");
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      showToast(`📍 ${ev.name}`);
    }, delay);
  }

  /* ============ Hero: group stats, next hop, photo collage, borough line ============ */
  const HERO_STATIONS = [
    { loc: "Manhattan", label: "Manhattan", bullet: "M", color: "#0039A6" },
    { loc: "Brooklyn", label: "Brooklyn", bullet: "B", color: "#FF6319" },
    { loc: "Queens", label: "Queens", bullet: "Q", color: "#B933AD" },
    { loc: "Bronx", label: "Bronx", bullet: "X", color: "#00933C" },
    { loc: "Staten Island", label: "Staten Is.", bullet: "S", color: "#808183" },
    { loc: "Outside NYC", label: "Day trips", bullet: "✈", color: "#FCCC0A", dark: true },
  ];

  function stripEmoji(str) {
    return (str || "").replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu, "").replace(/\s+/g, " ").replace(/[\s!]+$/, "").trim();
  }

  // Meetup serves smaller renditions at the same path: highres_123.jpeg -> 600_123.webp
  function thumbUrl(url) {
    return /meetupstatic\.com\/photos\/.+\/highres_\d+\.jpe?g$/.test(url || "")
      ? url.replace(/highres_(\d+)\.jpe?g$/, "600_$1.webp") : url;
  }

  function relativeDay(iso) {
    const days = Math.round((new Date(iso + "T00:00:00") - new Date(todayISO + "T00:00:00")) / 86400000);
    if (days <= 0) return "today";
    if (days === 1) return "tomorrow";
    if (days < 7) return `in ${days} days`;
    return "on " + new Date(iso + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }

  function stationCount(st) {
    return ALL_EVENTS.filter(ev => st.loc === "Outside NYC"
      ? (ev.region === "outside" || ev.region === "nearby")
      : (ev.region === "nyc" && ev.borough === st.loc)).length;
  }

  function syncHeroStations() {
    document.querySelectorAll(".hero-station").forEach(btn => {
      const on = locMulti.values.size === 1 && locMulti.values.has(btn.dataset.loc);
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function renderHero() {
    if (!ALL_EVENTS.length) return;
    const byTime = (a, b) => ((a.start || "") + (a.startTime || "")).localeCompare((b.start || "") + (b.startTime || ""));
    const past = ALL_EVENTS.filter(ev => !isUpcoming(ev));
    const upcoming = ALL_EVENTS.filter(isUpcoming).sort(byTime);
    const rsvps = ALL_EVENTS.reduce((n, ev) => n + (ev.rsvpCount || 0), 0);
    const boroughs = new Set(ALL_EVENTS.filter(ev => ev.region === "nyc" && ev.borough).map(ev => ev.borough)).size;
    const trips = ALL_EVENTS.filter(ev => ev.region !== "nyc").length;

    const stats = document.getElementById("heroStats");
    if (stats) {
      stats.innerHTML = [
        [past.length, "hops so far"],
        [rsvps.toLocaleString(), "RSVPs"],
        [boroughs, boroughs === 1 ? "borough" : "boroughs"],
        [trips, "trips out of town"],
      ].map(([n, l]) => `<div><dt>${escapeAttr(String(n))}</dt><dd>${l}</dd></div>`).join("");
    }

    const nextBtn = document.getElementById("heroNextBtn");
    const next = upcoming[0];
    if (nextBtn && next) {
      nextBtn.hidden = false;
      nextBtn.innerHTML = `<span class="hero-next-label">Next hop ${escapeAttr(relativeDay(next.start))}</span><span class="hero-next-name">${escapeAttr(stripEmoji(next.name))} →</span>`;
      nextBtn.onclick = () => focusEvent(next.id);
    }

    const collage = document.getElementById("heroCollage");
    if (collage) {
      // Prefer real group photos (gallery album covers) over text-heavy Meetup flyers.
      // Albums are members-only, so their covers are used only once this browser has unlocked the gallery.
      const seen = new Set();
      const fromGallery = (isGalleryUnlocked() ? (GALLERY_ALBUMS || []) : [])
        .map(a => ({ ev: ALL_EVENTS.find(e => e.id === a.eventId), img: a.coverPhoto }))
        .filter(p => p.ev && p.img);
      const fromEvents = [...upcoming.slice(0, 1), ...past.sort(byTime).reverse()]
        .filter(ev => ev.customImage)
        .map(ev => ({ ev, img: thumbUrl(ev.customImage) }));
      const picks = [...fromGallery, ...fromEvents]
        .filter(p => !seen.has(p.ev.id) && !seen.has(p.img) && seen.add(p.ev.id) && seen.add(p.img))
        .slice(0, 3);
      collage.innerHTML = picks.map(({ ev, img }, i) => `
        <button type="button" class="polaroid p${i}" data-id="${ev.id}" title="${escapeAttr(ev.name)}">
          <img src="${escapeAttr(img)}" alt="" referrerpolicy="no-referrer">
          <span>${escapeAttr(stripEmoji(ev.name))}</span>
        </button>`).join("");
      collage.querySelectorAll(".polaroid").forEach(b => b.addEventListener("click", () => focusEvent(Number(b.dataset.id))));
      collage.querySelectorAll("img").forEach(img => img.addEventListener("error", () => img.closest(".polaroid")?.remove()));
    }

    const stations = document.getElementById("heroStations");
    if (stations) {
      stations.innerHTML = HERO_STATIONS.map(st => {
        const n = stationCount(st);
        return `<button type="button" class="hero-station" data-loc="${escapeAttr(st.loc)}" aria-pressed="false" title="Show ${escapeAttr(st.loc)} events">
          <span class="hero-station-bullet" style="--line:${st.color};${st.dark ? "color:#1A1A1A;" : ""}">${st.bullet}</span>
          <span class="hero-station-name">${escapeAttr(st.label)}</span>
          <span class="hero-station-count">${n} ${n === 1 ? "hop" : "hops"}</span>
        </button>`;
      }).join("");
      stations.querySelectorAll(".hero-station").forEach(btn => btn.addEventListener("click", () => {
        if (hopToLocation) hopToLocation(btn.dataset.loc);
        if (locMulti.values.size && !lastFiltered.length && dateMode === "upcoming") {
          dateMode = "past";
          document.querySelectorAll(".dms-btn").forEach(b => b.classList.toggle("active", b.dataset.mode === "past"));
          applyFilters();
          updateUrlState();
          showToast(`No upcoming hops in ${btn.dataset.loc} yet — showing past ones`);
        }
        syncHeroStations();
        document.getElementById("countLine")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }));
      syncHeroStations();
    }
  }

  /* ============ Community Photo Gallery Logic ============ */
  const GALLERY_STORAGE_KEY = "borohop_gallery_unlocked";
  const GALLERY_PASSCODES = ["borohop", "borohop2026", "boroughhoppers"];
  let activeGalleryBorough = "all";
  let activeLightboxPhotos = [];
  let activeLightboxIndex = 0;

  function openGalleryAlbum(albumId) {
    const album = (GALLERY_ALBUMS || []).find(a => a.id === albumId);
    if (!album) return;
    activeAlbum = album;
    setViewMode("gallery", true);
  }

  function isGalleryUnlocked() {
    return localStorage.getItem(GALLERY_STORAGE_KEY) === "1";
  }

  async function loadGalleryData() {
    if (GALLERY_ALBUMS) return GALLERY_ALBUMS;
    try {
      const res = await fetch("./data/gallery.json");
      if (!res.ok) throw new Error("Could not load gallery.json");
      GALLERY_ALBUMS = await res.json();
      return GALLERY_ALBUMS;
    } catch (e) {
      console.warn("Failed to load gallery data:", e);
      GALLERY_ALBUMS = [];
      return [];
    }
  }

  function initGalleryView() {
    const lockScreen = document.getElementById("galleryLockScreen");
    const unlockedScreen = document.getElementById("galleryUnlockedScreen");
    if (!lockScreen || !unlockedScreen) return;

    const urlKey = new URLSearchParams(window.location.search).get("key");
    if (urlKey && GALLERY_PASSCODES.includes(urlKey.trim().toLowerCase())) {
      localStorage.setItem(GALLERY_STORAGE_KEY, "1");
    }

    if (!isGalleryUnlocked()) {
      lockScreen.hidden = false;
      unlockedScreen.hidden = true;
      setupGalleryLockScreen();
    } else {
      lockScreen.hidden = true;
      unlockedScreen.hidden = false;
      renderGallery();
    }
  }

  function setupGalleryLockScreen() {
    const form = document.getElementById("galleryPasscodeForm");
    const input = document.getElementById("galleryPasscodeInput");
    const err = document.getElementById("galleryLockError");

    if (form && !form.dataset.bound) {
      form.dataset.bound = "true";
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const code = (input?.value || "").trim().toLowerCase();
        if (GALLERY_PASSCODES.includes(code)) {
          localStorage.setItem(GALLERY_STORAGE_KEY, "1");
          if (err) err.hidden = true;
          showToast("🔓 Gallery unlocked!");
          initGalleryView();
        } else {
          if (err) err.hidden = false;
          input?.focus();
        }
      });
    }
  }

  function lockGallery() {
    localStorage.removeItem(GALLERY_STORAGE_KEY);
    showToast("🔒 Gallery locked");
    activeAlbum = null;
    initGalleryView();
    updateUrlState(true);
  }

  async function renderGallery() {
    const albums = await loadGalleryData();
    const albumsGrid = document.getElementById("galleryAlbumsGrid");
    const albumsView = document.getElementById("galleryAlbumsView");
    const singleView = document.getElementById("gallerySingleAlbumView");

    if (!albumsGrid) return;

    const urlAlbumId = new URLSearchParams(window.location.search).get("album");
    if (urlAlbumId) {
      const found = albums.find(a => a.id === urlAlbumId);
      activeAlbum = found || null;
    } else {
      activeAlbum = null;
    }

    if (activeAlbum) {
      albumsView.hidden = true;
      singleView.hidden = false;
      renderActiveAlbum();
    } else {
      albumsView.hidden = false;
      singleView.hidden = true;
      renderAlbumsList(albums);
    }
  }

  function renderAlbumsList(albums) {
    const albumsGrid = document.getElementById("galleryAlbumsGrid");
    if (!albumsGrid) return;

    const filtered = activeGalleryBorough === "all"
      ? albums
      : albums.filter(a => (a.borough || "").toLowerCase() === activeGalleryBorough.toLowerCase());

    if (!filtered.length) {
      albumsGrid.innerHTML = `
        <div style="grid-column:1/-1;text-align:center;padding:48px 16px;color:var(--ink-soft);">
          <div style="font-size:32px;margin-bottom:8px;">📸</div>
          <p>No photo albums found for this filter.</p>
        </div>
      `;
      return;
    }

    albumsGrid.innerHTML = filtered.map(album => {
      const photoCount = (album.photos || []).length;
      const countLabel = `${photoCount} ${photoCount === 1 ? 'photo' : 'photos'}`;
      const gPhotosBadge = album.googlePhotosUrl
        ? `<span class="badge" style="background:#4285F4;color:#fff;">Google Photos ↗</span>`
        : "";

      return `
        <div class="gallery-album-card" data-album-id="${escapeAttr(album.id)}">
          <div class="gallery-album-cover-wrap">
            <img class="gallery-album-cover-img" src="${escapeAttr(album.coverPhoto)}" alt="${escapeAttr(album.title)}" loading="lazy">
            <span class="gallery-album-count-badge">📸 ${countLabel}</span>
          </div>
          <div class="gallery-album-info">
            <h3 class="gallery-album-title">${escapeAttr(album.title)}</h3>
            <div class="gallery-album-meta">
              <span class="badge boro">${escapeAttr(album.borough || "NYC")}</span>
              <span>🗓️ ${escapeAttr(album.date || "")}</span>
              ${gPhotosBadge}
            </div>
            ${album.description ? `<p class="gallery-album-desc">${escapeAttr(album.description)}</p>` : ""}
            <div class="gallery-album-footer-link">View Album Photos →</div>
          </div>
        </div>
      `;
    }).join("");

    albumsGrid.querySelectorAll(".gallery-album-card").forEach(card => {
      card.addEventListener("click", () => {
        const id = card.dataset.albumId;
        const album = (GALLERY_ALBUMS || []).find(a => a.id === id);
        if (album) {
          activeAlbum = album;
          renderGallery();
          updateUrlState();
        }
      });
    });
  }

  function renderActiveAlbum() {
    if (!activeAlbum) return;
    const titleEl = document.getElementById("galleryActiveAlbumTitle");
    const metaEl = document.getElementById("galleryActiveAlbumMeta");
    const descEl = document.getElementById("galleryActiveAlbumDesc");
    const actionsEl = document.getElementById("galleryActiveAlbumActions");
    const photosGrid = document.getElementById("galleryPhotosGrid");

    if (titleEl) titleEl.textContent = activeAlbum.title;
    if (descEl) descEl.textContent = activeAlbum.description || "";
    if (metaEl) {
      metaEl.innerHTML = `
        <span class="badge boro">${escapeAttr(activeAlbum.borough || "NYC")}</span>
        <span>🗓️ ${escapeAttr(activeAlbum.date || "")}</span>
        <span>📸 ${(activeAlbum.photos || []).length} photos</span>
      `;
    }
    if (actionsEl) {
      let actionsHtml = "";
      if (activeAlbum.googlePhotosUrl) {
        actionsHtml += `<a class="pill-btn primary" href="${escapeAttr(activeAlbum.googlePhotosUrl)}" target="_blank" rel="noopener noreferrer">📸 Google Photos Album ↗</a>`;
      }
      actionsEl.innerHTML = actionsHtml;
    }

    if (photosGrid) {
      const photos = activeAlbum.photos || [];
      if (!photos.length) {
        photosGrid.innerHTML = `
          <div style="grid-column:1/-1;text-align:center;padding:48px 16px;color:var(--ink-soft);">
            <p>No photos uploaded for this album yet.</p>
          </div>
        `;
        return;
      }

      photosGrid.innerHTML = photos.map((p, idx) => `
        <div class="gallery-photo-item" data-photo-idx="${idx}">
          <img class="gallery-photo-img" src="${escapeAttr(p.thumbUrl || p.url)}" alt="${escapeAttr(p.caption || activeAlbum.title)}" loading="lazy">
          <div class="gallery-photo-overlay">
            <div class="gallery-photo-caption">${escapeAttr(p.caption || "")}</div>
            ${p.credit ? `<div class="gallery-photo-credit">📷 ${escapeAttr(p.credit)}</div>` : ""}
          </div>
        </div>
      `).join("");

      photosGrid.querySelectorAll(".gallery-photo-item").forEach(item => {
        item.addEventListener("click", () => {
          const idx = Number(item.dataset.photoIdx);
          openLightbox(activeAlbum.photos, idx);
        });
      });
    }
  }

  /* ============ Lightbox Logic ============ */
  const lightbox = document.getElementById("galleryLightbox");
  const lightboxImg = document.getElementById("lightboxImg");
  const lightboxCaption = document.getElementById("lightboxCaption");
  const lightboxCounter = document.getElementById("lightboxCounter");
  const lightboxCloseBtn = document.getElementById("lightboxCloseBtn");
  const lightboxPrevBtn = document.getElementById("lightboxPrevBtn");
  const lightboxNextBtn = document.getElementById("lightboxNextBtn");
  const lightboxBackdrop = document.getElementById("lightboxBackdrop");

  function openLightbox(photos, startIndex) {
    if (!lightbox || !photos || !photos.length) return;
    activeLightboxPhotos = photos;
    activeLightboxIndex = Math.max(0, Math.min(startIndex, photos.length - 1));
    updateLightbox();
    lightbox.hidden = false;
    document.body.classList.add("modal-open");
  }

  function closeLightbox() {
    if (!lightbox) return;
    lightbox.hidden = true;
    document.body.classList.remove("modal-open");
  }

  function updateLightbox() {
    const photo = activeLightboxPhotos[activeLightboxIndex];
    if (!photo) return;
    if (lightboxImg) {
      lightboxImg.src = photo.url;
      lightboxImg.alt = photo.caption || "Community photo";
    }
    if (lightboxCaption) {
      let cap = photo.caption || "";
      if (photo.credit) cap += ` • 📷 ${photo.credit}`;
      lightboxCaption.textContent = cap;
    }
    if (lightboxCounter) {
      lightboxCounter.textContent = `${activeLightboxIndex + 1} of ${activeLightboxPhotos.length}`;
    }
    if (lightboxPrevBtn) lightboxPrevBtn.style.visibility = activeLightboxIndex > 0 ? "visible" : "hidden";
    if (lightboxNextBtn) lightboxNextBtn.style.visibility = activeLightboxIndex < activeLightboxPhotos.length - 1 ? "visible" : "hidden";
  }

  function nextLightboxPhoto() {
    if (activeLightboxIndex < activeLightboxPhotos.length - 1) {
      activeLightboxIndex++;
      updateLightbox();
    }
  }

  function prevLightboxPhoto() {
    if (activeLightboxIndex > 0) {
      activeLightboxIndex--;
      updateLightbox();
    }
  }

  lightboxCloseBtn?.addEventListener("click", closeLightbox);
  lightboxBackdrop?.addEventListener("click", closeLightbox);
  lightboxPrevBtn?.addEventListener("click", prevLightboxPhoto);
  lightboxNextBtn?.addEventListener("click", nextLightboxPhoto);

  /* Back to albums button */
  document.getElementById("galleryBackToAlbumsBtn")?.addEventListener("click", () => {
    activeAlbum = null;
    updateUrlState(true);
    renderGallery();
  });

  /* Event card photos button delegation */
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".event-gallery-btn");
    if (btn && btn.dataset.albumId) {
      e.preventDefault();
      openGalleryAlbum(btn.dataset.albumId);
    }
  });

  /* Lock button */
  document.getElementById("galleryLockBtn")?.addEventListener("click", lockGallery);

  /* Add Photos / Upload Modal */
  const uploadModal = document.getElementById("galleryUploadModal");
  const addPhotosBtn = document.getElementById("galleryAddPhotosBtn");
  const uploadCloseBtn = document.getElementById("galleryUploadCloseBtn");

  addPhotosBtn?.addEventListener("click", () => {
    if (uploadModal) uploadModal.hidden = false;
    if (modalBackdrop) modalBackdrop.hidden = false;
  });

  uploadCloseBtn?.addEventListener("click", () => {
    if (uploadModal) uploadModal.hidden = true;
    if (modalBackdrop) modalBackdrop.hidden = true;
  });

  document.getElementById("googlePhotosLinkForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("googlePhotosUrlInput");
    const val = (input?.value || "").trim();
    if (val) {
      if (activeAlbum) {
        activeAlbum.googlePhotosUrl = val;
        renderActiveAlbum();
      }
      showToast("📸 Google Photos album linked!");
      if (uploadModal) uploadModal.hidden = true;
      if (modalBackdrop) modalBackdrop.hidden = true;
      if (input) input.value = "";
    }
  });

  /* Borough Chips in Gallery */
  document.querySelectorAll("#galleryBoroughChips .chip").forEach(chip => {
    chip.addEventListener("click", () => {
      document.querySelectorAll("#galleryBoroughChips .chip").forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      activeGalleryBorough = chip.dataset.borough || "all";
      activeAlbum = null;
      renderGallery();
    });
  });

  /* Keyboard controls for Lightbox and Escape for Modals */
  document.addEventListener("keydown", (e) => {
    if (lightbox && !lightbox.hidden) {
      if (e.key === "ArrowRight") nextLightboxPhoto();
      if (e.key === "ArrowLeft") prevLightboxPhoto();
      if (e.key === "Escape") closeLightbox();
    }
    if (uploadModal && !uploadModal.hidden && e.key === "Escape") {
      uploadModal.hidden = true;
      if (modalBackdrop) modalBackdrop.hidden = true;
    }
  });

  /* Browser Back/Forward navigation */
  window.addEventListener("popstate", () => {
    if (lightbox && !lightbox.hidden) {
      closeLightbox();
    }
    const params = new URLSearchParams(window.location.search);
    const view = params.get("view") || "list";
    const albumId = params.get("album");
    if (GALLERY_ALBUMS) {
      activeAlbum = albumId ? (GALLERY_ALBUMS.find(a => a.id === albumId) || null) : null;
    }
    setViewMode(view, false);
    if (view === "gallery") {
      renderGallery();
    }
  });

  /* ============ Ideas board: suggest an event & vote ============ */
  // Backed by the Cloudflare Worker in cloudflare/ideas. The API URL comes from the
  // borohop-ideas-api meta tag; localStorage "borohop_ideas_api" overrides it for local testing.
  const IDEAS_API = (localStorage.getItem("borohop_ideas_api")
    || document.querySelector('meta[name="borohop-ideas-api"]')?.content || "").trim().replace(/\/+$/, "");
  // Until the Worker is deployed and its URL is in the meta tag, hide the Ideas tab and links.
  if (!IDEAS_API) document.body.classList.add("ideas-off");
  const VOTER_KEY = "borohop_voter";
  const MY_IDEAS_KEY = "borohop_my_ideas";
  const ADMIN_KEY = "borohop_ideas_admin";

  const ideasState = { ideas: [], tab: "top", loaded: false, loading: false, error: "" };

  function voterId() {
    let id = localStorage.getItem(VOTER_KEY);
    if (!id || !/^[A-Za-z0-9-]{16,64}$/.test(id)) {
      id = (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join(""));
      localStorage.setItem(VOTER_KEY, id);
    }
    return id;
  }

  async function ideasFetch(path, { method = "GET", body, admin = false } = {}) {
    const headers = {};
    if (body) headers["Content-Type"] = "application/json";
    if (admin) headers.Authorization = `Bearer ${localStorage.getItem(ADMIN_KEY) || ""}`;
    const res = await fetch(IDEAS_API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function myIdeas() {
    try { return JSON.parse(localStorage.getItem(MY_IDEAS_KEY) || "[]"); } catch { return []; }
  }
  function saveMyIdeas(list) {
    localStorage.setItem(MY_IDEAS_KEY, JSON.stringify(list.slice(-20)));
  }

  function timeAgo(iso) {
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    if (s < 86400 * 30) return `${Math.round(s / 86400)}d ago`;
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }

  function initIdeasView() {
    if (!IDEAS_API) {
      ideasState.error = "offline";
      renderIdeas();
      return;
    }
    if (!ideasState.loaded && !ideasState.loading) loadIdeas();
    else renderIdeas();
    if (localStorage.getItem(ADMIN_KEY)) loadAdminIdeas();
  }

  async function loadIdeas() {
    ideasState.loading = true;
    renderIdeas();
    try {
      const data = await ideasFetch(`/ideas?voter=${encodeURIComponent(voterId())}`);
      ideasState.ideas = data.ideas || [];
      ideasState.loaded = true;
      ideasState.error = "";
    } catch (err) {
      ideasState.error = err.message || "error";
    } finally {
      ideasState.loading = false;
      renderIdeas();
    }
  }

  function ideasForTab() {
    const list = ideasState.ideas;
    if (ideasState.tab === "planned") {
      return list.filter(i => i.status === "planned" || i.status === "done")
        .sort((a, b) => (a.status === "planned" ? 0 : 1) - (b.status === "planned" ? 0 : 1) || b.votes - a.votes);
    }
    const open = list.filter(i => i.status === "open");
    return ideasState.tab === "new"
      ? open.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      : open.sort((a, b) => b.votes - a.votes || b.createdAt.localeCompare(a.createdAt));
  }

  // admin: show organizer actions. readonly: static vote count (organizer list, your pending ideas).
  function ideaCardHtml(idea, { admin = false, readonly = admin } = {}) {
    const canVote = idea.status === "open" || idea.status === "planned";
    const voteBtn = readonly ? `<div class="idea-vote static"><span class="idea-vote-arrow">▲</span><span class="idea-vote-count">${idea.votes}</span></div>`
      : `<button type="button" class="idea-vote${idea.voted ? " voted" : ""}" data-idea-vote="${idea.id}" aria-pressed="${idea.voted ? "true" : "false"}" ${canVote ? "" : "disabled"} aria-label="${idea.voted ? "Remove your vote" : "Upvote"}: ${escapeAttr(idea.title)} (${idea.votes} votes)">
          <span class="idea-vote-arrow" aria-hidden="true">▲</span><span class="idea-vote-count">${idea.votes}</span>
        </button>`;
    const statusBadge = {
      planned: `<span class="badge idea-status planned">📅 Planned</span>`,
      done: `<span class="badge idea-status done">✓ Happened</span>`,
      pending: `<span class="badge idea-status pending">⏳ Pending</span>`,
      rejected: `<span class="badge idea-status rejected">Rejected</span>`,
    }[idea.status] || "";
    const meta = [
      idea.borough ? `<span class="badge badge-timing">📍 ${escapeAttr(idea.borough)}</span>` : "",
      idea.name ? `<span>by ${escapeAttr(idea.name)}</span>` : "",
      idea.createdAt ? `<span>${timeAgo(idea.createdAt)}</span>` : "",
    ].filter(Boolean).join('<span class="idea-dot" aria-hidden="true">·</span>');
    const links = [
      idea.eventUrl ? `<a class="pill-btn primary" href="${escapeAttr(idea.eventUrl)}" target="_blank" rel="noopener noreferrer">RSVP on Meetup ↗</a>` : "",
      idea.link ? `<a class="pill-btn" href="${escapeAttr(idea.link)}" target="_blank" rel="noopener noreferrer nofollow">More info ↗</a>` : "",
    ].filter(Boolean).join("");
    const adminActions = admin ? `<div class="idea-admin-actions">${adminButtons(idea)}</div>` : "";
    return `
      <li class="idea-card status-${idea.status}" data-idea-id="${idea.id}">
        ${voteBtn}
        <div class="idea-body">
          <div class="idea-head"><h3 class="idea-title">${escapeAttr(idea.title)}</h3>${statusBadge}</div>
          ${idea.details ? `<p class="idea-details">${escapeAttr(idea.details).replace(/\n/g, "<br>")}</p>` : ""}
          <div class="idea-meta">${meta}</div>
          ${links ? `<div class="idea-links">${links}</div>` : ""}
          ${adminActions}
        </div>
      </li>`;
  }

  function renderIdeas() {
    const listEl = document.getElementById("ideasList");
    const mineEl = document.getElementById("ideasMine");
    if (!listEl) return;
    document.querySelectorAll(".ideas-tab").forEach(t => {
      const on = t.dataset.tab === ideasState.tab;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
    });
    const suggestBtn = document.getElementById("ideasSuggestBtn");
    if (suggestBtn) suggestBtn.disabled = !IDEAS_API;

    if (ideasState.error === "offline") {
      listEl.innerHTML = `<li class="ideas-empty"><div class="ideas-empty-icon">🔌</div><strong>The ideas board isn't connected yet.</strong>Check back soon. Until then, share ideas in the Meetup group chat.</li>`;
      if (mineEl) mineEl.innerHTML = "";
      return;
    }
    if (ideasState.loading && !ideasState.loaded) {
      listEl.innerHTML = `<li class="ideas-empty"><div class="ideas-empty-icon">⏳</div>Loading ideas…</li>`;
      return;
    }
    if (ideasState.error && !ideasState.loaded) {
      listEl.innerHTML = `<li class="ideas-empty"><div class="ideas-empty-icon">⚠️</div><strong>Couldn't load ideas.</strong><button type="button" class="pill-btn" id="ideasRetryBtn">Try again</button></li>`;
      document.getElementById("ideasRetryBtn")?.addEventListener("click", loadIdeas);
      return;
    }

    // Your own suggestions that an organizer hasn't approved yet (kept for 30 days).
    const publicIds = new Set(ideasState.ideas.map(i => i.id));
    const monthAgo = Date.now() - 30 * 86400000;
    const mine = myIdeas().filter(m => !publicIds.has(m.id) && m.at > monthAgo);
    saveMyIdeas(mine);
    if (mineEl) {
      mineEl.innerHTML = mine.length ? `<p class="ideas-mine-title">Your suggestions awaiting approval</p>
        <ul class="ideas-list">${mine.map(m => ideaCardHtml({ id: m.id, title: m.title, status: "pending", votes: 0, createdAt: new Date(m.at).toISOString() }, { readonly: true })).join("")}</ul>` : "";
    }

    const list = ideasForTab();
    if (!list.length) {
      const empty = {
        top: ["💡", "No ideas yet.", "Be the first to suggest a hop!"],
        new: ["💡", "No ideas yet.", "Be the first to suggest a hop!"],
        planned: ["📅", "Nothing planned from the board yet.", "Upvote the ideas you'd come to. The top ones get planned."],
      }[ideasState.tab];
      listEl.innerHTML = `<li class="ideas-empty"><div class="ideas-empty-icon">${empty[0]}</div><strong>${empty[1]}</strong>${empty[2]}</li>`;
      return;
    }
    listEl.innerHTML = list.map(i => ideaCardHtml(i)).join("");
  }

  async function toggleVote(id, btn) {
    const idea = ideasState.ideas.find(i => i.id === id);
    if (!idea || btn.dataset.busy) return;
    btn.dataset.busy = "1";
    const add = !idea.voted;
    // Optimistic update; rolled back if the request fails.
    idea.voted = add;
    idea.votes += add ? 1 : -1;
    renderIdeas();
    try {
      const res = await ideasFetch(`/ideas/${id}/vote`, { method: add ? "POST" : "DELETE", body: { voter: voterId() } });
      idea.votes = res.votes;
      idea.voted = res.voted;
      if (add) showToast("👍 Vote counted");
    } catch (err) {
      idea.voted = !add;
      idea.votes += add ? -1 : 1;
      showToast(err.message || "Couldn't save your vote");
    }
    renderIdeas();
  }

  /* --- modals --- */
  function openIdeasModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.hidden = false;
    document.body.classList.add("modal-open");
    setTimeout(() => modal.querySelector("input:not([tabindex='-1']), textarea")?.focus(), 30);
  }
  function closeIdeasModals() {
    document.querySelectorAll(".ideas-modal").forEach(m => { m.hidden = true; });
    document.body.classList.remove("modal-open");
  }
  document.querySelectorAll(".ideas-modal [data-close-modal]").forEach(b => b.addEventListener("click", closeIdeasModals));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.querySelector(".ideas-modal:not([hidden])")) closeIdeasModals();
  });

  document.getElementById("ideasSuggestBtn")?.addEventListener("click", () => openIdeasModal("ideasSuggestModal"));

  document.getElementById("ideasSuggestForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const errEl = document.getElementById("ideasFormError");
    const submitBtn = document.getElementById("ideasSubmitBtn");
    const data = Object.fromEntries(new FormData(form).entries());
    errEl.hidden = true;
    if ((data.title || "").trim().length < 3) {
      errEl.textContent = "Give your idea a title (at least 3 characters).";
      errEl.hidden = false;
      form.title.focus();
      return;
    }
    submitBtn.disabled = true;
    submitBtn.textContent = "Sending…";
    try {
      const res = await ideasFetch("/ideas", { method: "POST", body: data });
      if (res.id) saveMyIdeas([...myIdeas(), { id: res.id, title: data.title.trim(), at: Date.now() }]);
      form.reset();
      closeIdeasModals();
      showToast("💡 Thanks! Your idea will appear once an organizer approves it.");
      renderIdeas();
      if (localStorage.getItem(ADMIN_KEY)) loadAdminIdeas();
    } catch (err) {
      errEl.textContent = err.message || "Couldn't send your idea. Try again?";
      errEl.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Submit idea";
    }
  });

  document.querySelectorAll(".ideas-tab").forEach(t => t.addEventListener("click", () => {
    ideasState.tab = t.dataset.tab;
    renderIdeas();
  }));

  document.getElementById("ideasList")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-idea-vote]");
    if (btn) toggleVote(Number(btn.dataset.ideaVote), btn);
  });

  // "Suggest one" / "vote on ideas" links under the event list
  document.querySelectorAll("[data-open-ideas]").forEach(b => b.addEventListener("click", () => {
    setViewMode("ideas", true);
    window.scrollTo({ top: document.getElementById("toolbarLines").getBoundingClientRect().top + window.scrollY - 12, behavior: "smooth" });
    if (b.dataset.openIdeas === "suggest" && IDEAS_API) openIdeasModal("ideasSuggestModal");
  }));

  /* --- organizer tools --- */
  function adminButtons(idea) {
    const b = (action, label, cls = "") => `<button type="button" class="pill-btn ${cls}" data-admin-action="${action}" data-id="${idea.id}">${label}</button>`;
    const byStatus = {
      pending: [b("open", "✓ Approve", "primary"), b("rejected", "Reject")],
      open: [b("planned", "📅 Mark planned", "primary"), b("rejected", "Reject")],
      planned: [b("done", "✓ Mark happened", "primary"), b("planned", "Edit Meetup link"), b("open", "Back to open")],
      done: [b("open", "Back to open")],
      rejected: [b("open", "Approve after all")],
    };
    return [...(byStatus[idea.status] || []), b("delete", "Delete", "danger")].join("");
  }

  async function loadAdminIdeas() {
    const section = document.getElementById("ideasAdmin");
    const listEl = document.getElementById("ideasAdminList");
    if (!section || !listEl || !IDEAS_API) return;
    try {
      const { ideas } = await ideasFetch("/admin/ideas", { admin: true });
      section.hidden = false;
      document.getElementById("ideasOrganizerBtn").hidden = true;
      const pending = ideas.filter(i => i.status === "pending").length;
      section.querySelector("strong").textContent = `🛠️ Organizer · ${pending} pending`;
      listEl.innerHTML = ideas.length ? ideas.map(i => ideaCardHtml(i, { admin: true })).join("") : `<li class="ideas-empty">No ideas yet.</li>`;
    } catch (err) {
      if (err.status === 401) {
        localStorage.removeItem(ADMIN_KEY);
        section.hidden = true;
        document.getElementById("ideasOrganizerBtn").hidden = false;
      }
      showToast(err.message || "Couldn't load organizer view");
    }
  }

  document.getElementById("ideasOrganizerBtn")?.addEventListener("click", () => {
    if (!IDEAS_API) { showToast("The ideas board isn't connected yet"); return; }
    openIdeasModal("ideasAdminModal");
  });

  document.getElementById("ideasAdminForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const token = e.target.token.value.trim();
    const errEl = document.getElementById("ideasAdminError");
    localStorage.setItem(ADMIN_KEY, token);
    try {
      await ideasFetch("/admin/ideas", { admin: true });
      errEl.hidden = true;
      e.target.reset();
      closeIdeasModals();
      showToast("🛠️ Signed in as organizer");
      loadAdminIdeas();
    } catch (err) {
      localStorage.removeItem(ADMIN_KEY);
      errEl.textContent = err.message || "Couldn't sign in";
      errEl.hidden = false;
    }
  });

  document.getElementById("ideasAdminLockBtn")?.addEventListener("click", () => {
    localStorage.removeItem(ADMIN_KEY);
    document.getElementById("ideasAdmin").hidden = true;
    document.getElementById("ideasOrganizerBtn").hidden = false;
    showToast("Signed out");
  });

  document.getElementById("ideasAdminList")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-admin-action]");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const action = btn.dataset.adminAction;
    const idea = { id, title: btn.closest(".idea-card")?.querySelector(".idea-title")?.textContent || "" };
    try {
      if (action === "delete") {
        if (!confirm(`Delete "${idea.title}"? This can't be undone.`)) return;
        await ideasFetch(`/admin/ideas/${id}`, { method: "DELETE", admin: true });
      } else {
        const body = { status: action };
        if (action === "planned") {
          const url = prompt("Link to the Meetup event (optional):", "");
          if (url === null) return;
          body.eventUrl = url.trim();
        }
        await ideasFetch(`/admin/ideas/${id}`, { method: "PATCH", body, admin: true });
      }
      await Promise.all([loadAdminIdeas(), loadIdeas()]);
    } catch (err) {
      showToast(err.message || "Couldn't update that idea");
    }
  });

  loadEventsData();

})();
