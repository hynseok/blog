(() => {
  const STORAGE_KEY = "blog_deadlines_filters_v1";

  const upcomingEl = document.getElementById("dl-upcoming");
  const pastSectionEl = document.getElementById("dl-past-section");
  const pastEl = document.getElementById("dl-past");
  const emptyEl = document.getElementById("dl-empty");
  const countEl = document.getElementById("dl-count");
  const searchEl = document.getElementById("dl-search");
  const showPastEl = document.getElementById("dl-show-past");
  const resetBtn = document.getElementById("dl-reset");
  const userTzEl = document.getElementById("dl-user-tz");
  const chips = Array.from(document.querySelectorAll(".dl-chip"));

  if (!upcomingEl) return;

  // Detect visitor timezone
  const userTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Local";
  if (userTzEl) userTzEl.textContent = userTz;

  // Parse timezone string ("AoE", "UTC", "UTC-8", "UTC+9", "-12:00") into ISO offset
  function tzToOffset(tzRaw) {
    const tz = (tzRaw || "AoE").trim().toUpperCase();
    if (tz === "AOE") return "-12:00";
    if (tz === "UTC" || tz === "GMT" || tz === "Z") return "+00:00";
    const m = tz.match(/^(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d{2}))?$/);
    if (m) {
      const sign = m[1];
      const hh = m[2].padStart(2, "0");
      const mm = (m[3] || "00").padStart(2, "0");
      return `${sign}${hh}:${mm}`;
    }
    return "-12:00";
  }

  // Parse "YYYY-MM-DD HH:MM" + timezone into Date object
  function parseDeadline(dateStr, tzStr) {
    if (!dateStr) return null;
    const cleaned = dateStr.trim().replace(" ", "T");
    const hasTime = cleaned.includes("T");
    const isoBody = hasTime
      ? (cleaned.length === 16 ? `${cleaned}:59` : cleaned)
      : `${cleaned}T23:59:59`;
    const offset = tzToOffset(tzStr);
    const d = new Date(`${isoBody}${offset}`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const localFormatter = new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  });

  function formatLocal(dateObj) {
    if (!dateObj) return "--";
    try {
      return localFormatter.format(dateObj);
    } catch {
      return dateObj.toLocaleString();
    }
  }

  function formatCountdown(diffMs, expected) {
    if (diffMs <= 0) return "Passed";
    const totalSec = Math.floor(diffMs / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    if (expected) {
      return `~ ${days}d ${pad(hours)}h ${pad(mins)}m`;
    }
    return `${days}d ${pad(hours)}h ${pad(mins)}m ${pad(secs)}s`;
  }

  // Generate RFC 5545 .ics calendar file
  function downloadICS(item) {
    if (!item.deadlineDate) return;
    const toIcsUtc = (d) =>
      d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    const start = new Date(item.deadlineDate.getTime() - 60 * 60 * 1000);
    const end = item.deadlineDate;
    const esc = (s) =>
      (s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");

    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//blog.cbum.org//Conference Deadlines//EN",
      "BEGIN:VEVENT",
      `UID:${item.id}@blog.cbum.org`,
      `DTSTAMP:${toIcsUtc(new Date())}`,
      `DTSTART:${toIcsUtc(start)}`,
      `DTEND:${toIcsUtc(end)}`,
      `SUMMARY:${esc(item.title)} Paper Deadline`,
      `DESCRIPTION:${esc(`${item.fullName}\nDeadline: ${item.rawDeadline} ${item.tz}\nURL: ${item.url}`)}`,
      item.url ? `URL:${item.url}` : "",
      "END:VEVENT",
      "END:VCALENDAR",
    ].filter(Boolean);

    const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${item.id}-deadline.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // Build structured items from DOM cards
  const cards = Array.from(upcomingEl.querySelectorAll(".dl-card"));
  const items = cards.map((el) => {
    const rawDeadline = el.dataset.deadline || "";
    const tz = el.dataset.tz || "AoE";
    const deadlineDate = parseDeadline(rawDeadline, tz);
    const expected = el.dataset.expected === "true";
    const tags = (el.dataset.tags || "")
      .split(",")
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);

    const localEl = el.querySelector(".dl-local-val");
    if (localEl && deadlineDate) {
      localEl.textContent = formatLocal(deadlineDate);
    }

    const item = {
      el,
      id: el.dataset.id || "",
      title: el.dataset.title || "",
      fullName: el.dataset.fullname || "",
      url: el.dataset.url || "",
      place: el.dataset.place || "",
      tags,
      tz,
      rawDeadline,
      deadlineDate,
      expected,
      timerEl: el.querySelector(".dl-timer"),
      searchBlob: `${el.dataset.title} ${el.dataset.fullname} ${el.dataset.place} ${tags.join(" ")}`.toLowerCase(),
      isPast: false,
    };

    const icsBtn = el.querySelector(".dl-ics-btn");
    if (icsBtn) {
      icsBtn.addEventListener("click", () => downloadICS(item));
    }

    return item;
  });

  // Sort & partition into upcoming vs past
  function partitionAndSort() {
    const now = Date.now();
    const upcoming = [];
    const past = [];

    for (const item of items) {
      const ts = item.deadlineDate ? item.deadlineDate.getTime() : Infinity;
      item.isPast = ts <= now;
      item.el.classList.toggle("dl-past", item.isPast);
      if (item.isPast) {
        past.push(item);
      } else {
        upcoming.push(item);
      }
    }

    upcoming.sort((a, b) => (a.deadlineDate?.getTime() || Infinity) - (b.deadlineDate?.getTime() || Infinity));
    past.sort((a, b) => (b.deadlineDate?.getTime() || 0) - (a.deadlineDate?.getTime() || 0));

    for (const item of upcoming) upcomingEl.appendChild(item.el);
    for (const item of past) pastEl.appendChild(item.el);
  }

  // Filter state (domain OR within group, tier OR within group, AND across groups)
  const selectedDomains = new Set();
  const selectedTiers = new Set();

  function loadFilters() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (saved && Array.isArray(saved.domains)) saved.domains.forEach((t) => selectedDomains.add(t));
      if (saved && Array.isArray(saved.tiers)) saved.tiers.forEach((t) => selectedTiers.add(t));
    } catch {
      // ignore storage errors
    }
    syncChipsUI();
  }

  function saveFilters() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          domains: Array.from(selectedDomains),
          tiers: Array.from(selectedTiers),
        })
      );
    } catch {
      // ignore storage errors
    }
  }

  function syncChipsUI() {
    for (const chip of chips) {
      const tag = chip.dataset.filterTag;
      const active = selectedDomains.has(tag) || selectedTiers.has(tag);
      chip.classList.toggle("is-active", active);
      chip.setAttribute("aria-pressed", String(active));
    }
    const hasFilters = selectedDomains.size > 0 || selectedTiers.size > 0 || (searchEl && searchEl.value.trim() !== "");
    if (resetBtn) resetBtn.hidden = !hasFilters;
  }

  function matchesFilters(item, query) {
    if (selectedDomains.size > 0 && !item.tags.some((t) => selectedDomains.has(t))) {
      return false;
    }
    if (selectedTiers.size > 0 && !item.tags.some((t) => selectedTiers.has(t))) {
      return false;
    }
    if (query && !item.searchBlob.includes(query)) {
      return false;
    }
    return true;
  }

  function applyFilters() {
    const query = (searchEl ? searchEl.value : "").trim().toLowerCase();
    let visibleUpcoming = 0;
    let visiblePast = 0;

    for (const item of items) {
      const visible = matchesFilters(item, query);
      item.el.hidden = !visible;
      if (visible) {
        if (item.isPast) visiblePast += 1;
        else visibleUpcoming += 1;
      }
    }

    if (emptyEl) emptyEl.hidden = visibleUpcoming > 0;
    if (countEl) {
      countEl.textContent = `Upcoming ${visibleUpcoming}` + (visiblePast > 0 ? ` · Past ${visiblePast}` : "");
    }
    if (pastSectionEl) {
      pastSectionEl.hidden = !(showPastEl && showPastEl.checked && visiblePast > 0);
    }
    syncChipsUI();
  }

  // Tick countdowns
  function updateTimers() {
    const now = Date.now();
    let needsRepartition = false;

    for (const item of items) {
      if (!item.timerEl || !item.deadlineDate) continue;
      const diff = item.deadlineDate.getTime() - now;
      if (!item.isPast && diff <= 0) {
        needsRepartition = true;
      }
      item.timerEl.textContent = formatCountdown(diff, item.expected);

      const isUrgent = !item.expected && diff > 0 && diff <= 14 * 86400 * 1000;
      const isSoon = !item.expected && diff > 14 * 86400 * 1000 && diff <= 30 * 86400 * 1000;
      item.timerEl.classList.toggle("is-urgent", isUrgent);
      item.timerEl.classList.toggle("is-soon", isSoon);
    }

    if (needsRepartition) {
      partitionAndSort();
      applyFilters();
    }
  }

  // Event listeners
  for (const chip of chips) {
    chip.addEventListener("click", () => {
      const tag = chip.dataset.filterTag;
      const group = chip.dataset.filterGroup;
      const set = group === "tier" ? selectedTiers : selectedDomains;
      if (set.has(tag)) set.delete(tag);
      else set.add(tag);
      saveFilters();
      applyFilters();
    });
  }

  if (searchEl) {
    searchEl.addEventListener("input", applyFilters);
  }

  if (showPastEl) {
    showPastEl.addEventListener("change", applyFilters);
  }

  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      selectedDomains.clear();
      selectedTiers.clear();
      if (searchEl) searchEl.value = "";
      saveFilters();
      applyFilters();
    });
  }

  // Initial render
  loadFilters();
  partitionAndSort();
  applyFilters();
  updateTimers();
  setInterval(updateTimers, 1000);
})();
