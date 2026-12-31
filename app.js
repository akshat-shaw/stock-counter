/* Shop Ledger Suite — Phone Counting App (Phase 2: List Mode + Flow Mode & Keypad) */
(function () {
  "use strict";

  const DEFAULT_FIRST_SHOP_ID = "shop_1";
  const DEFAULT_FIRST_SHOP_NAME = "SHAW F.L. OFF SHOP";
  const PHONE_SHOPS_KEY = "sls_phone_shops_v1";

  const STORAGE_KEY_CLOSING = "sls_phone_counting_v1";
  const NAV_KEY_CLOSING = "sls_phone_counting_nav_v1";
  const STORAGE_KEY_QC = "sls_phone_qc_counting_v1";
  const NAV_KEY_QC = "sls_phone_qc_counting_nav_v1";
  const THEME_KEY = "sls_counting_theme_v1";

  const Calc = window.CountingCalc;

  function loadShopRegistry() {
    let shops = [{ id: DEFAULT_FIRST_SHOP_ID, name: DEFAULT_FIRST_SHOP_NAME }];
    let activeShopId = DEFAULT_FIRST_SHOP_ID;
    try {
      const raw = localStorage.getItem(PHONE_SHOPS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.shops)) {
          const seen = new Set();
          const cleaned = [];
          for (const entry of parsed.shops) {
            if (!entry || typeof entry !== "object") continue;
            const id = String(entry.id || "").trim();
            if (!id || seen.has(id)) continue;
            seen.add(id);
            const fallback = id === DEFAULT_FIRST_SHOP_ID ? DEFAULT_FIRST_SHOP_NAME : id;
            const name = String(entry.name || fallback).trim() || fallback;
            cleaned.push({ id, name });
          }
          if (!seen.has(DEFAULT_FIRST_SHOP_ID)) {
            cleaned.unshift({ id: DEFAULT_FIRST_SHOP_ID, name: DEFAULT_FIRST_SHOP_NAME });
          }
          shops = cleaned;
        }
        if (typeof parsed.activeShopId === "string" && parsed.activeShopId.trim()) {
          const candidate = parsed.activeShopId.trim();
          if (shops.some((s) => s.id === candidate)) {
            activeShopId = candidate;
          }
        }
      }
    } catch (_) {}
    return { activeShopId, shops };
  }

  function saveShopRegistry(reg) {
    try {
      localStorage.setItem(PHONE_SHOPS_KEY, JSON.stringify({
        activeShopId: reg.activeShopId || DEFAULT_FIRST_SHOP_ID,
        shops: Array.isArray(reg.shops) ? reg.shops : [{ id: DEFAULT_FIRST_SHOP_ID, name: DEFAULT_FIRST_SHOP_NAME }]
      }));
    } catch (_) {}
  }

  let activePhoneShopId = loadShopRegistry().activeShopId;

  function getShopName(shopId) {
    const sid = shopId || DEFAULT_FIRST_SHOP_ID;
    const reg = loadShopRegistry();
    const found = reg.shops.find((s) => s.id === sid);
    if (found && found.name) return found.name;
    return sid === DEFAULT_FIRST_SHOP_ID ? DEFAULT_FIRST_SHOP_NAME : sid;
  }

  function shopExistsInRegistry(shopId) {
    if (!shopId) return false;
    return loadShopRegistry().shops.some((s) => s.id === shopId);
  }

  function ensurePhoneShop(shopId, shopName) {
    const sid = String(shopId || DEFAULT_FIRST_SHOP_ID).trim() || DEFAULT_FIRST_SHOP_ID;
    const cleanName = String(shopName || "").trim();
    const reg = loadShopRegistry();
    const existing = reg.shops.find((s) => s.id === sid);
    if (existing) {
      if (cleanName && existing.name !== cleanName) {
        existing.name = cleanName;
        saveShopRegistry(reg);
      }
      return existing;
    }
    const created = {
      id: sid,
      name: cleanName || (sid === DEFAULT_FIRST_SHOP_ID ? DEFAULT_FIRST_SHOP_NAME : sid)
    };
    reg.shops.push(created);
    saveShopRegistry(reg);
    return created;
  }

  function storageKeyForKind(kind, shopIdOpt) {
    const base = kind === "quick-counter" ? STORAGE_KEY_QC : STORAGE_KEY_CLOSING;
    const sid = shopIdOpt || activePhoneShopId || DEFAULT_FIRST_SHOP_ID;
    return sid === DEFAULT_FIRST_SHOP_ID ? base : `${sid}::${base}`;
  }

  function navKeyForKind(kind, shopIdOpt) {
    const base = kind === "quick-counter" ? NAV_KEY_QC : NAV_KEY_CLOSING;
    const sid = shopIdOpt || activePhoneShopId || DEFAULT_FIRST_SHOP_ID;
    return sid === DEFAULT_FIRST_SHOP_ID ? base : `${sid}::${base}`;
  }

  let activeSlotKind = "closing"; // "closing" | "quick-counter"
  let session = null; // { formatVersion, kind, shopId, shopName, hideExpectedStock, exportId, businessDate, exportedAt, items[], hasUnexportedChanges, lastExportedAt }
  let screen = "home"; // "home" | "count"
  let activeFilter = "all"; // "all" | "uncounted" | "counted"
  let searchQuery = "";
  let selectedRowId = null;
  let savedScrollTop = 0;
  let pendingScrollRestore = false;
  let scrollSaveTimer = null;
  let owlHomeSpeechTimer = null;
  let pendingImportSession = null;
  let toastTimer = null;

  // Flow mode state
  let mode = "list"; // "list" | "flow"
  let flowQueue = []; // array of item indices into session.items
  let flowPos = 0; // index into flowQueue
  let flowEditMode = "idle"; // "idle" | "append" | "replace" | "clear"
  let flowDraft = ""; // ASCII expression string being typed (e.g. "4*3+2")
  let flowOverStockArmed = false;
  let flowPendingKey = null; // key waiting for Add / Replace / Cancel modal
  let flowUndoStack = []; // [{ itemIndex, prevEntries, flowPos }]

  // DOM refs — Home & Shell
  const elHomeTopbar = document.getElementById("home-topbar");
  const elBtnHomeInstall = document.getElementById("btn-home-install");
  const elBtnHomeTheme = document.getElementById("btn-home-theme");
  const elHomeView = document.getElementById("home-view");
  const elHomeGreetingTitle = document.getElementById("home-greeting-title");
  const elHomeShopName = document.getElementById("home-shop-name");
  const elHomeShopSelect = document.getElementById("home-shop-select");
  const elHomeResumeCard = document.getElementById("home-resume-card");
  const elHomeResumeDate = document.getElementById("home-resume-date");
  const elHomeResumeStats = document.getElementById("home-resume-stats");
  const elHomeResumeUnsaved = document.getElementById("home-resume-unsaved");
  const elHomeResumeFill = document.getElementById("home-resume-fill");
  const elHomeResumePos = document.getElementById("home-resume-pos");
  const elBtnHomeResume = document.getElementById("btn-home-resume");
  const elHomeQcResumeCard = document.getElementById("home-qc-resume-card");
  const elHomeQcResumeDate = document.getElementById("home-qc-resume-date");
  const elHomeQcResumeStats = document.getElementById("home-qc-resume-stats");
  const elHomeQcResumeUnsaved = document.getElementById("home-qc-resume-unsaved");
  const elHomeQcResumeFill = document.getElementById("home-qc-resume-fill");
  const elHomeQcResumePos = document.getElementById("home-qc-resume-pos");
  const elBtnHomeQcResume = document.getElementById("btn-home-qc-resume");
  const elHomeImportTitle = document.getElementById("home-import-title");
  const elHomeError = document.getElementById("home-import-error");
  const elBtnHomeImport = document.getElementById("btn-home-import");
  const elBtnHomePaste = document.getElementById("btn-home-paste");

  // DOM refs — List & Counting Topbar
  const elListTopbar = document.getElementById("list-topbar");
  const elBtnListHome = document.getElementById("btn-list-home");
  const elListShopBadge = document.getElementById("list-shop-badge");
  const elListShopName = document.getElementById("list-shop-name");
  const elHeaderDate = document.getElementById("header-date");
  const elListView = document.getElementById("list-view");
  const elFileInput = document.getElementById("file-import-input");
  const elBtnImport = document.getElementById("btn-import");
  const elBtnExport = document.getElementById("btn-export");
  const elBtnInstall = document.getElementById("btn-install");
  const elBtnPasteMac = document.getElementById("btn-paste-mac");
  const elBtnCopyMac = document.getElementById("btn-copy-mac");
  const elBtnTheme = document.getElementById("btn-theme");
  let deferredInstallPrompt = null;
  const elSearchInput = document.getElementById("search-input");
  const elBtnSearchClear = document.getElementById("btn-search-clear");
  const elCntAll = document.getElementById("cnt-all");
  const elCntUncounted = document.getElementById("cnt-uncounted");
  const elCntCounted = document.getElementById("cnt-counted");
  const elProgressText = document.getElementById("progress-text");
  const elProgressFill = document.getElementById("progress-bar-fill");
  const elUnsavedBadge = document.getElementById("unsaved-badge");
  const elItemList = document.getElementById("item-list");
  const elItemListScroll = document.getElementById("item-list-scroll");
  const elAzIndex = document.getElementById("az-index");
  const elAzBubble = document.getElementById("az-bubble");
  const elListEmptyFilter = document.getElementById("list-empty-filter");

  const AZ_KEYS = ["#"].concat(Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)));
  let azTargetByKey = Object.create(null);
  let azActiveKeys = [];
  let azLetterMetrics = [];
  let azBubbleTimer = null;
  let azActiveKey = null;
  let azDragging = false;
  let azDragMode = null; // "touch" | "pointer" | null
  let azLastClientY = null;
  let azWaveRaf = 0;
  let listTopbarCollapsed = false;
  let topbarCollapseLockUntil = 0;

  // DOM refs — Flow Mode
  const elFlowView = document.getElementById("flow-view");
  const elBtnFlowBack = document.getElementById("btn-flow-back");
  const elFlowShopLabel = document.getElementById("flow-shop-label");
  const elBtnFlowPrev = document.getElementById("btn-flow-prev");
  const elBtnFlowUndo = document.getElementById("btn-flow-undo");
  const elFlowProgressLine = document.getElementById("flow-progress-line");
  const elFlowProgressFill = document.getElementById("flow-progress-fill");
  const elFlowSerial = document.getElementById("flow-serial");
  const elFlowSize = document.getElementById("flow-size");
  const elFlowMrp = document.getElementById("flow-mrp");
  const elFlowAvail = document.getElementById("flow-avail");
  const elFlowName = document.getElementById("flow-name");
  const elFlowEarlier = document.getElementById("flow-earlier");
  const elFlowExpr = document.getElementById("flow-expr");
  const elFlowTotal = document.getElementById("flow-total");
  const elFlowStatus = document.getElementById("flow-status");
  const elKeyEquals = document.getElementById("key-equals");

  // DOM refs — Modals & Toast
  const elReplaceModal = document.getElementById("replace-modal");
  const elReplaceBody = document.getElementById("replace-modal-body");
  const elBtnReplaceCancel = document.getElementById("btn-replace-cancel");
  const elBtnReplaceConfirm = document.getElementById("btn-replace-confirm");

  const elCountedModal = document.getElementById("counted-modal");
  const elCountedBody = document.getElementById("counted-modal-body");
  const elBtnCountedAdd = document.getElementById("btn-counted-add");
  const elBtnCountedReplace = document.getElementById("btn-counted-replace");
  const elBtnCountedCancel = document.getElementById("btn-counted-cancel");

  const elClipboardModal = document.getElementById("clipboard-modal");
  const elClipboardTitle = document.getElementById("clipboard-modal-title");
  const elClipboardBody = document.getElementById("clipboard-modal-body");
  const elClipboardError = document.getElementById("clipboard-error");
  const elClipboardTextarea = document.getElementById("clipboard-textarea");
  const elBtnClipboardCancel = document.getElementById("btn-clipboard-cancel");
  const elBtnClipboardRead = document.getElementById("btn-clipboard-read");
  const elBtnClipboardSelect = document.getElementById("btn-clipboard-select");
  const elBtnClipboardAction = document.getElementById("btn-clipboard-action");
  let clipboardMode = "paste"; // "paste" | "copy"
  let clipboardCopyPayload = null;

  const elToast = document.getElementById("toast");
  let toastStickyError = false;

  function clearStickyToast() {
    if (!toastStickyError) return;
    toastStickyError = false;
    clearTimeout(toastTimer);
    elToast.classList.remove("show");
  }

  function showToast(msg, opts) {
    const isSticky = !!(opts && opts.sticky);
    if (toastStickyError && !isSticky) return;
    toastStickyError = isSticky;
    elToast.textContent = msg;
    elToast.classList.add("show");
    clearTimeout(toastTimer);
    if (!isSticky) {
      toastTimer = setTimeout(() => elToast.classList.remove("show"), 2200);
    }
  }

  function formatDisplayDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return iso || "";
    const parts = iso.split("-").map(Number);
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    if (Number.isNaN(dt.getTime())) return iso;
    return dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }

  function fmtQty(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return "";
    const isInt = Math.abs(n - Math.round(n)) < 1e-9;
    return n.toLocaleString("en-IN", {
      minimumFractionDigits: isInt ? 0 : 2,
      maximumFractionDigits: 4
    });
  }

  function prettifyExpr(expr) {
    return String(expr || "")
      .replace(/\*/g, " × ")
      .replace(/\//g, " ÷ ")
      .replace(/\+/g, " + ")
      .replace(/-/g, " − ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function splitExprTopLevelPlus(expr) {
    const s = Calc.normalizeExprText(expr);
    if (!s) return [];
    const parts = [];
    let buf = "";
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === "(") {
        depth++;
        buf += ch;
      } else if (ch === ")") {
        if (depth > 0) depth--;
        buf += ch;
      } else if (ch === "+" && depth === 0) {
        const t = buf.trim();
        if (t) parts.push(t);
        buf = "";
      } else {
        buf += ch;
      }
    }
    const tail = buf.trim();
    if (tail) parts.push(tail);
    return parts;
  }

  // ---------- Theme ----------
  function applyTheme(theme) {
    const isDark = theme === "dark";
    if (isDark) {
      document.documentElement.dataset.theme = "dark";
    } else {
      delete document.documentElement.dataset.theme;
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = isDark ? "#1E1C19" : "#F4F0E8";
    try {
      localStorage.setItem(THEME_KEY, isDark ? "dark" : "light");
    } catch (_) {}
  }

  function toggleTheme() {
    const isDark = document.documentElement.dataset.theme === "dark";
    applyTheme(isDark ? "light" : "dark");
  }

  elBtnTheme.addEventListener("click", toggleTheme);
  if (elBtnHomeTheme) elBtnHomeTheme.addEventListener("click", toggleTheme);

  // ---------- Persistence (Two independent slots per shop: Closing Stock vs Quick Counter) ----------
  function saveSessionForKind(kind, sess, shopIdOpt) {
    if (!sess) return false;
    const sid = shopIdOpt || sess.shopId || activePhoneShopId || DEFAULT_FIRST_SHOP_ID;
    try {
      localStorage.setItem(storageKeyForKind(kind, sid), JSON.stringify(sess));
      clearStickyToast();
      return true;
    } catch (err) {
      showToast("Storage full — could not save to phone", { sticky: true });
      return false;
    }
  }

  function saveSession() {
    if (!session) return false;
    const k = session.kind === "quick-counter" ? "quick-counter" : activeSlotKind;
    return saveSessionForKind(k, session, session.shopId || activePhoneShopId);
  }

  function loadSessionForKind(kind, shopIdOpt) {
    const sid = shopIdOpt || activePhoneShopId || DEFAULT_FIRST_SHOP_ID;
    try {
      const raw = localStorage.getItem(storageKeyForKind(kind, sid));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items)) return null;
      if (!parsed.kind) parsed.kind = kind;
      if (!parsed.shopId) parsed.shopId = sid;
      if (!parsed.shopName) parsed.shopName = getShopName(parsed.shopId);
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function loadSession() {
    return loadSessionForKind("closing");
  }

  // ---------- Import Validation ----------
  function parseAndValidateImport(rawText) {
    const trimmed = String(rawText == null ? "" : rawText).trim();
    if (!trimmed) {
      return { ok: false, error: "No count data found (text is empty)." };
    }
    let data;
    try {
      data = JSON.parse(trimmed);
    } catch (_) {
      return { ok: false, error: "This text or file is not valid JSON (incomplete or wrong format)." };
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, error: "Invalid count file format." };
    }
    if (data.format && data.format !== "shop-ledger-count") {
      return { ok: false, error: "Not a Shop Ledger count file." };
    }
    if (Number(data.formatVersion) !== 1) {
      return { ok: false, error: "Unsupported count file version." };
    }
    if (!data.exportId || !data.businessDate || !Array.isArray(data.items)) {
      return { ok: false, error: "Count file is missing required fields (exportId, businessDate, or items)." };
    }

    const kind = data.kind === "quick-counter" ? "quick-counter" : "closing";
    const hideExpectedStock = kind === "quick-counter" || !!data.hideExpectedStock;
    const rawShopId = typeof data.shopId === "string" ? data.shopId.trim() : "";
    const rawShopName = typeof data.shopName === "string" ? data.shopName.trim() : "";
    let hasExplicitShop = false;
    let resolvedShopId = DEFAULT_FIRST_SHOP_ID;
    let resolvedShopName = getShopName(DEFAULT_FIRST_SHOP_ID);
    if (rawShopId) {
      hasExplicitShop = true;
      resolvedShopId = rawShopId;
      resolvedShopName = rawShopName || getShopName(rawShopId);
    } else if (rawShopName) {
      hasExplicitShop = true;
      const reg = loadShopRegistry();
      const matched = reg.shops.find((s) => s.name.toLowerCase() === rawShopName.toLowerCase());
      resolvedShopId = matched ? matched.id : DEFAULT_FIRST_SHOP_ID;
      resolvedShopName = matched ? matched.name : rawShopName;
    }

    const items = [];
    for (let i = 0; i < data.items.length; i++) {
      const it = data.items[i];
      if (!it || typeof it !== "object" || Array.isArray(it)) continue;
      if (!it.rowId && !it.itemId && !it.skuId && !String(it.name || "").trim()) continue;
      const baseEntries = Calc.normalizeEntries(Array.isArray(it.baseEntries) ? it.baseEntries : it.entries);
      const entries = Calc.normalizeEntries(Array.isArray(it.entries) ? it.entries : baseEntries);
      const avail = (!hideExpectedStock && it.availableStock !== null && it.availableStock !== undefined && Number.isFinite(Number(it.availableStock)))
        ? Number(it.availableStock)
        : null;
      const baseCount = (it.baseCount !== null && it.baseCount !== undefined && Number.isFinite(Number(it.baseCount)))
        ? Number(it.baseCount)
        : (baseEntries.length > 0 ? Calc.evaluateEntries(baseEntries).total : null);

      const mrp = (it.mrp !== null && it.mrp !== undefined && it.mrp !== "" && Number.isFinite(Number(it.mrp)) && Number(it.mrp) > 0)
        ? Number(it.mrp)
        : null;

      items.push({
        rowId: String(it.rowId || ""),
        itemId: String(it.itemId || ""),
        skuId: String(it.skuId || ""),
        serial: Number.isFinite(Number(it.serial)) ? Number(it.serial) : (i + 1),
        name: String(it.name || "").trim(),
        size: String(it.size || "").trim(),
        sizeMl: (it.sizeMl !== null && it.sizeMl !== undefined && Number.isFinite(Number(it.sizeMl))) ? Number(it.sizeMl) : null,
        mrp,
        availableStock: avail,
        baseCount,
        baseEntries,
        entries
      });
    }

    if (items.length === 0) {
      return { ok: false, error: "This count file has no items." };
    }

    items.sort((a, b) => a.serial - b.serial);

    return {
      ok: true,
      hasExplicitShop,
      session: {
        format: "shop-ledger-count",
        formatVersion: 1,
        kind,
        shopId: resolvedShopId,
        shopName: resolvedShopName,
        hasExplicitShop,
        hideExpectedStock,
        exportId: String(data.exportId),
        businessDate: String(data.businessDate),
        exportedAt: data.exportedAt || null,
        importedAt: new Date().toISOString(),
        hasUnexportedChanges: false,
        lastExportedAt: null,
        items
      }
    };
  }

  function countChangedItems(sess) {
    if (!sess || !Array.isArray(sess.items)) return 0;
    let changed = 0;
    for (const it of sess.items) {
      const a = Calc.normalizeEntries(it.baseEntries).join("+");
      const b = Calc.normalizeEntries(it.entries).join("+");
      if (a !== b) changed++;
    }
    return changed;
  }

  function commitImportedSession(nextSession) {
    const targetShopId = nextSession.shopId || activePhoneShopId || DEFAULT_FIRST_SHOP_ID;
    const targetShopName = nextSession.shopName || getShopName(targetShopId);
    ensurePhoneShop(targetShopId, targetShopName);
    if (activePhoneShopId !== targetShopId) {
      activePhoneShopId = targetShopId;
      const reg = loadShopRegistry();
      reg.activeShopId = targetShopId;
      saveShopRegistry(reg);
    }
    const nextKind = nextSession.kind === "quick-counter" ? "quick-counter" : "closing";
    activeSlotKind = nextKind;
    session = Object.assign({}, nextSession, {
      shopId: targetShopId,
      shopName: getShopName(targetShopId)
    });
    delete session.hasExplicitShop;
    screen = "count";
    mode = "list";
    activeFilter = "all";
    searchQuery = "";
    selectedRowId = null;
    savedScrollTop = 0;
    pendingScrollRestore = true;
    flowQueue = [];
    flowPos = 0;
    flowUndoStack = [];
    setListTopbarCollapsed(false);
    elSearchInput.value = "";
    elBtnSearchClear.classList.add("hidden");
    syncFilterPills();
    elHomeError.classList.add("hidden");
    saveSessionForKind(nextKind, session, targetShopId);
    saveNavState();
    render();
    const kindLbl = nextKind === "quick-counter" ? " (Cashier Check)" : "";
    showToast(`Loaded ${session.items.length} items${kindLbl} for ${session.shopName} (${formatDisplayDate(session.businessDate)})`);
  }

  function isSessionInProgress(sess) {
    if (!sess || !Array.isArray(sess.items) || sess.items.length === 0) return false;
    if (sess.hasUnexportedChanges) return true;
    if (!sess.lastExportedAt && sess.items.some((it) => Calc.evaluateEntries(it.entries).counted)) return true;
    return false;
  }

  function handleImportText(rawText, source) {
    const res = parseAndValidateImport(rawText);
    if (!res.ok) {
      if (screen === "home") {
        elHomeError.textContent = res.error;
        elHomeError.classList.remove("hidden");
      } else {
        showToast(res.error);
      }
      return { ok: false, error: res.error, source: source || "text" };
    }

    const incShopId = res.session.shopId || DEFAULT_FIRST_SHOP_ID;
    const incShopName = res.session.shopName || getShopName(incShopId);
    const currentShopId = (screen === "count" && session)
      ? (session.shopId || activePhoneShopId || DEFAULT_FIRST_SHOP_ID)
      : (activePhoneShopId || DEFAULT_FIRST_SHOP_ID);
    const currentShopName = (screen === "count" && session && session.shopName)
      ? session.shopName
      : getShopName(currentShopId);

    const failImportError = (msg) => {
      if (screen === "home") {
        elHomeError.textContent = msg;
        elHomeError.classList.remove("hidden");
      } else {
        showToast(msg);
      }
      return { ok: false, error: msg, source: source || "text" };
    };

    if (!res.hasExplicitShop) {
      if (currentShopId !== DEFAULT_FIRST_SHOP_ID) {
        return failImportError(
          `Blocked: old-format data has no shop ID and belongs only to ${getShopName(DEFAULT_FIRST_SHOP_ID)}. Switch shop to ${getShopName(DEFAULT_FIRST_SHOP_ID)} first.`
        );
      }
    } else if (incShopId !== currentShopId) {
      if (screen === "count" || shopExistsInRegistry(incShopId)) {
        return failImportError(
          `Wrong shop: this list is for "${incShopName}", but "${currentShopName}" is open. Switch to "${incShopName}" on Home first.`
        );
      }
    }

    const targetKind = res.session.kind === "quick-counter" ? "quick-counter" : "closing";
    const existingTarget = (session && activeSlotKind === targetKind && (session.shopId || activePhoneShopId) === incShopId)
      ? session
      : loadSessionForKind(targetKind, incShopId);
    const needsWarn = isSessionInProgress(existingTarget);
    if (needsWarn) {
      pendingImportSession = res.session;
      const countedCnt = existingTarget.items.filter((it) => Calc.evaluateEntries(it.entries).counted).length;
      const dateLabel = formatDisplayDate(existingTarget.businessDate);
      const slotLabel = targetKind === "quick-counter" ? "Cashier Cross-Check" : "Stock Counting";
      elReplaceBody.textContent = `${incShopName}: a ${slotLabel} count for ${dateLabel} (${countedCnt} of ${existingTarget.items.length} counted) is already in progress and not exported yet. Keep current counts or replace them?`;
      elReplaceModal.classList.remove("hidden");
      return { ok: true, needsConfirm: true, source: source || "text" };
    }
    commitImportedSession(res.session);
    return { ok: true, needsConfirm: false, source: source || "text" };
  }

  function handleImportFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      handleImportText(String(reader.result || ""), "file");
    };
    reader.onerror = () => {
      showToast("Could not read selected file.");
    };
    reader.readAsText(file);
  }

  function setClipboardError(msg) {
    if (!elClipboardError) return;
    if (!msg) {
      elClipboardError.textContent = "";
      elClipboardError.classList.add("hidden");
    } else {
      elClipboardError.textContent = msg;
      elClipboardError.classList.remove("hidden");
    }
  }

  function openClipboardModal(nextMode, opts) {
    const o = opts || {};
    clipboardMode = nextMode === "copy" ? "copy" : "paste";
    clipboardCopyPayload = o.payload || null;
    setClipboardError(o.error || "");
    if (clipboardMode === "copy") {
      elClipboardTitle.textContent = "Copy for Mac";
      elClipboardBody.textContent = o.body || "Clipboard access was blocked. Select all text below and copy it manually.";
      elClipboardTextarea.readOnly = true;
      elClipboardTextarea.value = String(o.text || "");
      elClipboardTextarea.placeholder = "";
      if (elBtnClipboardRead) elBtnClipboardRead.classList.add("hidden");
      elBtnClipboardSelect.classList.remove("hidden");
      elBtnClipboardAction.textContent = "Try copy again";
    } else {
      elClipboardTitle.textContent = "Paste from Mac";
      elClipboardBody.textContent = o.body || "Paste the text copied from your Mac below, then tap Import text.";
      elClipboardTextarea.readOnly = false;
      elClipboardTextarea.value = String(o.text || "");
      elClipboardTextarea.placeholder = "Paste text from Mac here…";
      if (elBtnClipboardRead) {
        const hasClipApi = !!(navigator.clipboard && typeof navigator.clipboard.readText === "function");
        elBtnClipboardRead.classList.toggle("hidden", !hasClipApi);
      }
      elBtnClipboardSelect.classList.add("hidden");
      elBtnClipboardAction.textContent = "Import text";
    }
    elClipboardModal.classList.remove("hidden");
    requestAnimationFrame(() => {
      try { elClipboardTextarea.focus({ preventScroll: true }); } catch (_) { elClipboardTextarea.focus(); }
      if (clipboardMode === "copy") elClipboardTextarea.select();
    });
  }

  function closeClipboardModal() {
    elClipboardModal.classList.add("hidden");
    clipboardCopyPayload = null;
    setClipboardError("");
  }

  async function pasteFromMac() {
    openClipboardModal("paste");
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === "function" && navigator.permissions && typeof navigator.permissions.query === "function") {
        const perm = await navigator.permissions.query({ name: "clipboard-read" });
        if (perm && perm.state === "granted") {
          const clipText = await navigator.clipboard.readText();
          if (elClipboardTextarea && !elClipboardTextarea.value.trim() && String(clipText || "").trim()) {
            elClipboardTextarea.value = String(clipText);
          }
        }
      }
    } catch (_) {}
    return { ok: true, method: "manual" };
  }

  function markSessionExported(payload) {
    if (!session || !payload) return;
    session.hasUnexportedChanges = false;
    session.lastExportedAt = payload.phoneExportedAt;
    saveSession();
    render();
  }

  async function copyForMac() {
    const payload = buildExportPayload();
    if (!payload) return { ok: false, method: "none" };
    const jsonStr = JSON.stringify(payload, null, 2);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(jsonStr);
        markSessionExported(payload);
        showToast(`Copied ${payload.items.length} items for Mac`);
        return { ok: true, method: "clipboard", payload, text: jsonStr };
      }
    } catch (_) {}
    openClipboardModal("copy", { text: jsonStr, payload });
    return { ok: false, method: "manual", payload, text: jsonStr };
  }

  function triggerFilePicker() {
    elFileInput.value = "";
    elFileInput.click();
  }

  elBtnImport.addEventListener("click", triggerFilePicker);
  elBtnHomeImport.addEventListener("click", triggerFilePicker);
  elBtnHomePaste.addEventListener("click", () => { pasteFromMac(); });
  elBtnListHome.addEventListener("click", () => { goHome(); });
  elBtnHomeResume.addEventListener("click", () => { resumeCounting("closing"); });
  if (elBtnHomeQcResume) elBtnHomeQcResume.addEventListener("click", () => { resumeCounting("quick-counter"); });
  elBtnPasteMac.addEventListener("click", () => { pasteFromMac(); });
  elBtnCopyMac.addEventListener("click", () => { copyForMac(); });
  if (elBtnClipboardRead) {
    elBtnClipboardRead.addEventListener("click", async () => {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
          const clipText = await navigator.clipboard.readText();
          if (!String(clipText || "").trim()) {
            setClipboardError("Clipboard is empty — paste manually into the box above.");
            return;
          }
          elClipboardTextarea.value = String(clipText);
          setClipboardError("");
          return;
        }
      } catch (_) {}
      setClipboardError("Browser blocked automatic clipboard read — paste directly into the box below.");
    });
  }
  elFileInput.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) handleImportFile(file);
  });

  elBtnClipboardCancel.addEventListener("click", closeClipboardModal);
  elClipboardTextarea.addEventListener("input", () => setClipboardError(""));
  elBtnClipboardSelect.addEventListener("click", () => {
    elClipboardTextarea.focus();
    elClipboardTextarea.select();
  });
  elBtnClipboardAction.addEventListener("click", async () => {
    if (clipboardMode === "copy") {
      let copied = false;
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(elClipboardTextarea.value);
          copied = true;
        }
      } catch (_) {}
      if (!copied) {
        elClipboardTextarea.focus();
        elClipboardTextarea.select();
        try { copied = !!(document.execCommand && document.execCommand("copy")); } catch (_) { copied = false; }
      }
      if (copied) {
        const p = clipboardCopyPayload;
        closeClipboardModal();
        if (p) markSessionExported(p);
        showToast(p ? `Copied ${p.items.length} items for Mac` : "Copied for Mac");
      } else {
        elClipboardTextarea.focus();
        elClipboardTextarea.select();
        setClipboardError("Still blocked — select all and copy the text manually.");
      }
      return;
    }
    const res = handleImportText(elClipboardTextarea.value, "manual-paste");
    if (res.ok) {
      closeClipboardModal();
    } else {
      setClipboardError(res.error || "Invalid or incomplete text.");
    }
  });

  elBtnReplaceCancel.addEventListener("click", () => {
    pendingImportSession = null;
    elReplaceModal.classList.add("hidden");
  });

  elBtnReplaceConfirm.addEventListener("click", () => {
    const next = pendingImportSession;
    pendingImportSession = null;
    elReplaceModal.classList.add("hidden");
    if (next) commitImportedSession(next);
  });

  // ---------- Navigation State & Home ----------
  function syncFilterPills() {
    document.querySelectorAll(".filter-pill").forEach((b) => {
      const active = b.dataset.filter === activeFilter;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    });
  }

  function getGreetingTitle() {
    const h = new Date().getHours();
    if (h < 12) return "Good morning";
    if (h < 17) return "Good afternoon";
    return "Good evening";
  }

  function captureCurrentScrollTop() {
    const listScrollEl = document.getElementById("item-list-scroll");
    if (listScrollEl && screen === "count" && mode === "list" && !elListView.classList.contains("hidden")) {
      savedScrollTop = listScrollEl.scrollTop;
    }
  }

  function saveNavState() {
    const k = session && session.kind === "quick-counter" ? "quick-counter" : activeSlotKind;
    const sid = (session && session.shopId) || activePhoneShopId || DEFAULT_FIRST_SHOP_ID;
    const key = navKeyForKind(k, sid);
    if (!session) {
      try { localStorage.removeItem(key); } catch (_) {}
      return;
    }
    captureCurrentScrollTop();
    const payload = {
      shopId: sid,
      exportId: session.exportId || "",
      businessDate: session.businessDate || "",
      mode: mode === "flow" ? "flow" : "list",
      activeFilter,
      searchQuery,
      selectedRowId,
      listScrollTop: savedScrollTop,
      flowQueue: Array.isArray(flowQueue) ? flowQueue.slice() : [],
      flowPos
    };
    try {
      localStorage.setItem(key, JSON.stringify(payload));
    } catch (_) {}
  }

  function readNavObjForKind(kind, sess) {
    if (!sess) return null;
    const sid = sess.shopId || activePhoneShopId || DEFAULT_FIRST_SHOP_ID;
    try {
      const raw = localStorage.getItem(navKeyForKind(kind, sid));
      if (!raw) return null;
      const nav = JSON.parse(raw);
      if (!nav || typeof nav !== "object") return null;
      if (nav.exportId !== (sess.exportId || "") || nav.businessDate !== (sess.businessDate || "")) {
        return null;
      }
      return nav;
    } catch (_) {
      return null;
    }
  }

  function loadNavState(kindOpt) {
    const kind = kindOpt || (session && session.kind === "quick-counter" ? "quick-counter" : activeSlotKind);
    mode = "list";
    activeFilter = "all";
    searchQuery = "";
    selectedRowId = null;
    savedScrollTop = 0;
    flowQueue = [];
    flowPos = 0;
    elSearchInput.value = "";
    elBtnSearchClear.classList.add("hidden");
    const nav = readNavObjForKind(kind, session);
    if (!nav) {
      syncFilterPills();
      return;
    }
    if (nav.activeFilter === "all" || nav.activeFilter === "uncounted" || nav.activeFilter === "counted") {
      activeFilter = nav.activeFilter;
    }
    searchQuery = typeof nav.searchQuery === "string" ? nav.searchQuery : "";
    elSearchInput.value = searchQuery;
    elBtnSearchClear.classList.toggle("hidden", !searchQuery);
    selectedRowId = typeof nav.selectedRowId === "string" ? nav.selectedRowId : null;
    savedScrollTop = typeof nav.listScrollTop === "number" && Number.isFinite(nav.listScrollTop) && nav.listScrollTop >= 0
      ? nav.listScrollTop
      : 0;

    if (nav.mode === "flow" && Array.isArray(nav.flowQueue) && nav.flowQueue.length > 0 && session) {
      const maxIdx = session.items.length;
      const cleanQueue = nav.flowQueue.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < maxIdx);
      if (cleanQueue.length > 0) {
        mode = "flow";
        flowQueue = cleanQueue;
        flowPos = Number.isInteger(nav.flowPos) ? Math.max(0, Math.min(nav.flowPos, cleanQueue.length - 1)) : 0;
      }
    }
    syncFilterPills();
  }

  function setListTopbarCollapsed(collapsed) {
    const next = Boolean(collapsed);
    if (listTopbarCollapsed === next) return;
    listTopbarCollapsed = next;
    topbarCollapseLockUntil = performance.now() + 260;
    if (elListTopbar) {
      elListTopbar.classList.toggle("is-collapsed", next);
    }
  }

  function updateListTopbarCollapseFromScroll() {
    if (!elListTopbar || !elItemListScroll || screen !== "count" || mode !== "list") {
      if (elListView) elListView.classList.remove("is-scrolled");
      setListTopbarCollapsed(false);
      return;
    }
    const st = elItemListScroll.scrollTop;
    if (elListView) elListView.classList.toggle("is-scrolled", st > 4);
    if (st <= 2) {
      topbarCollapseLockUntil = 0;
      setListTopbarCollapsed(false);
      return;
    }
    const now = performance.now();
    if (now < topbarCollapseLockUntil) return;
    const maxScroll = elItemListScroll.scrollHeight - elItemListScroll.clientHeight;
    if (!listTopbarCollapsed) {
      if (st >= 64 && maxScroll >= 140) {
        setListTopbarCollapsed(true);
      }
    } else if (st <= 14) {
      setListTopbarCollapsed(false);
    }
  }

  function switchPhoneShop(nextShopId) {
    const reg = loadShopRegistry();
    const target = reg.shops.find((s) => s.id === nextShopId);
    if (!target) return false;
    if (screen === "count" && session) {
      captureCurrentScrollTop();
      saveNavState();
    }
    activePhoneShopId = target.id;
    reg.activeShopId = target.id;
    saveShopRegistry(reg);
    pendingImportSession = null;
    session = loadSessionForKind("closing", activePhoneShopId) || loadSessionForKind("quick-counter", activePhoneShopId);
    activeSlotKind = (session && session.kind === "quick-counter") ? "quick-counter" : "closing";
    flowUndoStack = [];
    loadNavState(activeSlotKind);
    screen = "home";
    setListTopbarCollapsed(false);
    elHomeError.classList.add("hidden");
    render();
    return true;
  }

  function goHome() {
    captureCurrentScrollTop();
    saveNavState();
    screen = "home";
    setListTopbarCollapsed(false);
    elHomeError.classList.add("hidden");
    render();
  }

  function resumeCounting(kindOpt) {
    const targetKind = kindOpt || activeSlotKind || "closing";
    if (!session || activeSlotKind !== targetKind || (session.shopId || DEFAULT_FIRST_SHOP_ID) !== activePhoneShopId) {
      const loaded = loadSessionForKind(targetKind, activePhoneShopId);
      if (!loaded || !Array.isArray(loaded.items) || loaded.items.length === 0) return;
      activeSlotKind = targetKind;
      session = loaded;
      flowUndoStack = [];
      loadNavState(targetKind);
    }
    if (!session || !Array.isArray(session.items) || session.items.length === 0) return;
    screen = "count";
    setListTopbarCollapsed(false);
    pendingScrollRestore = true;
    elHomeError.classList.add("hidden");
    render();
    saveNavState();
  }

  function populateResumeCard(kind, cardEl, dateEl, statsEl, unsavedEl, fillEl, posEl) {
    if (!cardEl) return false;
    const sess = (session && activeSlotKind === kind && (session.shopId || DEFAULT_FIRST_SHOP_ID) === activePhoneShopId)
      ? session
      : loadSessionForKind(kind, activePhoneShopId);
    const hasSess = Boolean(sess && Array.isArray(sess.items) && sess.items.length > 0);
    cardEl.classList.toggle("hidden", !hasSess);
    if (!hasSess) return false;

    const total = sess.items.length;
    let counted = 0;
    for (let i = 0; i < total; i++) {
      if (Calc.evaluateEntries(sess.items[i].entries).counted) counted += 1;
    }
    const pct = total > 0 ? Math.round((counted / total) * 100) : 0;
    dateEl.textContent = formatDisplayDate(sess.businessDate);
    statsEl.textContent = `${counted} of ${total} counted`;
    unsavedEl.classList.toggle("hidden", !sess.hasUnexportedChanges);
    fillEl.style.width = `${pct}%`;

    const nav = (session && activeSlotKind === kind)
      ? { mode, flowQueue, flowPos, activeFilter, searchQuery, selectedRowId, listScrollTop: savedScrollTop }
      : readNavObjForKind(kind, sess);

    if (nav && nav.mode === "flow" && Array.isArray(nav.flowQueue) && nav.flowQueue.length > 0) {
      const fp = Number.isInteger(nav.flowPos) ? nav.flowPos : 0;
      const idx = nav.flowQueue[Math.max(0, Math.min(fp, nav.flowQueue.length - 1))];
      const curItem = sess.items[idx];
      if (curItem) {
        posEl.textContent = `Flow mode · #${curItem.serial} ${curItem.name} (${fp + 1} of ${nav.flowQueue.length})`;
        return true;
      }
    }

    const posBits = [];
    const af = nav ? nav.activeFilter : "all";
    if (af === "uncounted") posBits.push("Filter: Not counted");
    else if (af === "counted") posBits.push("Filter: Counted");
    else posBits.push("All items");
    if (nav && nav.searchQuery) posBits.push(`Search: "${nav.searchQuery}"`);
    if (nav && nav.selectedRowId) {
      const sel = sess.items.find((it) => it.rowId === nav.selectedRowId);
      if (sel) posBits.push(`#${sel.serial} ${sel.name}`);
    } else if (nav && Number(nav.listScrollTop) > 20) {
      posBits.push("Saved list position");
    }
    posEl.textContent = posBits.join(" · ");
    return true;
  }

  function renderHomeShopBar() {
    const reg = loadShopRegistry();
    const cur = reg.shops.find((s) => s.id === activePhoneShopId) || reg.shops[0];
    if (cur) activePhoneShopId = cur.id;
    const hasMultiple = reg.shops.length > 1;
    if (elHomeShopName) {
      elHomeShopName.textContent = cur ? cur.name : DEFAULT_FIRST_SHOP_NAME;
      elHomeShopName.classList.toggle("hidden", hasMultiple);
    }
    if (elHomeShopSelect) {
      if (hasMultiple) {
        elHomeShopSelect.innerHTML = "";
        for (const shop of reg.shops) {
          const opt = document.createElement("option");
          opt.value = shop.id;
          opt.textContent = shop.name;
          elHomeShopSelect.appendChild(opt);
        }
        elHomeShopSelect.value = activePhoneShopId;
        elHomeShopSelect.classList.remove("hidden");
      } else {
        elHomeShopSelect.classList.add("hidden");
      }
    }
  }

  if (elHomeShopSelect) {
    elHomeShopSelect.addEventListener("change", () => {
      switchPhoneShop(elHomeShopSelect.value);
    });
  }

  function renderHome() {
    elHomeGreetingTitle.textContent = getGreetingTitle();
    renderHomeShopBar();
    const hasClosing = populateResumeCard("closing", elHomeResumeCard, elHomeResumeDate, elHomeResumeStats, elHomeResumeUnsaved, elHomeResumeFill, elHomeResumePos);
    const hasQc = populateResumeCard("quick-counter", elHomeQcResumeCard, elHomeQcResumeDate, elHomeQcResumeStats, elHomeQcResumeUnsaved, elHomeQcResumeFill, elHomeQcResumePos);
    elHomeImportTitle.textContent = (hasClosing || hasQc) ? "Load a different file" : "Start stock count";
  }

  const elScrollPersistTarget = document.getElementById("item-list-scroll");
  if (elScrollPersistTarget) {
    elScrollPersistTarget.addEventListener("scroll", () => {
      if (screen !== "count" || mode !== "list") return;
      savedScrollTop = elScrollPersistTarget.scrollTop;
      updateListTopbarCollapseFromScroll();
      clearTimeout(scrollSaveTimer);
      scrollSaveTimer = setTimeout(saveNavState, 100);
    }, { passive: true });
  }

  window.addEventListener("pagehide", saveNavState);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveNavState();
  });

  // ---------- Search & Filters ----------
  elSearchInput.addEventListener("input", () => {
    searchQuery = elSearchInput.value.trim().toLowerCase();
    elBtnSearchClear.classList.toggle("hidden", !searchQuery);
    savedScrollTop = 0;
    setListTopbarCollapsed(false);
    renderList();
    saveNavState();
  });

  elBtnSearchClear.addEventListener("click", () => {
    elSearchInput.value = "";
    searchQuery = "";
    savedScrollTop = 0;
    setListTopbarCollapsed(false);
    elBtnSearchClear.classList.add("hidden");
    renderList();
    saveNavState();
    elSearchInput.focus();
  });

  document.querySelectorAll(".filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.dataset.filter;
      if (!f || f === activeFilter) return;
      activeFilter = f;
      savedScrollTop = 0;
      setListTopbarCollapsed(false);
      syncFilterPills();
      renderList();
      saveNavState();
    });
  });

  // ==================== FLOW MODE LOGIC ====================
  function getCurrentFlowItemIndex() {
    if (!session || flowQueue.length === 0) return -1;
    const clamped = Math.max(0, Math.min(flowPos, flowQueue.length - 1));
    return flowQueue[clamped];
  }

  function getCurrentFlowItem() {
    const idx = getCurrentFlowItemIndex();
    return idx >= 0 && session ? session.items[idx] : null;
  }

  function resetFlowDraft() {
    flowEditMode = "idle";
    flowDraft = "";
    flowOverStockArmed = false;
    flowPendingKey = null;
  }

  function openFlowForItemIndex(targetItemIndex, visibleItemIndices) {
    if (!session || !session.items.length) return;
    flowQueue = Array.isArray(visibleItemIndices) && visibleItemIndices.length > 0
      ? visibleItemIndices.slice()
      : session.items.map((_, i) => i);
    const pos = flowQueue.indexOf(targetItemIndex);
    flowPos = pos >= 0 ? pos : 0;
    selectedRowId = session.items[flowQueue[flowPos]].rowId;
    resetFlowDraft();
    mode = "flow";
    render();
  }

  function exitFlowToList() {
    const item = getCurrentFlowItem();
    if (item) selectedRowId = item.rowId;
    resetFlowDraft();
    mode = "list";
    render();
    if (selectedRowId) {
      const targetRow = elItemList.querySelector(`[data-row-id="${CSS.escape(selectedRowId)}"]`);
      if (targetRow && typeof targetRow.scrollIntoView === "function") {
        targetRow.scrollIntoView({ block: "center" });
      }
    }
  }

  function computeFlowPreview(item) {
    const existing = Calc.normalizeEntries(item.entries);
    const existingEval = Calc.evaluateEntries(existing);

    if (flowEditMode === "idle") {
      if (!existingEval.counted) {
        return {
          kind: "blank",
          exprDisplay: "",
          total: null,
          entries: [],
          valid: true,
          overStock: false,
          error: ""
        };
      }
      const over = !(session && (session.hideExpectedStock || session.kind === "quick-counter")) && item.availableStock !== null && existingEval.ok && existingEval.total > item.availableStock + 1e-9;
      return {
        kind: "existing",
        exprDisplay: existingEval.expr ? prettifyExpr(existingEval.expr) : "",
        total: existingEval.ok ? existingEval.total : null,
        entries: existing,
        valid: existingEval.ok && Calc.isWholeNonNegative(existingEval.total),
        overStock: over,
        error: existingEval.ok ? "" : (existingEval.error || "Invalid")
      };
    }

    if (flowEditMode === "clear") {
      return {
        kind: "blank",
        exprDisplay: "",
        total: null,
        entries: [],
        valid: true,
        overStock: false,
        error: ""
      };
    }

    const draftTrim = flowDraft.trim();

    if (flowEditMode === "append") {
      const baseExpr = existing.join("+");
      if (!draftTrim) {
        const over = !(session && (session.hideExpectedStock || session.kind === "quick-counter")) && item.availableStock !== null && existingEval.ok && existingEval.total > item.availableStock + 1e-9;
        return {
          kind: "append-waiting",
          exprDisplay: `${prettifyExpr(baseExpr)} +`,
          total: existingEval.ok ? existingEval.total : null,
          entries: existing,
          valid: false,
          overStock: over,
          error: "Enter a number to add"
        };
      }
      const addedParts = splitExprTopLevelPlus(draftTrim);
      const combinedEntries = existing.concat(addedParts);
      const ev = Calc.evaluateEntries(combinedEntries);
      if (!ev.ok) {
        return {
          kind: "error",
          exprDisplay: `${prettifyExpr(baseExpr)} + ${prettifyExpr(draftTrim)}`,
          total: null,
          entries: combinedEntries,
          valid: false,
          overStock: false,
          error: ev.error || "Invalid expression"
        };
      }
      if (!Calc.isWholeNonNegative(ev.total)) {
        return {
          kind: "invalid-num",
          exprDisplay: `${prettifyExpr(baseExpr)} + ${prettifyExpr(draftTrim)}`,
          total: ev.total,
          entries: combinedEntries,
          valid: false,
          overStock: false,
          error: "Whole numbers ≥ 0 only"
        };
      }
      const over = !(session && (session.hideExpectedStock || session.kind === "quick-counter")) && item.availableStock !== null && ev.total > item.availableStock + 1e-9;
      return {
        kind: "valid",
        exprDisplay: `${prettifyExpr(baseExpr)} + ${prettifyExpr(draftTrim)}`,
        total: ev.total,
        entries: combinedEntries,
        valid: true,
        overStock: over,
        error: ""
      };
    }

    // replace mode
    if (!draftTrim) {
      return {
        kind: "blank",
        exprDisplay: "",
        total: null,
        entries: [],
        valid: true,
        overStock: false,
        error: ""
      };
    }
    const entries = splitExprTopLevelPlus(draftTrim);
    const ev = Calc.evaluateEntries(entries);
    if (!ev.ok) {
      return {
        kind: "error",
        exprDisplay: prettifyExpr(draftTrim),
        total: null,
        entries,
        valid: false,
        overStock: false,
        error: ev.error || "Invalid expression"
      };
    }
    if (!Calc.isWholeNonNegative(ev.total)) {
      return {
        kind: "invalid-num",
        exprDisplay: prettifyExpr(draftTrim),
        total: ev.total,
        entries,
        valid: false,
        overStock: false,
        error: "Whole numbers ≥ 0 only"
      };
    }
    const over = !(session && (session.hideExpectedStock || session.kind === "quick-counter")) && item.availableStock !== null && ev.total > item.availableStock + 1e-9;
    return {
      kind: "valid",
      exprDisplay: prettifyExpr(draftTrim),
      total: ev.total,
      entries,
      valid: true,
      overStock: over,
      error: ""
    };
  }

  function advanceFlow(delta) {
    const nextPos = flowPos + delta;
    if (nextPos < 0) return false;
    if (nextPos >= flowQueue.length) {
      resetFlowDraft();
      renderFlow();
      saveNavState();
      const totalCounted = session.items.filter(it => Calc.evaluateEntries(it.entries).counted).length;
      showToast(`Reached end of list (${totalCounted} of ${session.items.length} counted)`);
      return false;
    }
    flowPos = nextPos;
    const item = getCurrentFlowItem();
    if (item) selectedRowId = item.rowId;
    resetFlowDraft();
    renderFlow();
    saveNavState();
    return true;
  }

  function commitFlowSaveAndNext() {
    const itemIdx = getCurrentFlowItemIndex();
    const item = getCurrentFlowItem();
    if (!item) return;

    // Idle with no changes -> just advance without mutating
    if (flowEditMode === "idle") {
      advanceFlow(1);
      return;
    }

    const preview = computeFlowPreview(item);

    // Reject invalid / negative / non-whole expressions
    if (!preview.valid) {
      flowOverStockArmed = false;
      renderFlow(preview.error || "Invalid expression");
      return;
    }

    // Over-stock requires a second "="
    if (preview.overStock && !flowOverStockArmed) {
      flowOverStockArmed = true;
      renderFlow(`Total ${fmtQty(preview.total)} exceeds available (${fmtQty(item.availableStock)}) — press = again to save`);
      return;
    }

    const prevEntries = Calc.normalizeEntries(item.entries);
    const nextEntries = Calc.normalizeEntries(preview.entries);
    const changed = prevEntries.join("+") !== nextEntries.join("+");

    if (changed) {
      const prevUnexported = session.hasUnexportedChanges;
      flowUndoStack.push({
        itemIndex: itemIdx,
        prevEntries,
        flowPos
      });
      if (flowUndoStack.length > 50) flowUndoStack.shift();

      item.entries = nextEntries;
      session.hasUnexportedChanges = true;
      if (!saveSession()) {
        item.entries = prevEntries;
        session.hasUnexportedChanges = prevUnexported;
        flowUndoStack.pop();
        renderFlow("Not saved — storage is full");
        return;
      }
    }

    advanceFlow(1);
  }

  function performFlowUndo() {
    if (!session || flowUndoStack.length === 0) return;
    const snap = flowUndoStack.pop();
    const item = session.items[snap.itemIndex];
    if (!item) return;
    item.entries = snap.prevEntries.slice();
    session.hasUnexportedChanges = countChangedItems(session) > 0;
    saveSession();

    const qIdx = flowQueue.indexOf(snap.itemIndex);
    if (qIdx >= 0) {
      flowPos = qIdx;
    }
    selectedRowId = item.rowId;
    resetFlowDraft();
    renderFlow();
    saveNavState();
    showToast(`Undid #${item.serial} ${item.name}`);
  }

  function promptAddOrReplace(item, keyChar) {
    flowPendingKey = keyChar;
    const ev = Calc.evaluateEntries(item.entries);
    const curLabel = ev.ok ? fmtQty(ev.total) : item.entries.join("+");
    elCountedBody.textContent = `#${item.serial} ${item.name} is already counted as ${curLabel}. Add to it or replace it?`;
    elBtnCountedAdd.textContent = `Add (+${keyChar === "(" ? "(" : keyChar})`;
    elBtnCountedReplace.textContent = `Replace (${keyChar})`;
    elCountedModal.classList.remove("hidden");
  }

  elBtnCountedAdd.addEventListener("click", () => {
    const k = flowPendingKey;
    flowPendingKey = null;
    elCountedModal.classList.add("hidden");
    if (!k) return;
    flowEditMode = "append";
    flowDraft = k;
    flowOverStockArmed = false;
    renderFlow();
  });

  elBtnCountedReplace.addEventListener("click", () => {
    const k = flowPendingKey;
    flowPendingKey = null;
    elCountedModal.classList.add("hidden");
    if (!k) return;
    flowEditMode = "replace";
    flowDraft = k;
    flowOverStockArmed = false;
    renderFlow();
  });

  elBtnCountedCancel.addEventListener("click", () => {
    flowPendingKey = null;
    elCountedModal.classList.add("hidden");
  });

  function handleKeypadInput(key) {
    const item = getCurrentFlowItem();
    if (!item) return;

    if (key === "skip") {
      advanceFlow(1);
      return;
    }

    if (key === "=") {
      commitFlowSaveAndNext();
      return;
    }

    // Any key other than "=" disarms over-stock confirmation
    flowOverStockArmed = false;

    const existing = Calc.normalizeEntries(item.entries);
    const isCounted = existing.length > 0;

    if (key === "clear") {
      if (flowEditMode === "append" && flowDraft.length > 0) {
        flowDraft = "";
        flowEditMode = "idle";
      } else {
        flowEditMode = "clear";
        flowDraft = "";
      }
      renderFlow();
      return;
    }

    if (key === "backspace") {
      if (flowEditMode === "idle") {
        if (isCounted) {
          // Load existing expression into replace mode and remove last character
          const joined = existing.join("+");
          flowEditMode = "replace";
          flowDraft = joined.slice(0, -1);
          if (!flowDraft) flowEditMode = "clear";
        }
      } else if (flowEditMode === "clear") {
        flowEditMode = "idle";
        flowDraft = "";
      } else {
        flowDraft = flowDraft.slice(0, -1);
        if (!flowDraft) {
          flowEditMode = flowEditMode === "append" ? "idle" : "clear";
        }
      }
      renderFlow();
      return;
    }

    const isDigitOrOpen = (key >= "0" && key <= "9") || key === "(";
    const isOp = key === "+" || key === "-" || key === "*" || key === "/";

    // Typing a digit or "(" on an already-counted item without "+" first -> Ask Add / Replace / Cancel
    if (flowEditMode === "idle" && isCounted) {
      if (key === "+") {
        flowEditMode = "append";
        flowDraft = "";
        renderFlow();
        return;
      }
      if (isDigitOrOpen) {
        promptAddOrReplace(item, key);
        return;
      }
      if (isOp) {
        // -, *, / on an existing count edits the full expression
        flowEditMode = "replace";
        flowDraft = existing.join("+") + key;
        renderFlow();
        return;
      }
      return;
    }

    // Starting fresh on an uncounted or cleared item
    if (flowEditMode === "idle" || flowEditMode === "clear") {
      if (isOp && key !== "-") return; // ignore leading +, *, /
      if (key === ")") return;
      flowEditMode = "replace";
      flowDraft = key;
      renderFlow();
      return;
    }

    // In active append or replace mode
    if (isOp) {
      if (!flowDraft) {
        if (key === "-") flowDraft = "-";
        renderFlow();
        return;
      }
      const last = flowDraft[flowDraft.length - 1];
      if ("+-*/".includes(last)) {
        // Replace trailing operator cleanly
        flowDraft = flowDraft.slice(0, -1) + key;
      } else if (last === "(" && key !== "-") {
        return;
      } else {
        flowDraft += key;
      }
      renderFlow();
      return;
    }

    if (key === ")") {
      const opens = (flowDraft.match(/\(/g) || []).length;
      const closes = (flowDraft.match(/\)/g) || []).length;
      if (opens <= closes) return;
      const last = flowDraft[flowDraft.length - 1];
      if (!last || "+-*/(".includes(last)) return;
      flowDraft += ")";
      renderFlow();
      return;
    }

    flowDraft += key;
    renderFlow();
  }

  // Keypad press feedback + click handling
  document.querySelectorAll(".keypad .key").forEach((btn) => {
    btn.addEventListener("pointerdown", () => {
      btn.classList.add("is-pressed");
    });
    const clearPress = () => btn.classList.remove("is-pressed");
    btn.addEventListener("pointerup", clearPress);
    btn.addEventListener("pointercancel", clearPress);
    btn.addEventListener("pointerleave", clearPress);
    btn.addEventListener("click", () => {
      const k = btn.dataset.key;
      if (k) handleKeypadInput(k);
    });
  });

  elBtnFlowBack.addEventListener("click", exitFlowToList);
  elBtnFlowPrev.addEventListener("click", () => advanceFlow(-1));
  elBtnFlowUndo.addEventListener("click", performFlowUndo);

  // ---------- Rendering ----------
  function render() {
    const azBubble = document.getElementById("az-bubble");
    if (!session || screen === "home") {
      if (azBubble) azBubble.classList.add("hidden");
      elHomeTopbar.classList.remove("hidden");
      elHomeView.classList.remove("hidden");
      elListTopbar.classList.add("hidden");
      elListView.classList.add("hidden");
      elFlowView.classList.add("hidden");
      renderHome();
      return;
    }

    elHomeTopbar.classList.add("hidden");
    elHomeView.classList.add("hidden");

    if (mode === "flow") {
      if (azBubble) azBubble.classList.add("hidden");
      elListTopbar.classList.add("hidden");
      elListView.classList.add("hidden");
      elFlowView.classList.remove("hidden");
      renderFlow();
      return;
    }

    const shopLabel = (session && session.shopName) || getShopName((session && session.shopId) || activePhoneShopId);
    if (elListShopName) elListShopName.textContent = shopLabel;
    if (elListShopBadge) elListShopBadge.removeAttribute("title");

    elListTopbar.classList.remove("hidden");
    elBtnExport.classList.remove("hidden");
    const dateTxt = formatDisplayDate(session.businessDate);
    elHeaderDate.textContent = session.kind === "quick-counter" ? `${dateTxt} · Check` : dateTxt;
    elFlowView.classList.add("hidden");
    elListView.classList.remove("hidden");
    renderList();

    if (pendingScrollRestore) {
      pendingScrollRestore = false;
      const targetScroll = savedScrollTop;
      const listScrollEl = document.getElementById("item-list-scroll");
      if (listScrollEl && targetScroll > 0) {
        listScrollEl.scrollTop = targetScroll;
        requestAnimationFrame(() => {
          if (screen === "count" && mode === "list") {
            listScrollEl.scrollTop = targetScroll;
            updateListTopbarCollapseFromScroll();
          }
        });
      } else {
        setListTopbarCollapsed(false);
      }
    }
  }

  function renderFlow(statusOverride) {
    const item = getCurrentFlowItem();
    if (!item || !session) return;

    if (elFlowShopLabel) {
      elFlowShopLabel.textContent = session.shopName || getShopName(session.shopId || activePhoneShopId);
    }

    const totalItems = session.items.length;
    const countedItems = session.items.filter(it => Calc.evaluateEntries(it.entries).counted).length;
    const pct = totalItems > 0 ? Math.round((countedItems / totalItems) * 100) : 0;

    elFlowProgressLine.textContent = `${flowPos + 1}/${flowQueue.length} · ${countedItems}/${totalItems} counted`;
    elFlowProgressFill.style.width = `${pct}%`;

    elBtnFlowPrev.disabled = flowPos <= 0;
    elBtnFlowUndo.disabled = flowUndoStack.length === 0;

    elFlowSerial.textContent = `#${item.serial}`;
    if (item.size) {
      elFlowSize.textContent = item.size;
      elFlowSize.classList.remove("hidden");
    } else {
      elFlowSize.classList.add("hidden");
    }

    const flowMrpVal = (item.mrp !== null && item.mrp !== undefined && Number.isFinite(Number(item.mrp)) && Number(item.mrp) > 0) ? Number(item.mrp) : null;
    if (elFlowMrp) {
      if (flowMrpVal !== null) {
        elFlowMrp.textContent = `₹${fmtQty(flowMrpVal)}`;
        elFlowMrp.classList.remove("hidden");
      } else {
        elFlowMrp.textContent = "";
        elFlowMrp.classList.add("hidden");
      }
    }

    const showAvail = !(session.hideExpectedStock || session.kind === "quick-counter") && item.availableStock !== null;
    if (showAvail) {
      elFlowAvail.textContent = `Avail ${fmtQty(item.availableStock)}`;
      elFlowAvail.classList.remove("hidden");
    } else {
      elFlowAvail.classList.add("hidden");
    }

    elFlowName.textContent = item.name || "(Unnamed item)";

    const existing = Calc.normalizeEntries(item.entries);
    const existingEval = Calc.evaluateEntries(existing);
    if (!existingEval.counted) {
      elFlowEarlier.textContent = "Earlier: Not counted";
    } else {
      const exprTxt = existing.length > 1 || (existingEval.ok && existing[0] !== String(existingEval.total))
        ? `${prettifyExpr(existing.join("+"))} = ${existingEval.ok ? fmtQty(existingEval.total) : "?"}`
        : (existingEval.ok ? fmtQty(existingEval.total) : existing.join("+"));
      elFlowEarlier.innerHTML = "";
      elFlowEarlier.appendChild(document.createTextNode("Earlier: "));
      const strong = document.createElement("strong");
      strong.textContent = exprTxt;
      elFlowEarlier.appendChild(strong);
    }

    const preview = computeFlowPreview(item);

    elFlowExpr.textContent = preview.exprDisplay;
    elFlowExpr.scrollLeft = elFlowExpr.scrollWidth;

    elFlowTotal.className = "flow-total num";
    elFlowStatus.className = "flow-status";
    elKeyEquals.classList.toggle("is-confirm-over", flowOverStockArmed);

    if (preview.kind === "blank") {
      elFlowTotal.classList.add("is-blank");
      elFlowTotal.textContent = "—";
      elFlowStatus.textContent = flowEditMode === "clear" ? "Press = to clear (not counted)" : "Not counted";
    } else if (preview.kind === "error") {
      elFlowTotal.classList.add("is-err");
      elFlowTotal.textContent = "…";
      elFlowStatus.classList.add("is-err");
      elFlowStatus.textContent = statusOverride || preview.error || "";
    } else if (preview.kind === "invalid-num") {
      elFlowTotal.classList.add("is-err");
      elFlowTotal.textContent = fmtQty(preview.total);
      elFlowStatus.classList.add("is-err");
      elFlowStatus.textContent = statusOverride || preview.error;
    } else {
      elFlowTotal.textContent = fmtQty(preview.total);
      if (preview.overStock) {
        elFlowTotal.classList.add("is-over");
        elFlowStatus.classList.add("is-over");
        elFlowStatus.textContent = statusOverride
          || (flowOverStockArmed
            ? `Exceeds available (${fmtQty(item.availableStock)}) — press = again to save`
            : `Exceeds available (${fmtQty(item.availableStock)})`);
      } else if (statusOverride) {
        elFlowStatus.classList.add("is-err");
        elFlowStatus.textContent = statusOverride;
      } else if (preview.kind === "append-waiting") {
        elFlowStatus.textContent = "Adding to existing count";
      } else if (preview.total === 0) {
        elFlowStatus.textContent = "0 = none left";
      } else {
        elFlowStatus.textContent = "";
      }
    }
  }

  function renderList() {
    if (!session) return;

    const totalItems = session.items.length;
    let countedItems = 0;

    const evaluated = session.items.map((item, idx) => {
      const ev = Calc.evaluateEntries(item.entries);
      if (ev.counted) countedItems++;
      return { item, ev, idx };
    });

    const uncountedItems = totalItems - countedItems;

    elCntAll.textContent = String(totalItems);
    elCntUncounted.textContent = String(uncountedItems);
    elCntCounted.textContent = String(countedItems);
    elProgressText.textContent = `${countedItems} of ${totalItems} counted`;
    const pct = totalItems > 0 ? Math.round((countedItems / totalItems) * 100) : 0;
    elProgressFill.style.width = `${pct}%`;

    const hasUnsaved = !!session.hasUnexportedChanges;
    elUnsavedBadge.classList.toggle("hidden", !hasUnsaved);
    elBtnExport.classList.toggle("btn-accent", hasUnsaved);
    elBtnCopyMac.classList.toggle("btn-accent", totalItems > 0);

    document.querySelectorAll(".filter-pill").forEach((b) => {
      const active = b.dataset.filter === activeFilter;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    });

    const visibleIndices = [];
    const visibleEntries = [];

    for (let i = 0; i < evaluated.length; i++) {
      const entry = evaluated[i];
      if (activeFilter === "counted" && !entry.ev.counted) continue;
      if (activeFilter === "uncounted" && entry.ev.counted) continue;
      if (searchQuery) {
        const mrpNum = (entry.item.mrp !== null && entry.item.mrp !== undefined && Number.isFinite(Number(entry.item.mrp)) && Number(entry.item.mrp) > 0) ? Number(entry.item.mrp) : null;
        const mrpSearch = mrpNum !== null ? `${mrpNum} ₹${mrpNum}` : "";
        const hay = `${entry.item.serial} ${entry.item.name} ${entry.item.size} ${mrpSearch}`.toLowerCase();
        if (!hay.includes(searchQuery)) continue;
      }
      visibleIndices.push(entry.idx);
      visibleEntries.push(entry);
    }

    const frag = document.createDocumentFragment();
    azTargetByKey = Object.create(null);

    for (let i = 0; i < visibleEntries.length; i++) {
      const { item, ev, idx } = visibleEntries[i];

      const li = document.createElement("li");
      const letterKey = getAzIndexKey(item.name);
      if (azTargetByKey[letterKey] === undefined) {
        azTargetByKey[letterKey] = li;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "item-row" + (item.rowId === selectedRowId ? " is-selected" : "");
      btn.dataset.rowId = item.rowId;

      const serialEl = document.createElement("span");
      serialEl.className = "item-serial num";
      serialEl.textContent = String(item.serial);

      const mainEl = document.createElement("div");
      mainEl.className = "item-main";

      const nameEl = document.createElement("div");
      nameEl.className = "item-name";
      nameEl.textContent = item.name || "(Unnamed item)";
      mainEl.appendChild(nameEl);

      const subEl = document.createElement("div");
      subEl.className = "item-sub";
      if (item.size) {
        const szEl = document.createElement("span");
        szEl.className = "size-tag num";
        szEl.textContent = item.size;
        subEl.appendChild(szEl);
      }
      const listMrpVal = (item.mrp !== null && item.mrp !== undefined && Number.isFinite(Number(item.mrp)) && Number(item.mrp) > 0) ? Number(item.mrp) : null;
      if (listMrpVal !== null) {
        const mrpEl = document.createElement("span");
        mrpEl.className = "mrp-plain num";
        mrpEl.textContent = `₹${fmtQty(listMrpVal)}`;
        subEl.appendChild(mrpEl);
      }
      if (!(session.hideExpectedStock || session.kind === "quick-counter") && item.availableStock !== null) {
        const avEl = document.createElement("span");
        avEl.className = "avail-tag num";
        avEl.textContent = `Avail ${fmtQty(item.availableStock)}`;
        subEl.appendChild(avEl);
      }
      if (subEl.childNodes.length > 0) {
        mainEl.appendChild(subEl);
      }

      const countCol = document.createElement("div");
      countCol.className = "item-count-col";

      const valEl = document.createElement("div");
      valEl.className = "count-val num";

      if (!ev.counted) {
        valEl.classList.add("is-blank");
        valEl.textContent = "—";
      } else if (!ev.ok) {
        valEl.classList.add("is-over");
        valEl.textContent = "Err";
      } else {
        valEl.textContent = fmtQty(ev.total);
        if (ev.total === 0) valEl.classList.add("is-zero");
        if (!(session.hideExpectedStock || session.kind === "quick-counter") && item.availableStock !== null && ev.total > item.availableStock + 1e-9) {
          valEl.classList.add("is-over");
        }
      }
      countCol.appendChild(valEl);

      if (ev.counted && ev.expr && ev.ok && ev.expr !== String(ev.total)) {
        const exprEl = document.createElement("div");
        exprEl.className = "count-expr num";
        exprEl.textContent = prettifyExpr(ev.expr);
        countCol.appendChild(exprEl);
      }

      btn.appendChild(serialEl);
      btn.appendChild(mainEl);
      btn.appendChild(countCol);

      btn.addEventListener("click", () => {
        openFlowForItemIndex(idx, visibleIndices);
      });

      li.appendChild(btn);
      frag.appendChild(li);
    }

    elItemList.innerHTML = "";
    elItemList.appendChild(frag);
    elListEmptyFilter.classList.toggle("hidden", visibleEntries.length > 0);
    renderAzIndex(visibleEntries.length > 0);
  }

  // ==================== A-Z SIDE SCROLLER (List Mode Only) ====================
  const azReduceMotionQuery = (typeof window.matchMedia === "function")
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;

  function prefersReducedMotion() {
    return !!(azReduceMotionQuery && azReduceMotionQuery.matches);
  }

  function getAzIndexKey(rawName) {
    const s = String(rawName || "").trim();
    if (!s) return "#";
    const ch = s.charAt(0).toUpperCase();
    if (ch >= "0" && ch <= "9") return "#";
    if (ch >= "A" && ch <= "Z") return ch;
    return "#";
  }

  function refreshAzMetrics() {
    if (!elAzIndex) {
      azLetterMetrics = [];
      return;
    }
    azLetterMetrics = Array.from(elAzIndex.children).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        el,
        key: el.dataset.letter || "",
        cy: r.top + r.height * 0.5
      };
    });
  }

  function clearAzWave() {
    if (azWaveRaf) {
      cancelAnimationFrame(azWaveRaf);
      azWaveRaf = 0;
    }
    if (elAzIndex) {
      elAzIndex.classList.remove("is-dragging");
      elAzIndex.querySelectorAll(".az-letter").forEach((el) => {
        el.style.transform = "";
      });
    }
  }

  function renderAzIndex(hasItems) {
    if (!elAzIndex || !elItemListScroll) return;
    azActiveKeys = AZ_KEYS.filter((k) => !!azTargetByKey[k]);
    if (!hasItems || azActiveKeys.length === 0) {
      elAzIndex.classList.add("hidden");
      elItemListScroll.classList.remove("has-az-index");
      elAzIndex.innerHTML = "";
      azLetterMetrics = [];
      hideAzBubble(true);
      return;
    }
    elAzIndex.classList.remove("hidden");
    elItemListScroll.classList.add("has-az-index");
    const frag = document.createDocumentFragment();
    azActiveKeys.forEach((key) => {
      const span = document.createElement("span");
      span.className = "az-letter";
      span.dataset.letter = key;
      span.textContent = key;
      span.setAttribute("role", "button");
      span.setAttribute("tabindex", "0");
      span.setAttribute("aria-label", key === "#" ? "Numbers" : key);
      frag.appendChild(span);
    });
    elAzIndex.innerHTML = "";
    elAzIndex.appendChild(frag);
    azLetterMetrics = [];
  }

  function hideAzBubble(immediate) {
    if (!elAzBubble) return;
    clearTimeout(azBubbleTimer);
    const doHide = () => {
      elAzBubble.classList.add("hidden");
      if (elAzIndex) {
        elAzIndex.querySelectorAll(".az-letter.is-active").forEach((el) => el.classList.remove("is-active"));
      }
      clearAzWave();
      azActiveKey = null;
    };
    if (immediate) doHide();
    else azBubbleTimer = setTimeout(doHide, 420);
  }

  function positionAzBubble(centerY) {
    if (!elAzBubble || centerY === null || centerY === undefined) return;
    const parent = elAzBubble.offsetParent || elListView || document.body;
    const refRect = parent.getBoundingClientRect();
    if (!refRect || refRect.height <= 0) return;
    const bubbleH = elAzBubble.offsetHeight || 52;
    const minTop = Math.round(bubbleH * 0.5) + 4;
    const maxTop = Math.max(minTop, Math.round(refRect.height - bubbleH * 0.5 - 4));
    const topPx = Math.max(minTop, Math.min(maxTop, Math.round(centerY - refRect.top)));
    elAzBubble.style.top = `${topPx}px`;
  }

  function showAzBubble(key, centerY) {
    if (!elAzBubble) return;
    clearTimeout(azBubbleTimer);
    elAzBubble.textContent = key;
    elAzBubble.classList.remove("hidden");
    positionAzBubble(centerY);
    if (elAzIndex) {
      elAzIndex.querySelectorAll(".az-letter").forEach((el) => {
        el.classList.toggle("is-active", el.dataset.letter === key);
      });
    }
  }

  function applyAzWaveAt(clientY) {
    if (!elAzIndex) return;
    if (prefersReducedMotion()) {
      elAzIndex.querySelectorAll(".az-letter").forEach((el) => {
        if (el.style.transform) el.style.transform = "";
      });
      return;
    }
    if (azLetterMetrics.length === 0) refreshAzMetrics();
    const radius = 60;
    const maxShift = 16;
    const maxGrow = 0.32;
    for (let i = 0; i < azLetterMetrics.length; i++) {
      const m = azLetterMetrics[i];
      const dy = Math.abs(clientY - m.cy);
      if (dy < radius) {
        const wave = 0.5 * (1 + Math.cos((Math.PI * dy) / radius));
        const tx = -(wave * maxShift);
        const sc = 1 + wave * maxGrow;
        m.el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0) scale(${sc.toFixed(3)})`;
      } else if (m.el.style.transform) {
        m.el.style.transform = "";
      }
    }
  }

  function jumpToAzKey(key, centerY) {
    const targetLi = azTargetByKey[key];
    if (!targetLi || !elItemListScroll) return false;
    const scrollRect = elItemListScroll.getBoundingClientRect();
    const liRect = targetLi.getBoundingClientRect();
    const targetTop = Math.max(0, elItemListScroll.scrollTop + (liRect.top - scrollRect.top));
    elItemListScroll.scrollTop = targetTop;
    showAzBubble(key, centerY);
    return true;
  }

  function azMetricFromClientY(clientY) {
    if (!elAzIndex || azActiveKeys.length === 0) return null;
    if (azLetterMetrics.length === 0) refreshAzMetrics();
    if (azLetterMetrics.length > 0) {
      let best = azLetterMetrics[0];
      let bestDist = Math.abs(clientY - best.cy);
      for (let i = 1; i < azLetterMetrics.length; i++) {
        const d = Math.abs(clientY - azLetterMetrics[i].cy);
        if (d < bestDist) {
          bestDist = d;
          best = azLetterMetrics[i];
        }
      }
      return best;
    }
    const rect = elAzIndex.getBoundingClientRect();
    if (!rect || rect.height <= 0) return null;
    const ratio = (clientY - rect.top) / rect.height;
    const idx = Math.max(0, Math.min(azActiveKeys.length - 1, Math.floor(ratio * azActiveKeys.length)));
    return { key: azActiveKeys[idx], cy: clientY, el: null };
  }

  function handleAzPointerAt(clientY) {
    azLastClientY = clientY;
    const metric = azMetricFromClientY(clientY);
    if (!metric || !metric.key) return;
    if (!azWaveRaf) {
      azWaveRaf = requestAnimationFrame(() => {
        azWaveRaf = 0;
        if (azDragging && azLastClientY !== null) {
          applyAzWaveAt(azLastClientY);
        }
      });
    }
    const anchorY = Number.isFinite(metric.cy) ? metric.cy : clientY;
    if (metric.key === azActiveKey) {
      showAzBubble(metric.key, anchorY);
      return;
    }
    azActiveKey = metric.key;
    jumpToAzKey(metric.key, anchorY);
  }

  function startAzDrag(dragMode, clientY) {
    azDragging = true;
    azDragMode = dragMode;
    azActiveKey = null;
    if (elAzIndex) {
      elAzIndex.classList.add("is-dragging");
      refreshAzMetrics();
    }
    applyAzWaveAt(clientY);
    handleAzPointerAt(clientY);
  }

  function endAzDrag() {
    if (!azDragging) return;
    azDragging = false;
    azDragMode = null;
    azLastClientY = null;
    clearAzWave();
    hideAzBubble(false);
  }

  if (elAzIndex) {
    let lastAzTouchTs = 0;
    elAzIndex.addEventListener("click", (e) => {
      if (Date.now() - lastAzTouchTs < 350) return;
      const cell = e.target && e.target.closest ? e.target.closest(".az-letter") : null;
      const key = cell ? cell.dataset.letter : null;
      if (!key) return;
      const r = cell.getBoundingClientRect();
      jumpToAzKey(key, r.top + r.height * 0.5);
      hideAzBubble(false);
    });
    elAzIndex.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const cell = e.target && e.target.closest ? e.target.closest(".az-letter") : null;
      const key = cell ? cell.dataset.letter : null;
      if (!key) return;
      e.preventDefault();
      const r = cell.getBoundingClientRect();
      jumpToAzKey(key, r.top + r.height * 0.5);
      hideAzBubble(false);
    });
    elAzIndex.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch") return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.preventDefault();
      e.stopPropagation();
      lastAzTouchTs = Date.now();
      if (typeof elAzIndex.setPointerCapture === "function") {
        try { elAzIndex.setPointerCapture(e.pointerId); } catch (_) {}
      }
      startAzDrag("pointer", e.clientY);
    });
    elAzIndex.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return;
      if (!azDragging || azDragMode !== "pointer") return;
      e.preventDefault();
      e.stopPropagation();
      handleAzPointerAt(e.clientY);
    });
    elAzIndex.addEventListener("pointerup", (e) => {
      if (e.pointerType === "touch") return;
      lastAzTouchTs = Date.now();
      endAzDrag();
    });
    elAzIndex.addEventListener("pointercancel", (e) => {
      if (e.pointerType === "touch") return;
      endAzDrag();
    });
    // iOS 16 Safari touch handlers prevent page scroll/rubber-banding while dragging the A-Z index
    elAzIndex.addEventListener("touchstart", (e) => {
      if (e.touches && e.touches.length) {
        e.preventDefault();
        e.stopPropagation();
        lastAzTouchTs = Date.now();
        startAzDrag("touch", e.touches[0].clientY);
      }
    }, { passive: false });
    elAzIndex.addEventListener("touchmove", (e) => {
      if (!azDragging) return;
      if (e.touches && e.touches.length) {
        e.preventDefault();
        e.stopPropagation();
        handleAzPointerAt(e.touches[0].clientY);
      }
    }, { passive: false });
    elAzIndex.addEventListener("touchend", () => { lastAzTouchTs = Date.now(); endAzDrag(); });
    elAzIndex.addEventListener("touchcancel", () => { endAzDrag(); });
  }

  // ==================== PHONE EXPORT (SHARE SHEET + DOWNLOAD FALLBACK) ====================
  function buildExportPayload() {
    if (!session) return null;
    const nowIso = new Date().toISOString();
    const isQc = session.kind === "quick-counter" || !!session.hideExpectedStock;
    const shopId = session.shopId || activePhoneShopId || DEFAULT_FIRST_SHOP_ID;
    const shopName = session.shopName || getShopName(shopId);
    return {
      format: "shop-ledger-count",
      formatVersion: 1,
      kind: isQc ? "quick-counter" : "closing",
      shopId,
      shopName,
      hideExpectedStock: isQc,
      exportId: session.exportId,
      businessDate: session.businessDate,
      exportedAt: session.exportedAt || null,
      phoneExportedAt: nowIso,
      items: session.items.map((it) => ({
        rowId: it.rowId,
        itemId: it.itemId,
        skuId: it.skuId || "",
        serial: it.serial,
        name: it.name,
        size: it.size,
        sizeMl: it.sizeMl,
        ...(it.mrp !== null && it.mrp !== undefined && Number.isFinite(Number(it.mrp)) && Number(it.mrp) > 0 ? { mrp: Number(it.mrp) } : {}),
        availableStock: isQc ? null : it.availableStock,
        baseCount: it.baseCount,
        baseEntries: Calc.normalizeEntries(it.baseEntries),
        entries: Calc.normalizeEntries(it.entries)
      }))
    };
  }

  function downloadJsonFile(jsonStr, filename) {
    const blob = new Blob([jsonStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 5000);
  }

  async function exportCounts() {
    const payload = buildExportPayload();
    if (!payload) return { ok: false, method: "none" };
    const jsonStr = JSON.stringify(payload, null, 2);
    const shopSlug = String(payload.shopName || DEFAULT_FIRST_SHOP_NAME)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "shop";
    const filename = `stock-count-done-${shopSlug}-${payload.businessDate}.json`;

    let usedMethod = "download";
    let sharedOk = false;

    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof File === "function") {
        const file = new File([jsonStr], filename, { type: "application/json" });
        const canShareFiles = typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
        if (canShareFiles) {
          await navigator.share({
            files: [file],
            title: `Stock Count ${payload.businessDate}`
          });
          usedMethod = "share";
          sharedOk = true;
        }
      }
    } catch (err) {
      if (err && err.name === "AbortError") {
        showToast("Export cancelled");
        return { ok: false, method: "share-cancelled" };
      }
      // Fall through to file download if share failed for a non-cancel reason
    }

    if (!sharedOk) {
      downloadJsonFile(jsonStr, filename);
      usedMethod = "download";
    }

    session.hasUnexportedChanges = false;
    session.lastExportedAt = payload.phoneExportedAt;
    saveSession();
    render();
    showToast(`Exported ${filename}`);
    return { ok: true, method: usedMethod, filename, payload };
  }

  elBtnExport.addEventListener("click", () => {
    exportCounts();
  });

  // Hardware keyboard support in Flow mode (helpful on desktop/iPad testing)
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !elClipboardModal.classList.contains("hidden")) {
      closeClipboardModal();
      return;
    }
    if (mode !== "flow") return;
    if (!elCountedModal.classList.contains("hidden") || !elReplaceModal.classList.contains("hidden")) {
      if (e.key === "Escape") {
        elCountedModal.classList.add("hidden");
        elReplaceModal.classList.add("hidden");
        flowPendingKey = null;
        pendingImportSession = null;
      }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if ((k >= "0" && k <= "9") || k === "+" || k === "-" || k === "*" || k === "/" || k === "(" || k === ")") {
      e.preventDefault();
      handleKeypadInput(k);
    } else if (k === "Enter" || k === "=") {
      e.preventDefault();
      handleKeypadInput("=");
    } else if (k === "Backspace") {
      e.preventDefault();
      handleKeypadInput("backspace");
    } else if (k === "Escape") {
      e.preventDefault();
      exitFlowToList();
    }
  });

  // ==================== PWA OFFLINE INSTALL & SERVICE WORKER ====================
  function isPwaInstalled() {
    return Boolean(
      (window.matchMedia && (window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: minimal-ui)").matches))
      || window.navigator.standalone === true
    );
  }

  function setInstallButtonsVisible(show) {
    const visible = Boolean(show) && !isPwaInstalled();
    if (elBtnInstall) elBtnInstall.classList.add("hidden");
    if (elBtnHomeInstall) elBtnHomeInstall.classList.toggle("hidden", !visible);
  }

  async function handleInstallClick() {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try {
      await deferredInstallPrompt.userChoice;
    } catch (_) {}
    deferredInstallPrompt = null;
    setInstallButtonsVisible(false);
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    setInstallButtonsVisible(true);
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    setInstallButtonsVisible(false);
    showToast("Installed for offline use");
  });

  if (elBtnInstall) elBtnInstall.addEventListener("click", handleInstallClick);
  if (elBtnHomeInstall) elBtnHomeInstall.addEventListener("click", handleInstallClick);

  if ("serviceWorker" in navigator) {
    const canSW = location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
    if (canSW) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
      });
    }
  }

  // Expose minimal test hook
  window.__countingApp = {
    getSession: () => session,
    getKind: () => activeSlotKind,
    getSessionForKind: loadSessionForKind,
    getActiveShopId: () => activePhoneShopId,
    getShops: () => loadShopRegistry().shops,
    switchShop: switchPhoneShop,
    getScreen: () => screen,
    getMode: () => mode,
    getAzKeys: () => azActiveKeys.slice(),
    isTopbarCollapsed: () => listTopbarCollapsed,
    setScrollTop: (y) => {
      if (!elItemListScroll) return;
      elItemListScroll.scrollTop = y;
      updateListTopbarCollapseFromScroll();
    },
    goHome,
    resumeCounting,
    parseAndValidateImport,
    handleImportText,
    pasteFromMac,
    copyForMac,
    buildExportPayload,
    exportCounts
  };


  // ==================== INTERACTIVE OWL (matching suite home page) ====================
  const OWL_SVG_NS = "http://www.w3.org/2000/svg";
  const OWL_SPEECH_LINES = [
    "Hehe.",
    "That tickles.",
    "Thanks for stopping by.",
    "Back to work?"
  ];
  const OWL_REDUCED_MQ = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const owlReactionTimers = new WeakMap();
  const owlSuccessTimers = new WeakMap();
  let owlLastReaction = "";
  let owlTapTimestamps = [];

  function isOwlReducedMotion() {
    return !!(OWL_REDUCED_MQ && OWL_REDUCED_MQ.matches);
  }

  function getOwlRestState() {
    const hr = new Date().getHours();
    return (hr >= 22 || hr < 5) ? "sleepy" : "idle";
  }

  function setOwlState(svg, state) {
    if (!svg) return;
    const prev = owlSuccessTimers.get(svg);
    if (prev) {
      clearTimeout(prev);
      owlSuccessTimers.delete(svg);
    }
    const next = state || "idle";
    svg.setAttribute("data-state", next);
    if (next === "idle" || next === "sleepy") {
      svg.dataset.restState = next;
    } else if (next === "success") {
      const tid = setTimeout(() => {
        if (svg.getAttribute("data-state") === "success") {
          svg.setAttribute("data-state", svg.dataset.restState || getOwlRestState());
        }
      }, 450);
      owlSuccessTimers.set(svg, tid);
    }
  }

  function clearOwlReaction(svg) {
    if (!svg) return;
    const prev = owlReactionTimers.get(svg);
    if (prev) {
      clearTimeout(prev);
      owlReactionTimers.delete(svg);
    }
    svg.removeAttribute("data-reaction");
    const hearts = svg.querySelector(".owl-hearts");
    if (hearts) hearts.innerHTML = "";
  }

  function spawnOwlHearts(svg, count, heartSymbolId) {
    if (isOwlReducedMotion()) return;
    const layer = svg.querySelector(".owl-hearts");
    if (!layer) return;
    layer.innerHTML = "";
    const xs = count === 3 ? [18, 30, 42] : [22, 39];
    for (let i = 0; i < count; i++) {
      const use = document.createElementNS(OWL_SVG_NS, "use");
      use.setAttribute("href", "#" + heartSymbolId);
      use.setAttribute("x", String(xs[i] ?? 29));
      use.setAttribute("y", "16");
      use.setAttribute("width", "6");
      use.setAttribute("height", "6");
      use.setAttribute("class", "owl-heart-float");
      use.style.animationDelay = `${i * 150}ms`;
      layer.appendChild(use);
    }
  }

  function triggerOwlReaction(svg, kind, durationMs, heartSymbolId) {
    if (!svg) return;
    clearOwlReaction(svg);
    svg.setAttribute("data-reaction", kind);
    if (kind === "blush") spawnOwlHearts(svg, 3, heartSymbolId);
    else if (kind === "happy-wiggle") spawnOwlHearts(svg, 2, heartSymbolId);

    const tid = setTimeout(() => {
      clearOwlReaction(svg);
      setOwlState(svg, svg.dataset.restState || getOwlRestState());
    }, durationMs);
    owlReactionTimers.set(svg, tid);
  }

  function showOwlMessage(text, ms, target) {
    const homeSpeech = document.getElementById("home-owl-speech");
    if (target === "home" && homeSpeech && !elHomeView.classList.contains("hidden")) {
      homeSpeech.textContent = text;
      homeSpeech.classList.add("show");
      clearTimeout(owlHomeSpeechTimer);
      owlHomeSpeechTimer = setTimeout(() => homeSpeech.classList.remove("show"), ms);
    }
  }

  function bindInteractiveOwl(btnId, svgId, heartSymbolId, speechTarget) {
    const btn = document.getElementById(btnId);
    const svg = document.getElementById(svgId);
    if (!btn || !svg) return;
    setOwlState(svg, getOwlRestState());

    btn.addEventListener("click", () => {
      if (svg.getAttribute("data-reaction") === "flustered") return;
      const now = Date.now();
      owlTapTimestamps = owlTapTimestamps.filter((ts) => now - ts <= 3000);
      owlTapTimestamps.push(now);

      if (owlTapTimestamps.length >= 5) {
        owlTapTimestamps = [];
        owlLastReaction = "flustered";
        triggerOwlReaction(svg, "flustered", 2600, heartSymbolId);
        showOwlMessage("Okay, okay, hello again!", 2600, speechTarget);
        setTimeout(() => {
          if (!svg.getAttribute("data-reaction")) {
            setOwlState(svg, "success");
          }
        }, 2620);
        return;
      }

      const options = [
        { kind: "blush", ms: 2400 },
        { kind: "boop", ms: 800 },
        { kind: "happy-wiggle", ms: 1600 }
      ].filter((o) => o.kind !== owlLastReaction);
      const pick = options[Math.floor(Math.random() * options.length)];
      owlLastReaction = pick.kind;
      triggerOwlReaction(svg, pick.kind, pick.ms, heartSymbolId);

      const line = OWL_SPEECH_LINES[Math.floor(Math.random() * OWL_SPEECH_LINES.length)];
      showOwlMessage(line, 1800, speechTarget);
    });
  }

  function initInteractiveOwls() {
    bindInteractiveOwl("btn-home-owl", "home-owl", "owl-heart-home", "home");
  }

  // Boot
  initInteractiveOwls();
  activePhoneShopId = loadShopRegistry().activeShopId;
  session = loadSessionForKind("closing", activePhoneShopId) || loadSessionForKind("quick-counter", activePhoneShopId);
  activeSlotKind = (session && session.kind === "quick-counter") ? "quick-counter" : "closing";
  loadNavState(activeSlotKind);
  screen = "home";
  render();
})();
