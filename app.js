const TIM = window.TIM || { products: [], stores: {}, categories: [], brandNames: {} };
const products = TIM.products;
const BRAND_NAMES = TIM.brandNames;
const categoryOrder = TIM.categories.map(category => category.label);
const categories = ["All products", ...[...new Set(products.map(product => product.category))].sort((a, b) => categoryOrder.indexOf(a) - categoryOrder.indexOf(b))];
const grid = document.querySelector("#product-grid");
const searchInput = document.querySelector("#search-input");
/* On phones the search field is tucked behind the search icon: open it first so focusing really works. */
function focusSearch(options) {
  window.dispatchEvent(new CustomEvent("tm:search-open"));
  searchInput.focus(options);
}
const filterTypeEl = document.querySelector("#filter-type");
const filterBrandEl = document.querySelector("#filter-brand");
const filterConnEl = document.querySelector("#filter-connection");
const filterTierEl = document.querySelector("#filter-tier");
const categoryRail = document.querySelector("#category-rail");
const filtersBadge = document.querySelector("#filters-badge");
const resultsCount = document.querySelector("#results-count");
const emptyState = document.querySelector("#empty-state");
const activeFiltersEl = document.querySelector("#active-filters");
const recentRow = document.querySelector("#recent-row");
const suggestionsBox = document.querySelector("#search-suggestions");
const searchWrap = document.querySelector("#search-wrap");
const searchClear = document.querySelector("#search-clear");
const shareListButton = document.querySelector("#share-list");
const clearSavedButton = document.querySelector("#clear-saved");
let clearSavedTimer;
const catalogTitle = document.querySelector("#catalog-title");
const sharedBanner = document.querySelector("#shared-banner");
const backToTop = document.querySelector("#back-to-top");
/* Filters: each group can hold several values (Type, Brand, Price tier); Connection has two switches. */
const selCats = new Set();
const selBrands = new Set();
const selTiers = new Set();
let wirelessOnly = false;
let wiredOnly = false;
/* First visit: guess the store region from the device time zone. A choice made on the page always wins. */
function guessRegion() {
  let zone = "";
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (error) { /* keep US */ }
  if (zone === "Europe/London") return "UK";
  if (/^America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax|Regina|St_Johns|Moncton|Iqaluit|Whitehorse)$/.test(zone)) return "CA";
  if (/^Europe\/(Paris|Berlin|Madrid|Rome|Amsterdam|Brussels|Vienna|Lisbon|Dublin|Stockholm|Copenhagen|Helsinki|Warsaw|Prague|Budapest|Athens|Bucharest|Sofia|Zagreb|Ljubljana|Bratislava|Vilnius|Riga|Tallinn|Luxembourg|Malta)$/.test(zone)) return "EU";
  return "US";
}
let region = guessRegion();
let sharedIds = null;
let recentIds = [];
let suggestionItems = [];
let suggestionIndex = -1;
const loadMoreButton = document.querySelector("#load-more");
const shortcutsToggle = document.querySelector("#shortcuts-toggle");
/* Single-key shortcuts (/, T, C) can clash with voice control and assistive technology, so visitors can turn them off (WCAG 2.1.4). Ctrl+K needs a modifier and stays. */
let shortcutsOn = true;
function renderShortcutsToggle() {
  shortcutsToggle.textContent = shortcutsOn ? "Keyboard shortcuts (/, T, C): on" : "Keyboard shortcuts (/, T, C): off";
}
const dialog = document.querySelector("#product-dialog");
const dialogContent = document.querySelector("#dialog-content");
const dialogBackdrop = document.querySelector("#dialog-backdrop");
const photoLightbox = document.querySelector("#photo-lightbox");
const photoLightboxImage = document.querySelector("#photo-lightbox-image");
const photoLightboxCaption = document.querySelector("#photo-lightbox-caption");
const photoLightboxScroll = document.querySelector("#photo-lightbox-scroll");
const toast = document.querySelector("#toast");
const themeToggle = document.querySelector("#theme-toggle");
let toastTimer;
let previouslyFocusedElement;
const sortSelect = document.querySelector("#sort-select");
const watchlistFilter = document.querySelector("#watchlist-filter");
const watchlistCount = document.querySelector("#watchlist-count");
const exportButton = document.querySelector("#export-button");
let watchlist = new Set();
let catalogProducts = [];
const productPhotoCache = new Map();
let gallerySlideTimer;
let gallerySlideshowPlaying = false;
let gallerySlideInterval = 4500;
let handlingProductHistory = false;
let productDialogRequest = 0;
const catalogPageSize = () => (window.matchMedia("(max-width: 760px)").matches ? 16 : 36);
const COMPARE_MAX = 3;
const compareIds = [];

const STORAGE_PREFIX = "tim:";
const memoryStore = new Map();
function storageGet(key) {
  if (memoryStore.has(key)) return memoryStore.get(key);
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch (error) {
    return undefined;
  }
}
function storageSet(key, value) {
  memoryStore.set(key, value);
  try {
    window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch (error) {
    /* Storage is blocked or full: the value stays in memory for this visit. */
  }
}
/* Saved data can be damaged or from another version: only a real list of text ids is trusted, anything else counts as empty,
   so a bad value can never stop the catalog from starting. */
const asIdList = value => (Array.isArray(value) ? value.filter(id => typeof id === "string") : []);
function readSetting(key) {
  return Promise.resolve(storageGet(key));
}
function saveSetting(key, value) {
  storageSet(key, value);
  return Promise.resolve();
}

async function toggleWatchlist(productId) {
  const next = new Set(watchlist);
  if (next.has(productId)) next.delete(productId);
  else next.add(productId);
  await saveSetting("watchlist", [...next]);
  const wasRemoved = watchlist.has(productId) && !next.has(productId);
  watchlist = next;
  renderWatchlistPanel();
  if (wasRemoved) {
    showToast("Removed from your saved list.", {
      label: "Undo",
      run: async () => { await toggleWatchlist(productId); syncDialogSave(productId); }
    });
  }
  if (savedOnly()) {
    renderCatalog();
    return;
  }
  const saved = watchlist.has(productId);
  grid.querySelectorAll("[data-watch-id]").forEach(button => {
    if (button.dataset.watchId !== productId) return;
    const name = button.closest(".tm-item")?.querySelector(".tm-name")?.textContent || "product";
    button.classList.toggle("saved", saved);
    button.setAttribute("aria-pressed", String(saved));
    button.setAttribute("aria-label", `${saved ? "Remove" : "Save"} ${name} ${saved ? "from" : "to"} your saved list`);
  });
}

function syncDialogSave(id) {
  const on = watchlist.has(id);
  document.querySelectorAll("[data-dx-save]").forEach(button => {
    if (button.dataset.dxSave !== id) return;
    button.setAttribute("aria-pressed", String(on));
    const label = button.querySelector(".label");
    if (label) label.textContent = on ? "Saved" : "Save";
  });
}

async function exportLocalData() {
  const data = {
    exportedAt: new Date().toISOString(),
    notice: "Your saved list, recently viewed items and theme from this browser. Store links open retailer searches.",
    watchlist: [...watchlist],
    recent: recentIds,
    region,
    theme: document.documentElement.dataset.theme
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "tech-it-more-data.json";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("Your saved list was exported as JSON.");
}

function applyTheme(theme) {
  const isDark = theme === "dark";
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  themeToggle.setAttribute("aria-pressed", String(isDark));
  themeToggle.setAttribute("aria-label", `Switch to ${isDark ? "light" : "dark"} mode`);
  themeToggle.querySelector(".theme-icon").innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${isDark ? '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>' : '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'}</svg>`;
  themeToggle.querySelector(".theme-label").textContent = isDark ? "Light mode" : "Dark mode";
  document.querySelector("#theme-color").content = isDark ? "#1a191d" : "#efedf0";
}

function reviewSearchUrl(product) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(`${fullProductName(product)} review`)}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

function safeExternalUrl(value, fallback) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : fallback;
  } catch {
    return fallback;
  }
}

const ICON_PATHS = {
  "All products": '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
  "Consoles & handhelds": '<rect x="2.5" y="6" width="19" height="12" rx="3"/><rect x="8.5" y="8.5" width="7" height="7" rx="1.2"/><path d="M5.2 10.5v3M3.9 12h2.6"/><circle cx="18.6" cy="11" r=".8" fill="currentColor"/>',
  "Controllers": '<path d="M7 8h10a4 4 0 0 1 3.9 4.9l-.8 3.6a2 2 0 0 1-3.4 1l-1.8-2.1H9.1l-1.8 2.1a2 2 0 0 1-3.4-1l-.8-3.6A4 4 0 0 1 7 8z"/><path d="M8.5 10.8v3M7 12.3h3"/><circle cx="15.5" cy="11.6" r=".8" fill="currentColor"/><circle cx="17.3" cy="13.4" r=".8" fill="currentColor"/>',
  "Keyboards": '<rect x="2" y="6" width="20" height="12" rx="2.2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7.5 14h9"/>',
  "Mice": '<rect x="6.5" y="3" width="11" height="18" rx="5.5"/><path d="M12 3v6"/>',
  "Headsets": '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.6"/><rect x="17" y="14" width="4" height="6" rx="1.6"/>',
  "Streaming & audio": '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
  "PC hardware": '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
};
const TILE_FOR = { "Consoles & handhelds": "console", "Controllers": "controller", "Keyboards": "keyboard", "Mice": "mouse", "Headsets": "headset", "Streaming & audio": "mic", "PC hardware": "monitor" };
function categoryIcon(category) {
  const tile = TILE_FOR[category];
  if (tile) return `<img src="tiles/${tile}.svg" alt="" width="200" height="140" decoding="async">`;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS["All products"]}</svg>`;
}
const HEART_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>';
function fullProductName(product) {
  const brand = brandLabel(product.brand);
  return product.name.toLowerCase().startsWith(brand.toLowerCase()) ? product.name : `${brand} ${product.name}`;
}
function brandLabel(brand) {
  const raw = String(brand || "").trim();
  const key = raw.toUpperCase();
  if (BRAND_NAMES[key]) return BRAND_NAMES[key];
  if (raw !== key) return raw;
  return raw.split(" ").map(word => (word.length <= 3 ? word : word.charAt(0) + word.slice(1).toLowerCase())).join(" ");
}
const CATEGORY_WORDS = {
  "Consoles & handhelds": "console handheld", "Controllers": "controller gamepad", "Keyboards": "keyboard", "Mice": "mouse",
  "Headsets": "headset headphones", "Streaming & audio": "audio microphone streaming capture webcam", "PC hardware": "pc laptop computer monitor display component gpu cpu ssd"
};
function isWireless(product) {
  return /wireless|lightspeed|hyperspeed|bluetooth|2\.4\s?ghz/i.test(`${product.name} ${product.specs || ""}`);
}
/* "Wired" only means something for things you plug in or pair: peripherals, not consoles or PC parts. */
const WIRED_CATEGORIES = ["Keyboards", "Mice", "Headsets", "Controllers", "Streaming & audio"];
function isWired(product) {
  return WIRED_CATEGORIES.includes(product.category) && !isWireless(product);
}
function specText(product) {
  const specs = String(product.specs || "").trim();
  return /not listed|check the/i.test(specs) ? "" : specs;
}
/* Everyday words people type, mapped to words that appear in the catalog. */
/* Searching ignores accents and capitals: "ratón" finds the same as "raton", "Pokémon" the same as "pokemon". */
const foldText = text => String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
const SEARCH_SYNONYMS = {
  ps5: ["playstation"], ps4: ["playstation"], ps: ["playstation"], playstation5: ["playstation"], sony: ["playstation"],
  headphone: ["headphones"], earphones: ["headphones"], earbuds: ["headphones"], cans: ["headphones"],
  mic: ["microphone"], kb: ["keyboard"], keeb: ["keyboard"], mice: ["mouse"], gamepad: ["controller"], joystick: ["controller"], pad: ["controller"],
  cheap: ["budget"], cheapest: ["budget"], affordable: ["budget"], inexpensive: ["budget"], value: ["budget"],
  expensive: ["premium"], highend: ["premium"], midrange: ["mid-range"], "mid": ["mid-range"],
  cordless: ["wireless"], bluetooth: ["wireless"], monitor: ["display"], screen: ["display"],
  deck: ["valve"], steam: ["valve"], oculus: ["meta"], vr: ["vr", "quest"]
};
/* Spanish, French and Arabic words for what the catalog sells, so people can search in their own language
   (the interface is translated; the product names and specs stay English). */
const LOCAL_SEARCH_TERMS = {
  mouse: "raton ratones souris فارة فأرة ماوس",
  keyboard: "teclado teclados clavier claviers مفاتيح كيبورد",
  headset: "auricular auriculares audifonos casco cascos casque casques سماعة سماعات هيدسيت",
  controller: "mando mandos manette manettes تحكم جيمباد",
  console: "consola consolas كونسول",
  handheld: "portatil portatiles portable portables محمول محمولة",
  wireless: "inalambrico inalambricos inalambrica لاسلكي لاسلكية",
  budget: "barato baratos economico economicos economique اقتصادي رخيص"
};
for (const [english, words] of Object.entries(LOCAL_SEARCH_TERMS)) {
  words.split(" ").forEach(word => { SEARCH_SYNONYMS[foldText(word)] = [...(SEARCH_SYNONYMS[foldText(word)] || []), english]; });
}
/* Two-word phrases that mean one thing: "sans fil" and "sin cables" are wireless, "لوحة مفاتيح" a keyboard, "يد تحكم" a controller. */
const LOCAL_SEARCH_PHRASES = [[/\bsans[\s-]+fil\b/g, "wireless"], [/\bsin\s+cables?\b/g, "wireless"], [/لوحة\s+مفاتيح/g, "مفاتيح"], [/يد\s+تحكم/g, "تحكم"]];
/* Filler words that never narrow a catalog search. */
const SEARCH_FILLER = new Set(["a", "an", "the", "for", "my", "me", "and", "with", "best", "good", "great", "top", "gaming", "gear", "new", "some", "under", "below", "around", "need", "want", "looking", "something", "to", "of", "in", "on", "i", "is", "that", "which", "what", "please", "pour", "les", "des", "une", "para", "los", "las", "del", "لوحة", "جهاز", "من", "في", "مع"]);
function searchTerms(raw) {
  const all = LOCAL_SEARCH_PHRASES.reduce((text, [pattern, word]) => text.replace(pattern, word), foldText(raw || "")).split(/\s+/).filter(Boolean);
  const kept = all.filter(term => !SEARCH_FILLER.has(term));
  return kept.length ? kept : all;
}
/* Short terms ("x", "ps", "mic") only count at the start of a word, so "x" finds "Series X" and
   Xbox but not the x inside "Apex". */
function startsAWord(text, term) {
  return new RegExp(`(^|[^\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(text);
}
function matchesTerms(product, terms) {
  const haystack = foldText(`${brandLabel(product.brand)} ${product.name} ${product.category} ${CATEGORY_WORDS[product.category] || ""} ${specText(product)} ${tierOf(product)}`);
  return terms.every(term => {
    // "mic" must not match "Mice": it only counts through its synonym, "microphone".
    if (term !== "mic" && (term.length <= 3 ? startsAWord(haystack, term) : haystack.includes(term))) return true;
    if ((SEARCH_SYNONYMS[term] || []).some(alt => haystack.includes(alt))) return true;
    return term.length > 3 && term.endsWith("s") && haystack.includes(term.slice(0, -1));
  });
}
// Typo help: closest brand/product word within a small edit distance.
function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let beforePrev = null;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (beforePrev && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, beforePrev[j - 2] + 1);
      row[j] = d;
    }
    beforePrev = prev;
    prev = row;
  }
  return prev[b.length];
}
function didYouMean(query) {
  const vocab = new Map();
  catalogProducts.forEach(product => {
    const brand = brandLabel(product.brand);
    vocab.set(brand.toLocaleLowerCase(), brand);
    `${product.name} ${product.category}`.split(/[\s/&-]+/).forEach(word => {
      const w = word.toLocaleLowerCase();
      if (w.length >= 4 && !/\d/.test(w)) vocab.set(w, word);
    });
  });
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  let changed = false;
  const fixed = words.map(word => {
    if (word.length < 4 || vocab.has(word)) return word;
    let best = null, bestDistance = word.length >= 6 ? 2 : 1;
    vocab.forEach((label, key) => {
      const d = editDistance(word, key);
      if (d <= bestDistance && (!best || d < best.d)) best = { d, label: key };
    });
    if (best) { changed = true; return best.label; }
    return word;
  });
  if (!changed) return "";
  const result = fixed.join(" ");
  return catalogProducts.some(product => matchesTerms(product, fixed)) ? result : "";
}
function savedOnly() {
  return watchlistFilter.getAttribute("aria-pressed") === "true";
}
function reducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
/* Phones: the top bar stays pinned, so nothing slides away. (Kept as a function because the scroll offsets below use it.) */
function headerShift() {
  return 0;
}
function headerPinnedHeight() {
  const header = document.querySelector(".tm-header");
  return header ? Math.max(0, header.offsetHeight - headerShift()) : 0;
}
function scrollToCatalog(instant = false) {
  const compact = window.matchMedia("(max-width: 899px)").matches;
  // Desktop: the category tiles. Phones and tablets: the results heading, so the count and chips stay in view
  // (the category list lives in the closed filter sheet there, which used to send the page to the wrong place).
  const target = document.querySelector(".tm-toolbar") || document.querySelector("#catalog");
  if (!target) return;
  const top = target.getBoundingClientRect().top + window.scrollY - (headerPinnedHeight() + 12);
  window.scrollTo({ top: Math.max(0, top), behavior: instant || reducedMotion() ? "auto" : "smooth" });
}
/* Connection filter: "any", "wireless" or "wired" (only one at a time). */
function setConnection(mode) {
  wirelessOnly = mode === "wireless";
  wiredOnly = mode === "wired";
}
function setWireless(value) {
  wirelessOnly = Boolean(value);
  if (!value) wiredOnly = false;
}
function updateSearchState() {
  searchWrap.classList.toggle("has-text", searchInput.value.length > 0);
}

// "Featured" puts products that have a photo and specs ahead of bare listings.
function featuredScore(product) {
  return (product.imageUrl ? 2 : 0) + (specText(product) ? 1 : 0);
}

/* How well a product answers the search: a hit in the name beats the brand, which beats the
   category, which beats a passing mention in the specs ("switch" in a keyboard's spec line). */
function relevanceScore(product, terms) {
  const name = foldText(product.name);
  const brand = foldText(brandLabel(product.brand));
  const category = foldText(`${product.category} ${CATEGORY_WORDS[product.category] || ""}`);
  const hit = (text, term) => text.includes(term) || (SEARCH_SYNONYMS[term] || []).some(alt => text.includes(alt));
  return terms.reduce((sum, term) => sum + (hit(name, term) ? 4 : hit(brand, term) ? 3 : hit(category, term) ? 2 : 1), 0);
}
function searchableProducts(allProducts, skip = {}) {
  const terms = searchTerms(searchInput.value.trim());
  const onlySaved = savedOnly();
  const visible = allProducts.filter(product => {
    if (sharedIds && !sharedIds.includes(product.id)) return false;
    if (!skip.ignoreCat && selCats.size && !selCats.has(product.category)) return false;
    if (!skip.ignoreBrand && selBrands.size && !selBrands.has(brandLabel(product.brand))) return false;
    if (!skip.ignoreConn && (wirelessOnly || wiredOnly) && !((wirelessOnly && isWireless(product)) || (wiredOnly && isWired(product)))) return false;
    if (!skip.ignoreTier && selTiers.size && !selTiers.has(tierOf(product))) return false;
    if (onlySaved && !watchlist.has(product.id)) return false;
    return !terms.length || matchesTerms(product, terms);
  });
  if (sortSelect.value === "popular") {
    visible.sort((a, b) => (terms.length ? relevanceScore(b, terms) - relevanceScore(a, terms) : 0) || featuredScore(b) - featuredScore(a));
  }
  if (sortSelect.value === "name") visible.sort((a, b) => a.name.localeCompare(b.name));
  if (sortSelect.value === "tier") { const rank = { Budget: 0, "Mid-range": 1, Premium: 2 }; visible.sort((a, b) => (rank[a.verdict && a.verdict.tier] ?? 3) - (rank[b.verdict && b.verdict.tier] ?? 3) || a.name.localeCompare(b.name)); }
  else if (sortSelect.value === "brand") visible.sort((a, b) => brandLabel(a.brand).localeCompare(brandLabel(b.brand)) || a.name.localeCompare(b.name));
  return visible;
}

const tierOf = product => (product.verdict && product.verdict.tier) || "";
const filtersActive = () => selCats.size > 0 || selBrands.size > 0 || selTiers.size > 0 || wirelessOnly || wiredOnly;
function resetFilters() { selCats.clear(); selBrands.clear(); selTiers.clear(); wirelessOnly = false; wiredOnly = false; }
function setOnlyCategory(category) { selCats.clear(); if (category && category !== "All products") selCats.add(category); }
function updateSavedCount() {
  watchlistCount.textContent = String(watchlist.size);
  if (watchlist.size) watchlistCount.removeAttribute("data-zero"); else watchlistCount.setAttribute("data-zero", "");
  const tabSavedCount = document.querySelector("#menu-saved-count");
  if (tabSavedCount) { tabSavedCount.textContent = String(watchlist.size); tabSavedCount.toggleAttribute("data-zero", !watchlist.size); }
}
function checkedDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}
function verdictMarkup(product) {
  const v = product.verdict;
  if (!v) return "";
  const checked = product.checked && checkedDate(product.checked);
  return `<dl class="tm-verdict"><dt>Best for</dt><dd dir="auto">${escapeHtml(v.bestFor)}</dd><dt>The catch</dt><dd>${escapeHtml(v.downside)}</dd>${v.skipIf ? `<dt>Skip it if</dt><dd>${escapeHtml(v.skipIf)}.</dd>` : ""}<dt>Typical price tier</dt><dd>${escapeHtml(v.tier)}. A rough guide, not a quote.</dd><dt>Last checked</dt><dd>${checked ? `${escapeHtml(checked)}, against the manufacturer's page.` : "Not yet re-checked against the manufacturer's page. Confirm key specs with the store or maker."}</dd></dl>`;
}
function quickFactsMarkup(product) {
  const v = product.verdict || {};
  const checked = product.checked && checkedDate(product.checked);
  const rows = [];
  if (v.tier) rows.push(`<div><dt>Price tier</dt><dd>${escapeHtml(v.tier)}</dd></div>`);
  rows.push(`<div><dt>Last checked</dt><dd>${checked ? escapeHtml(checked) : "Not yet re-checked"}</dd></div>`);
  return `<dl class="detail-quick-facts">${rows.join("")}</dl>${reviewMarkup(product)}`;
}
function alternativesMarkup(product) {
  const picks = (product.alts || []).map(alt => ({ why: alt.why, other: products.find(item => item.id === alt.id) })).filter(alt => alt.other);
  if (!picks.length) return "";
  return `<div class="tm-alts"><h3>If not this, consider</h3><ul>${picks.map(({ other, why }) => `<li><a href="p/${escapeHtml(other.id)}/index.html" data-open-product="${escapeHtml(other.id)}"><span class="tm-alt-text"><strong>${escapeHtml(other.name)}</strong><span class="tm-alt-why">${escapeHtml(why)}</span><small>${escapeHtml(brandLabel(other.brand))}${other.verdict && other.verdict.tier ? ` · ${escapeHtml(other.verdict.tier)}` : ""}</small></span><span class="tm-alt-go" aria-hidden="true">›</span></a></li>`).join("")}</ul></div>`;
}
const YT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="4" fill="#ff0033"/><path d="m10 9 5 3-5 3z" fill="#fff"/></svg>';
function reviewMarkup(product) {
  return `<p class="tm-review-row"><a class="tm-review" href="${escapeHtml(reviewSearchUrl(product))}" target="_blank" rel="noopener noreferrer nofollow">${YT_ICON}<span>Watch reviews on YouTube</span><span aria-hidden="true">↗</span></a><small>Opens a YouTube search. Reviews are made by other people.</small></p>`;
}
let pickOffset = 0;
function renderSpotlight() {
  const box = document.querySelector("#spotlight");
  const pool = products.filter(p => p.verdict && p.verdict.bestFor && p.imageUrl);
  if (!box || !pool.length) return;
  /* One pick per day, so it feels chosen; "Show another pick" walks through the rest. */
  const pick = pool[(Math.floor(Date.now() / 86400000) + pickOffset) % pool.length];
  const id = escapeHtml(pick.id);
  const tag = String(pick.summary || pick.verdict.bestFor).replace(/\.$/, "");
  box.innerHTML = `<div><p class="tm-pick-label">Editor’s pick</p><h2 class="tm-pick-name" dir="auto"><a href="p/${id}/index.html" data-open-pick="${id}">${escapeHtml(fullProductName(pick))}</a></h2><p class="tm-pick-tag" dir="auto">${escapeHtml(tag)}.</p><p class="tm-pick-more"><button type="button" class="tm-link" data-open-pick="${id}">See where to buy</button><button type="button" class="tm-pick-again" data-spot-again>Show another pick</button></p></div><div class="tm-pick-art" aria-hidden="true"><img src="${escapeHtml(pick.imageUrl)}" alt="" decoding="async"><span class="tm-icon" hidden>${categoryIcon(pick.category)}</span></div>`;
}
const TIER_NAMES = ["Budget", "Mid-range", "Premium"];

/* Standout specs for the card: the few numbers a buyer compares first, pulled from the spec line. */
const HL = {
  weight: s => (s.match(/\b(\d{2,3})\s?g\b/i) || [])[1] && `${s.match(/\b(\d{2,3})\s?g\b/i)[1]} g`,
  sensor: s => { const d = s.match(/(\d+K|\d{1,2},\d{3})\s*DPI/i); if (d) return `${d[1]} DPI`; const k = s.match(/(\d+K)\s+sensor/i); return k ? `${k[1]} sensor` : ""; },
  polling: s => { const m = s.match(/(\d[\d,.]*)\s?(kHz|Hz)\s+polling/i); return m ? `${m[1]} ${m[2]} polling` : ""; },
  battery: s => { const m = s.match(/(\d{2,3})[-\s]hour/i); return m ? `${m[1]} h battery` : ""; },
  refresh: s => { const m = s.match(/(\d{2,3})\s?Hz(?!\s*polling)/i); return m ? `${m[1]} Hz` : ""; },
  storage: s => { const m = s.match(/(\d+\s?(?:TB|GB))\s+(NVMe|SSD)/i); return m ? `${m[1].replace(/\s/g, "")} ${m[2]}` : ""; },
  layout: s => { const m = s.match(/(?:^|[^\w])(60%|65%|75%|Tenkeyless|Full-size)/i); return m ? m[1] : ""; },
  switch: s => { const m = s.match(/\b(analog optical|optical-mechanical|hot-swappable|optical|mechanical)\b/i); return m ? `${m[1].charAt(0).toUpperCase()}${m[1].slice(1).toLowerCase()} switches` : ""; },
  trigger: s => (/rapid trigger/i.test(s) ? "Rapid Trigger" : ""),
  connect: s => /2\.4\s?ghz/i.test(s) && /bluetooth/i.test(s) ? "2.4 GHz + Bluetooth" : /2\.4\s?ghz/i.test(s) ? "2.4 GHz" : /bluetooth/i.test(s) ? "Bluetooth" : /lightspeed/i.test(s) ? "Lightspeed" : "",
  audio: s => /dolby atmos/i.test(s) ? "Dolby Atmos" : /7\.1 surround/i.test(s) ? "7.1 surround" : /noise cancellation/i.test(s) ? "Noise cancelling" : "",
  gpu: s => { const m = s.match(/(GeForce RTX \d{4}(?: Ti)?)/i); return m ? m[1] : ""; },
  ram: s => { const m = s.match(/(\d+GB (?:LP)?DDR\w*|\d+GB RAM)/i); return m ? m[1] : ""; },
  panel: s => { const m = s.match(/\b(OLED|IPS)\b/i); return m ? m[1].toUpperCase() : ""; }
};
const HL_ORDER = {
  Mice: ["weight", "sensor", "polling", "battery", "connect"],
  Keyboards: ["layout", "switch", "trigger", "connect"],
  Headsets: ["battery", "connect", "audio"],
  Controllers: ["connect", "battery"],
  "Consoles & handhelds": ["storage", "refresh", "panel"],
  "PC hardware": ["gpu", "ram", "storage", "refresh", "panel"],
  "Streaming & audio": ["connect", "audio"]
};
function highlightsOf(product) {
  const text = specText(product);
  if (!text) return [];
  const order = HL_ORDER[product.category] || Object.keys(HL);
  const out = [];
  for (const key of order) {
    const value = HL[key](text);
    if (value && !out.includes(value)) out.push(value);
    if (out.length === 3) break;
  }
  return out;
}
function factsMarkup(product) {
  const list = highlightsOf(product);
  return list.length ? `<span class="tm-facts">${list.map(item => `<span dir="auto">${escapeHtml(item)}</span>`).join("")}</span>` : "";
}

const SINGULAR_TYPE = { Mice: "mouse", Keyboards: "keyboard", Headsets: "headset", Controllers: "controller", "Consoles & handhelds": "console or handheld", "PC hardware": "PC hardware", "Streaming & audio": "streaming and audio gear" };
function typeLine(product) {
  const noun = SINGULAR_TYPE[product.category] || String(product.category).toLowerCase();
  const plain = noun.charAt(0).toUpperCase() + noun.slice(1);
  return isWireless(product) && !/hardware|gear|console/.test(noun) ? `Wireless ${noun}` : plain;
}
function cardMarkup(product) {
  const name = escapeHtml(product.name);
  const brand = escapeHtml(brandLabel(product.brand));
  const full = escapeHtml(fullProductName(product));
  const kind = escapeHtml(product.category);
  const productId = escapeHtml(product.id);
  const saved = watchlist.has(product.id);
  const compared = compareIds.includes(product.id);
  const icon = categoryIcon(product.category);
  const tier = product.verdict && product.verdict.tier ? escapeHtml(product.verdict.tier) : "";
  const media = product.imageUrl
    ? `<img class="tm-photo" src="${escapeHtml(product.imageUrl)}" alt="${full}" loading="lazy" decoding="async"><span class="tm-icon" aria-hidden="true" hidden>${icon}</span>`
    : `<span class="tm-icon" aria-hidden="true">${icon}</span>`;
  return `<article class="tm-item" data-kind="${kind}">
    <button class="tm-open" type="button" data-product-id="${productId}" aria-label="${full}: see where to buy">
      <span class="tm-tile">${media}</span>
      <span class="tm-body"><span class="tm-brand">${brand}${tier ? ` \u00b7 ${tier}` : ""}</span><span class="tm-name" dir="auto">${name}</span>${product.summary ? `<span class="tm-summary" dir="auto">${escapeHtml(product.summary)}</span>` : ""}${product.verdict && product.verdict.downside ? `<span class="tm-catch"><b>Catch</b><bdi>${escapeHtml(product.verdict.downside)}</bdi></span>` : ""}${factsMarkup(product)}</span>
    </button>
    <div class="tm-item-tools">
      <button class="tm-heart${saved ? " saved" : ""}" type="button" data-watch-id="${productId}" aria-pressed="${saved}" aria-label="${saved ? "Remove" : "Save"} ${name} ${saved ? "from" : "to"} your saved list">${HEART_ICON}</button>
      <label class="tm-compare-check"><input type="checkbox" data-compare-id="${productId}"${compared ? " checked" : ""}><span class="cmp-box" aria-hidden="true"></span><span>Compare<span class="sr-only"> ${brand} ${name}</span></span></label>
    </div>
  </article>`;
}

function getAdditionalProductPhotos(product) {
  if (productPhotoCache.has(product.id)) return productPhotoCache.get(product.id);
  const photosPromise = (async () => {
    const primaryUrl = product.imageUrl ? product.imageUrl.split("?")[0].replace(/\/+$/, "") : "";
    const additionalPhotos = [];
    if (/corsair/i.test(product.brand) && product.imageUrl) {
      const corsairImage = product.imageUrl.match(/^(.*_)(\d{2})(\.[a-z0-9]+)(\?.*)?$/i);
      if (corsairImage) {
        const candidates = Array.from({ length: 9 }, (_, index) => {
          const number = String(index + 2).padStart(2, "0");
          return {
            title: `${product.name} photo ${number}`,
            imageUrl: `${corsairImage[1].replace("w_1200", "w_800")}${number}${corsairImage[3]}${corsairImage[4] || ""}`,
            sourceUrl: product.imageSource,
            credit: "Official Corsair product photo"
          };
        });
        const checkedPhotos = await Promise.all(candidates.map(photo => new Promise(resolve => {
          const image = new Image();
          image.onload = () => resolve(photo);
          image.onerror = () => resolve(null);
          image.src = photo.imageUrl;
        })));
        additionalPhotos.push(...checkedPhotos.filter(Boolean).slice(0, 3));
      }
    }
    if (additionalPhotos.length >= 3) return additionalPhotos;

    const url = new URL("https://commons.wikimedia.org/w/api.php");
    url.search = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrsearch: `${product.brand} ${product.name}`,
      gsrnamespace: "6",
      gsrlimit: "12",
      prop: "imageinfo",
      iiprop: "url",
      iiurlwidth: "500",
      format: "json",
      origin: "*"
    }).toString();
    let commonsPhotos = [];
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Wikimedia Commons returned HTTP ${response.status}.`);
      const payload = await response.json();
      const pages = payload && typeof payload === "object" && payload.query && payload.query.pages
        ? Object.values(payload.query.pages)
        : [];
      const productTerms = `${product.brand} ${product.name}`.toLowerCase().match(/[a-z0-9]+/g) || [];
      const distinctiveTerms = productTerms.filter(term => term.length > 2
        && !["gaming", "wireless", "mechanical", "official", "product", "edition", "model", "corsair"].includes(term));
      commonsPhotos = pages
        .map(page => {
          const image = page.imageinfo?.[0];
          if (!image || typeof image.thumburl !== "string" || typeof image.descriptionurl !== "string") return null;
          return {
            title: typeof page.title === "string" ? page.title.replace(/^File:/, "") : product.name,
            imageUrl: image.thumburl,
            sourceUrl: image.descriptionurl,
            credit: "Wikimedia Commons · author and license"
          };
        })
        .filter(photo => photo
          && photo.imageUrl.split("?")[0].replace(/\/+$/, "") !== primaryUrl
          && !additionalPhotos.some(item => item.imageUrl.split("?")[0] === photo.imageUrl.split("?")[0])
          && distinctiveTerms.some(term => photo.title.toLowerCase().includes(term)))
        .filter((photo, index, photos) => photos.findIndex(item => item.imageUrl === photo.imageUrl) === index);
    } catch (error) {
      console.error(`Could not search Wikimedia Commons for "${product.id}".`, error);
    }
    return [...additionalPhotos, ...commonsPhotos].slice(0, 5);
  })();
  const cachedPromise = photosPromise.catch(error => {
    productPhotoCache.delete(product.id);
    throw error;
  });
  productPhotoCache.set(product.id, cachedPromise);
  return cachedPromise;
}

function renderAdditionalProductPhotos(product) {
  const status = dialogContent.querySelector("#photo-gallery-status");
  const thumbnails = dialogContent.querySelector("#photo-gallery-thumbnails");
  const gallery = dialogContent.querySelector("#product-photo-gallery");
  if (!status || !thumbnails || !gallery) return;
  getAdditionalProductPhotos(product)
    .then(photos => {
      const detail = dialogContent.querySelector(".detail-content");
      if (!detail || detail.dataset.productId !== product.id) return;
      if (!photos.length) {
        stopGallerySlideshow();
        thumbnails.hidden = true;
        const slideshowButton = dialogContent.querySelector("#gallery-slideshow-toggle");
        if (slideshowButton) slideshowButton.disabled = true;
        status.innerHTML = product.imageSource
          ? `<a href="${escapeHtml(product.imageSource)}" target="_blank" rel="noopener noreferrer">More photos on the maker's page ↗</a>`
          : "";
        return;
      }
      const allPhotos = [{
        title: `${product.brand} ${product.name}`,
        imageUrl: product.imageUrl || "",
        sourceUrl: product.imageSource || product.productSource || "https://commons.wikimedia.org/",
        credit: product.imageCreator || "Product photo"
      }, ...photos];
      const defaultIndex = /corsair/i.test(product.brand) && photos.length ? 1 : 0;
      thumbnails.innerHTML = allPhotos.map((photo, index) => {
        const title = escapeHtml(photo.title);
        const imageUrl = escapeHtml(photo.imageUrl);
        const sourceUrl = escapeHtml(photo.sourceUrl);
        const credit = escapeHtml(photo.credit || "Photo source");
        return `<div class="photo-thumb-item">
          <button class="photo-thumb${index === defaultIndex ? " selected" : ""}" type="button" data-gallery-index="${index}" data-photo-url="${imageUrl}" data-photo-title="${title}" data-photo-credit="${credit}" data-photo-source="${sourceUrl}" aria-label="Show photo ${index + 1} of ${allPhotos.length}: ${title}" aria-pressed="${index === defaultIndex}">
            <img src="${imageUrl}" alt="" loading="lazy" decoding="async">
          </button>
        </div>`;
      }).join("");
      thumbnails.hidden = false;
      gallery.dataset.selectedIndex = String(defaultIndex);
      dialogContent.querySelectorAll("[data-photo-step]").forEach(button => {
        button.disabled = false;
        button.hidden = false;
      });
      const slideshowButton = dialogContent.querySelector("#gallery-slideshow-toggle");
      if (slideshowButton) { slideshowButton.disabled = allPhotos.length < 2; slideshowButton.hidden = false; }
      const counter = dialogContent.querySelector("#photo-gallery-counter");
      if (counter) { counter.textContent = `${defaultIndex + 1} / ${allPhotos.length}`; counter.hidden = false; }
      selectProductGalleryPhoto(defaultIndex);
      status.textContent = `${allPhotos.length} photos`;
      startGallerySlideshow();
    })
    .catch(error => {
      console.error(`Could not load additional photos for "${product.id}".`, error);
      stopGallerySlideshow();
      const detail = dialogContent.querySelector(".detail-content");
      if (detail && detail.dataset.productId === product.id) {
        status.textContent = "Additional photos couldn't be loaded. The main product photo is still available above.";
      }
    });
}

function selectProductGalleryPhoto(index) {
  const gallery = dialogContent.querySelector("#product-photo-gallery");
  const buttons = [...dialogContent.querySelectorAll("[data-gallery-index]")];
  const button = buttons[index];
  if (!gallery || !button) return;
  const mainPhoto = dialogContent.querySelector("#gallery-main-photo");
  const creditLink = dialogContent.querySelector("#photo-credit-link");
  const creditLabel = dialogContent.querySelector("#photo-credit-label");
  const counter = dialogContent.querySelector("#photo-gallery-counter");
  if (!mainPhoto || !creditLink || !creditLabel || !counter) return;
  mainPhoto.src = button.dataset.photoUrl;
  mainPhoto.alt = `${button.dataset.photoTitle} product photo`;
  mainPhoto.hidden = false;
  mainPhoto.nextElementSibling.hidden = true;
  const photoSource = button.dataset.photoSource;
  if (photoSource) {
    creditLink.href = photoSource;
    creditLink.textContent = `${button.dataset.photoCredit} ↗`;
    creditLabel.textContent = "Photo source: ";
  }
  gallery.dataset.selectedIndex = String(index);
  counter.textContent = `${index + 1} / ${buttons.length}`;
  buttons.forEach((item, buttonIndex) => {
    item.setAttribute("aria-pressed", String(buttonIndex === index));
    item.classList.toggle("selected", buttonIndex === index);
  });
  if (gallerySlideshowPlaying && photoLightbox.hidden) scheduleGallerySlide();
  if (!photoLightbox.hidden) updatePhotoLightbox(button);
}

function updatePhotoLightbox(photoButton) {
  photoLightboxImage.onload = fitPhotoLightboxImage;
  photoLightboxImage.src = photoButton.dataset.photoUrl;
  photoLightboxImage.alt = `${photoButton.dataset.photoTitle} product photo`;
  photoLightboxCaption.textContent = photoButton.dataset.photoTitle;
  photoLightbox.scrollTop = 0;
  if (photoLightboxImage.complete) fitPhotoLightboxImage();
}

function fitPhotoLightboxImage() {
  const mainPhoto = dialogContent.querySelector("#gallery-main-photo");
  if (!mainPhoto || !photoLightboxImage.naturalWidth || !photoLightboxImage.naturalHeight) return;
  const photoBounds = mainPhoto.getBoundingClientRect();
  const photoStyle = getComputedStyle(mainPhoto);
  const availableWidth = photoBounds.width - parseFloat(photoStyle.paddingLeft) - parseFloat(photoStyle.paddingRight);
  const availableHeight = photoBounds.height - parseFloat(photoStyle.paddingTop) - parseFloat(photoStyle.paddingBottom);
  if (availableWidth <= 0 || availableHeight <= 0) return;
  const scale = Math.min(
    availableWidth / photoLightboxImage.naturalWidth,
    availableHeight / photoLightboxImage.naturalHeight
  );
  photoLightboxImage.style.width = `${Math.round(photoLightboxImage.naturalWidth * scale)}px`;
  photoLightboxImage.style.height = `${Math.round(photoLightboxImage.naturalHeight * scale)}px`;
  updatePhotoLightboxScrollButton();
}

function updatePhotoLightboxScrollButton() {
  const hasMoreBelow = photoLightbox.scrollTop + photoLightbox.clientHeight < photoLightbox.scrollHeight - 2;
  photoLightboxScroll.hidden = !hasMoreBelow;
}

function openPhotoLightbox() {
  const gallery = dialogContent.querySelector("#product-photo-gallery");
  const selectedPhoto = gallery?.querySelector(`[data-gallery-index="${gallery.dataset.selectedIndex}"]`)
    || dialogContent.querySelector("#gallery-main-photo");
  if (!selectedPhoto) return;
  window.clearTimeout(gallerySlideTimer);
  const hasMultiplePhotos = dialogContent.querySelectorAll("[data-gallery-index]").length > 1;
  photoLightbox.querySelectorAll("[data-lightbox-step]").forEach(button => {
    button.disabled = !hasMultiplePhotos;
  });
  if (selectedPhoto.dataset.photoUrl) {
    updatePhotoLightbox(selectedPhoto);
  } else {
    photoLightboxImage.onload = fitPhotoLightboxImage;
    photoLightboxImage.src = selectedPhoto.currentSrc || selectedPhoto.src;
    photoLightboxImage.alt = selectedPhoto.alt;
    photoLightboxCaption.textContent = selectedPhoto.alt;
    if (photoLightboxImage.complete) fitPhotoLightboxImage();
  }
  photoLightbox.hidden = false;
  photoLightbox.setAttribute("aria-hidden", "false");
  photoLightbox.classList.add("visible");
  window.requestAnimationFrame(() => {
    fitPhotoLightboxImage();
    updatePhotoLightboxScrollButton();
  });
  document.querySelector("#photo-lightbox-close").focus();
}

function closePhotoLightbox() {
  if (photoLightbox.hidden) return;
  photoLightbox.hidden = true;
  photoLightbox.setAttribute("aria-hidden", "true");
  photoLightbox.classList.remove("visible");
  const selectedPhoto = dialogContent.querySelector(`[data-gallery-index="${dialogContent.querySelector("#product-photo-gallery")?.dataset.selectedIndex}"]`)
    || dialogContent.querySelector("#gallery-main-photo");
  selectedPhoto?.focus();
  if (gallerySlideshowPlaying) scheduleGallerySlide();
}

function updateGallerySlideshowButton() {
  const button = dialogContent.querySelector("#gallery-slideshow-toggle");
  if (!button) return;
  button.setAttribute("aria-pressed", String(gallerySlideshowPlaying));
  button.setAttribute("aria-label", gallerySlideshowPlaying ? "Pause photo slideshow" : "Play photo slideshow");
  button.textContent = gallerySlideshowPlaying ? "Ⅱ" : "▶";
}

function scheduleGallerySlide() {
  window.clearTimeout(gallerySlideTimer);
  if (!gallerySlideshowPlaying || !dialog.classList.contains("visible") || !photoLightbox.hidden || document.hidden) return;
  gallerySlideTimer = window.setTimeout(() => {
    const buttons = dialogContent.querySelectorAll("[data-gallery-index]");
    if (buttons.length < 2) {
      stopGallerySlideshow();
      return;
    }
    const gallery = dialogContent.querySelector("#product-photo-gallery");
    const currentIndex = Number(gallery.dataset.selectedIndex);
    selectProductGalleryPhoto((currentIndex + 1) % buttons.length);
  }, gallerySlideInterval);
}

function startGallerySlideshow() {
  window.clearTimeout(gallerySlideTimer);
  const buttons = dialogContent.querySelectorAll("[data-gallery-index]");
  if (buttons.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    gallerySlideshowPlaying = false;
    updateGallerySlideshowButton();
    return;
  }
  gallerySlideshowPlaying = true;
  updateGallerySlideshowButton();
  scheduleGallerySlide();
}

function stopGallerySlideshow() {
  gallerySlideshowPlaying = false;
  window.clearTimeout(gallerySlideTimer);
  updateGallerySlideshowButton();
}

function renderWatchlistPanel() {
  updateSavedCount();
  updateShareButton();
}

function resetClearSaved() {
  window.clearTimeout(clearSavedTimer);
  clearSavedButton.classList.remove("confirming");
  clearSavedButton.textContent = "Clear saved list";
}

function updateShareButton() {
  const show = savedOnly() && watchlist.size > 0;
  shareListButton.hidden = !show;
  clearSavedButton.hidden = !show;
  if (!show) resetClearSaved();
}

function updateSharedUi() {
  updateShareButton();
  sharedBanner.hidden = !sharedIds;
  if (sharedIds) document.querySelector("#shared-text").textContent = `Shared list: ${sharedIds.length} ${sharedIds.length === 1 ? "product" : "products"}`;
}

let brandsExpanded = false;
function checkMarkup(group, value, label, count, on) {
  return `<label class="tm-check"><input type="checkbox" data-filter="${group}" value="${escapeHtml(value)}"${on ? " checked" : ""}${count === 0 && !on ? " disabled" : ""}><span>${escapeHtml(label)}</span><span class="n">${count}</span></label>`;
}
function renderFilterPanel() {
  const typeCounts = new Map();
  searchableProducts(catalogProducts, { ignoreCat: true }).forEach(product => typeCounts.set(product.category, (typeCounts.get(product.category) || 0) + 1));
  filterTypeEl.innerHTML = categories.filter(category => category !== "All products").map(category => checkMarkup("cat", category, category, typeCounts.get(category) || 0, selCats.has(category))).join("");
  const brandCounts = new Map();
  searchableProducts(catalogProducts, { ignoreBrand: true }).forEach(product => { const name = brandLabel(product.brand); brandCounts.set(name, (brandCounts.get(name) || 0) + 1); });
  selBrands.forEach(name => { if (!brandCounts.has(name)) brandCounts.set(name, 0); });
  const brandNames = [...brandCounts.keys()].sort((a, b) => a.localeCompare(b));
  const top = new Set([...brandNames].sort((a, b) => brandCounts.get(b) - brandCounts.get(a) || a.localeCompare(b)).slice(0, 6));
  const shown = brandsExpanded ? brandNames : brandNames.filter(name => top.has(name) || selBrands.has(name));
  filterBrandEl.innerHTML = shown.map(name => checkMarkup("brand", name, name, brandCounts.get(name), selBrands.has(name))).join("")
    + (brandNames.length > shown.length || brandsExpanded ? `<button type="button" class="tm-brand-more" data-brand-more aria-expanded="${brandsExpanded}">${brandsExpanded ? "Show fewer brands" : `Show all ${brandNames.length} brands`}</button>` : "");
  const connBase = searchableProducts(catalogProducts, { ignoreConn: true });
  filterConnEl.innerHTML = checkMarkup("conn", "wireless", "Wireless", connBase.filter(isWireless).length, wirelessOnly) + checkMarkup("conn", "wired", "Wired", connBase.filter(isWired).length, wiredOnly);
  const tierBase = searchableProducts(catalogProducts, { ignoreTier: true });
  filterTierEl.innerHTML = TIER_NAMES.map(name => checkMarkup("tier", name, name, tierBase.filter(product => tierOf(product) === name).length, selTiers.has(name))).join("");
}

function renderActiveFilters() {
  const chips = [];
  const query = searchInput.value.trim();
  if (query) chips.push(["query", "", `Search: “${query}”`]);
  selBrands.forEach(name => chips.push(["brand", name, name]));
  if (wirelessOnly) chips.push(["conn", "wireless", "Wireless"]);
  if (wiredOnly) chips.push(["conn", "wired", "Wired"]);
  selTiers.forEach(name => chips.push(["tier", name, name]));
  if (selCats.size > 1) selCats.forEach(name => chips.push(["cat", name, name]));
  if (savedOnly()) chips.push(["saved", "", "Saved only"]);
  const html = chips.map(([kind, value, label]) => `<button type="button" class="tm-chip" data-clear="${kind}" data-value="${escapeHtml(value)}" aria-label="Remove filter: ${escapeHtml(label)}">${escapeHtml(label)} <span aria-hidden="true">×</span></button>`);
  if (chips.length > 1) html.push(`<button type="button" class="tm-link" data-clear="all">Clear all</button>`);
  activeFiltersEl.innerHTML = html.join("");
}


const CATEGORY_HINTS = [
  [/mouse|mice/i, "Mice"], [/keyboard|keypad/i, "Keyboards"], [/headset|headphone|earbud/i, "Headsets"],
  [/controller|gamepad|joystick/i, "Controllers"], [/console|handheld|\bvr\b|playstation|xbox|switch/i, "Consoles & handhelds"],
  [/capture|webcam|camera|microphone|\bmic\b|speaker|soundbar|stream/i, "Streaming & audio"], [/monitor|gpu|graphics|\bpc\b|desktop|laptop/i, "PC hardware"]
];

function mailtoLink(subject, body) {
  const address = TIM.contact || "";
  return address ? `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` : "";
}

function renderEmptyState(visibleCount) {
  emptyState.hidden = visibleCount !== 0;
  if (visibleCount !== 0) { emptyState.innerHTML = ""; return; }
  const query = searchInput.value.trim();
  const otherFilters = filtersActive() || savedOnly();
  const button = (action, label, primary) => `<button type="button" class="${primary ? "tm-primary" : "tm-btn"} tm-empty-btn" data-empty-action="${escapeHtml(action)}">${escapeHtml(label)}</button>`;
  if (savedOnly() && !watchlist.size) {
    emptyState.innerHTML = `<p class="tm-empty-title">Nothing saved yet.</p><p>Tap the heart on any product to save it here.</p><div class="tm-empty-actions">${button("clear-saved-filter", "Browse all gear", true)}</div>`;
    return;
  }
  const actions = [];
  let title, body = "";
  const terms = searchTerms(query);
  const existsElsewhere = query && catalogProducts.some(product => matchesTerms(product, terms));
  if (query && existsElsewhere) {
    title = `No results for “${escapeHtml(query)}” with these filters.`;
    body = "<p>The search does match other products in the catalog.</p>";
    actions.push(button("clear-filters", "Clear filters, keep search", true));
    actions.push(button("clear-query", "Clear search"));
  } else if (query) {
    const suggestion = didYouMean(query);
    title = suggestion ? `No results for “${escapeHtml(query)}”. Did you mean “${escapeHtml(suggestion)}”?` : `We don't have “${escapeHtml(query)}” yet.`;
    if (suggestion) actions.push(button(`query:${suggestion}`, `Search “${suggestion}”`, true));
    const brands = new Map();
    catalogProducts.forEach(product => brands.set(brandLabel(product.brand), (brands.get(brandLabel(product.brand)) || 0) + 1));
    const covered = [...brands.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
    body = `<p>It may be spelled differently, or it isn't in the catalog yet. We cover ${escapeHtml(covered.slice(0, -1).join(", "))} and ${escapeHtml(covered[covered.length - 1])} so far.</p>`;
    const hint = CATEGORY_HINTS.find(([pattern]) => pattern.test(query));
    if (suggestion) {
      actions.push(button("clear-query", "Browse all gear"));
    } else if (hint && catalogProducts.some(product => product.category === hint[1])) {
      const count = catalogProducts.filter(product => product.category === hint[1]).length;
      actions.push(button(`category:${hint[1]}`, `Browse ${hint[1].toLowerCase()} (${count})`, true));
    } else {
      actions.push(button("clear-query", "Browse all gear", true));
    }
    if (!suggestion && !(hint && catalogProducts.some(product => product.category === hint[1]))) {
      const picks = [...catalogProducts].sort((a, b) => featuredScore(b) - featuredScore(a)).slice(0, 3);
      body += `<p>Popular picks to start with:</p>`;
      picks.forEach(product => actions.push(button(`product:${product.id}`, product.name)));
    }
    const suggest = mailtoLink("Tech It More: please add a product", `I searched for "${query}" and didn't find it. Please consider adding it.`);
    if (suggest) actions.push(`<a class="tm-btn tm-empty-btn" href="${escapeHtml(suggest)}">Suggest “${escapeHtml(query.slice(0, 40))}”</a>`);
    if (otherFilters) actions.push(button("clear-filters", "Clear filters, keep search"));
  } else if (selTiers.size && searchableProducts(catalogProducts, { ignoreTier: true }).length) {
    const tierLabel = [...selTiers].join(" or ").toLowerCase();
    const others = searchableProducts(catalogProducts, { ignoreTier: true }).length;
    const what = selCats.size === 1 ? [...selCats][0].toLowerCase() : "products";
    title = `No ${tierLabel} ${escapeHtml(what)} yet.`;
    body = `<p>${others} matching ${others === 1 ? "product sits" : "products sit"} in other tiers.</p>`;
    actions.push(button("clear-tier", "Show all tiers", true));
    const suggest = mailtoLink(`Tech It More: ${tierLabel} pick suggestion`, `I'd like to see a ${tierLabel} ${what} pick. My suggestion: `);
    if (suggest) actions.push(`<a class="tm-btn tm-empty-btn" href="${escapeHtml(suggest)}">Suggest one</a>`);
  } else {
    title = otherFilters ? "No products match these filters." : "No products to show.";
    body = otherFilters ? "<p>Try removing a filter.</p>" : "";
    if (otherFilters) actions.push(button("clear-all", "Clear all filters", true));
  }
  emptyState.innerHTML = `<p class="tm-empty-title">${title}</p>${body}<div class="tm-empty-actions">${actions.join("")}</div>`;
}

function setTier(value) {
  selTiers.clear();
  if (TIER_NAMES.includes(value)) selTiers.add(value);
}

function clearFilter(kind, value = "") {
  const all = kind === "all";
  if (kind === "query" || all) searchInput.value = "";
  if (kind === "cat" || all) { if (value && !all) selCats.delete(value); else selCats.clear(); }
  if (kind === "brand" || all) { if (value && !all) selBrands.delete(value); else selBrands.clear(); }
  if (kind === "conn" || all) {
    if (all || !value) { wirelessOnly = false; wiredOnly = false; }
    else if (value === "wireless") wirelessOnly = false;
    else wiredOnly = false;
  }
  if (kind === "tier" || all) { if (value && !all) selTiers.delete(value); else selTiers.clear(); }
  if (kind === "saved" || all) setWatchlistFilter(false);
  updateSearchState();
  renderCategories();
  renderCatalog();
}

function miniMedia(product) {
  const icon = categoryIcon(product.category);
  if (!product.imageUrl) return icon;
  return `<img class="tm-mini-photo" src="${escapeHtml(product.imageUrl)}" alt="" loading="lazy" decoding="async"><span hidden>${icon}</span>`;
}

function renderRecent() {
  const home = !searchInput.value.trim() && !filtersActive() && !savedOnly() && !sharedIds;
  const items = recentIds.map(id => catalogProducts.find(product => product.id === id)).filter(Boolean);
  recentRow.hidden = !(home && items.length);
  if (recentRow.hidden) return;
  recentRow.innerHTML = `<div class="tm-recent-head"><h3>Recently viewed</h3><div class="tm-recent-tools"><button type="button" class="tm-recent-arrow" data-recent-scroll="-1" aria-label="Scroll left"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button><button type="button" class="tm-recent-arrow" data-recent-scroll="1" aria-label="Scroll right"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button><button type="button" class="tm-link" data-clear-recent>Clear</button></div></div>
    <div class="tm-recent-list">${items.map(product => `<button type="button" class="tm-mini" data-kind="${escapeHtml(product.category)}" data-product-id="${escapeHtml(product.id)}"><span class="tm-mini-icon">${miniMedia(product)}</span><span><strong dir="auto">${escapeHtml(product.name)}</strong><small>${escapeHtml(brandLabel(product.brand))}</small></span></button>`).join("")}</div>`;
  requestAnimationFrame(updateRecentArrows);
}

function updateRecentArrows() {
  const list = recentRow.querySelector(".tm-recent-list");
  if (!list) return;
  const max = list.scrollWidth - list.clientWidth;
  recentRow.querySelectorAll(".tm-recent-arrow").forEach(button => { button.hidden = max < 2; });
  const prev = recentRow.querySelector('[data-recent-scroll="-1"]');
  const next = recentRow.querySelector('[data-recent-scroll="1"]');
  if (prev) prev.disabled = list.scrollLeft < 2;
  if (next) next.disabled = list.scrollLeft > max - 2;
}
window.addEventListener("resize", updateRecentArrows);
recentRow.addEventListener("scroll", updateRecentArrows, true);

function rememberRecent(productId) {
  recentIds = [productId, ...recentIds.filter(id => id !== productId)].slice(0, 8);
  Promise.resolve(saveSetting("recent", recentIds)).catch(() => {});
  renderRecent();
}

function syncUrl() {
  const params = new URLSearchParams();
  const query = searchInput.value.trim();
  if (query) params.set("q", query);
  selCats.forEach(name => params.append("cat", name));
  selBrands.forEach(name => params.append("brand", name));
  if (wirelessOnly) params.set("wireless", "1");
  if (wiredOnly) params.set("wired", "1");
  selTiers.forEach(name => params.append("tier", name));
  if (sortSelect.value !== "popular") params.set("sort", sortSelect.value);
  if (sharedIds) params.set("list", sharedIds.join(","));
  const search = params.toString();
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`);
}

function readUrlState() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("q")) searchInput.value = params.get("q");
  params.getAll("cat").forEach(value => { const name = categories.find(item => item.toLowerCase() === value.toLowerCase()); if (name && name !== "All products") selCats.add(name); });
  params.getAll("brand").forEach(name => { if (name) selBrands.add(name); });
  if (params.get("wireless") === "1") wirelessOnly = true;
  if (params.get("wired") === "1") wiredOnly = true;
  params.getAll("tier").forEach(name => { if (TIER_NAMES.includes(name)) selTiers.add(name); });
  if ([...sortSelect.options].some(option => option.value === params.get("sort"))) sortSelect.value = params.get("sort");
  if (params.get("list")) {
    const ids = params.get("list").split(",").filter(id => catalogProducts.some(product => product.id === id));
    sharedIds = ids.length ? ids : null;
  }
  updateSearchState();
}

function closeSuggestions() {
  suggestionItems = [];
  suggestionIndex = -1;
  suggestionsBox.hidden = true;
  suggestionsBox.innerHTML = "";
  searchInput.setAttribute("aria-expanded", "false");
  searchInput.removeAttribute("aria-activedescendant");
}

/* Phones: tapping an empty search box offers shortcuts, so finding gear takes taps instead of typing. */
function renderQuickStart() {
  if (!window.matchMedia("(max-width: 760px)").matches) return closeSuggestions();
  const cats = categories.filter(category => category !== "All products");
  const brandCounts = new Map();
  catalogProducts.forEach(product => { const name = brandLabel(product.brand); brandCounts.set(name, (brandCounts.get(name) || 0) + 1); });
  const topBrands = [...brandCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(entry => entry[0]);
  const recent = recentIds.map(id => catalogProducts.find(product => product.id === id)).filter(Boolean).slice(0, 3);
  suggestionItems = [];
  suggestionIndex = -1;
  suggestionsBox.setAttribute("role", "group");
  suggestionsBox.innerHTML =
    `<p class="tm-suggest-head">Jump to a category</p><div class="tm-suggest-chips">${cats.map(category => `<button type="button" class="tm-sq" data-suggest-category="${escapeHtml(category)}"><span class="tm-sq-icon" aria-hidden="true">${categoryIcon(category)}</span>${escapeHtml(category === "Consoles & handhelds" ? "Consoles" : category)}</button>`).join("")}</div>` +
    `<p class="tm-suggest-head">Popular brands</p><div class="tm-suggest-chips">${topBrands.map(name => `<button type="button" class="tm-sq" data-suggest-query="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join("")}</div>` +
    (recent.length ? `<p class="tm-suggest-head">Recently viewed</p>${recent.map(product => `<button type="button" class="tm-suggest" data-kind="${escapeHtml(product.category)}" data-suggest-id="${escapeHtml(product.id)}"><span class="tm-suggest-icon">${miniMedia(product)}</span><span><strong dir="auto">${escapeHtml(product.name)}</strong><small>${escapeHtml(brandLabel(product.brand))} · ${escapeHtml(product.category)}</small></span></button>`).join("")}` : "");
  suggestionsBox.hidden = false;
  searchInput.setAttribute("aria-expanded", "true");
}

function renderSuggestions() {
  const text = searchInput.value.trim();
  if (text.length === 0 && document.activeElement === searchInput) return renderQuickStart();
  if (text.length < 2) return closeSuggestions();
  suggestionsBox.setAttribute("role", "listbox");
  const matches = catalogProducts.filter(product => (!selCats.size || selCats.has(product.category)) && (!selBrands.size || selBrands.has(brandLabel(product.brand))) && matchesTerms(product, text.toLocaleLowerCase().split(/\s+/)));
  suggestionItems = matches.slice(0, 6);
  suggestionIndex = -1;
  if (!suggestionItems.length) return closeSuggestions();
  suggestionsBox.innerHTML = suggestionItems.map((product, index) => `<button type="button" role="option" id="suggest-${index}" aria-selected="false" class="tm-suggest" data-kind="${escapeHtml(product.category)}" data-suggest-id="${escapeHtml(product.id)}"><span class="tm-suggest-icon">${miniMedia(product)}</span><span><strong dir="auto">${escapeHtml(product.name)}</strong><small>${escapeHtml(brandLabel(product.brand))} · ${escapeHtml(product.category)}</small></span></button>`).join("")
    + (matches.length > suggestionItems.length ? `<p class="tm-suggest-foot">${matches.length - suggestionItems.length} more in the results below</p>` : "");
  suggestionsBox.hidden = false;
  searchInput.setAttribute("aria-expanded", "true");
}

function moveSuggestion(delta) {
  if (!suggestionItems.length) return;
  suggestionIndex = (suggestionIndex + delta + suggestionItems.length) % suggestionItems.length;
  suggestionsBox.querySelectorAll(".tm-suggest").forEach((item, index) => {
    item.classList.toggle("active", index === suggestionIndex);
    item.setAttribute("aria-selected", String(index === suggestionIndex));
  });
  searchInput.setAttribute("aria-activedescendant", `suggest-${suggestionIndex}`);
}

function renderCatalog(append = false) {
  if (!append) renderFilterPanel();
  const visible = searchableProducts(catalogProducts);
  const alreadyRendered = append ? grid.children.length : 0;
  if (!append) grid.innerHTML = "";
  grid.insertAdjacentHTML("beforeend", visible.slice(alreadyRendered, alreadyRendered + catalogPageSize()).map(cardMarkup).join(""));
  if (!append) {
    /* the first row is above the fold: load it right away instead of lazily */
    grid.querySelectorAll(".tm-photo").forEach((img, index) => {
      if (index < 4) { img.loading = "eager"; img.setAttribute("fetchpriority", "high"); }
    });
  }
  const rendered = Math.min(visible.length, alreadyRendered + catalogPageSize());
  resultsCount.textContent = `${visible.length} ${visible.length === 1 ? "product" : "products"}`;
  const applyButton = document.querySelector("#filters-apply");
  if (applyButton) applyButton.textContent = `Show ${visible.length} ${visible.length === 1 ? "product" : "products"}`;
  catalogTitle.textContent = sharedIds ? "Shared list" : selCats.size === 1 ? [...selCats][0] : "All gear";
  renderEmptyState(visible.length);
  if (!append) renderTypeHint(visible);
  loadMoreButton.hidden = rendered >= visible.length;
  if (!loadMoreButton.hidden) {
    const remaining = visible.length - rendered;
    loadMoreButton.textContent = `Show ${Math.min(catalogPageSize(), remaining)} more products`;
  }
  if (!append) {
    renderActiveFilters();
    renderRecent();
    updateSharedUi();
    syncUrl();
    updateSearchingState();
  }
}

/* Filters button shows how many filters are on; on phones the hero steps aside once you start searching. */
function activeFilterCount() {
  return selCats.size + selBrands.size + (wirelessOnly ? 1 : 0) + (wiredOnly ? 1 : 0) + selTiers.size + (savedOnly() ? 1 : 0);
}
function updateSearchingState() {
  if (filtersBadge) {
    const count = selBrands.size + selTiers.size + (wirelessOnly ? 1 : 0) + (wiredOnly ? 1 : 0);
    filtersBadge.hidden = count === 0;
    filtersBadge.textContent = String(count);
  }
  const searching = Boolean(searchInput.value.trim()) || activeFilterCount() > 0 || Boolean(sharedIds);
  const was = document.body.classList.contains("tm-searching");
  document.body.classList.toggle("tm-searching", searching);
  if (searching && !was && window.matchMedia("(max-width: 760px)").matches) {
    window.requestAnimationFrame(() => scrollToCatalog(true));
  }
}

function renderCategories() {
  if (!categoryRail) return;
  const keep = categoryRail.scrollLeft;
  const only = selCats.size === 1 ? [...selCats][0] : null;
  categoryRail.innerHTML = categories.map(category => {
    const selected = category === "All products" ? selCats.size === 0 : category === only;
    const label = escapeHtml(category);
    const shown = category === "All products" ? "All" : category === "Consoles & handhelds" ? "Consoles" : category === "Streaming & audio" ? "Streaming" : category === "PC hardware" ? "PC" : label;
    return `<button type="button" class="tm-rc${selected ? " selected" : ""}" aria-pressed="${selected}" data-category="${label}">${shown}</button>`;
  }).join("");
  categoryRail.scrollLeft = keep;
  const selectedChip = categoryRail.querySelector(".selected");
  if (selectedChip && categoryRail.scrollWidth > categoryRail.clientWidth) {
    const left = selectedChip.offsetLeft, right = left + selectedChip.offsetWidth;
    if (left < categoryRail.scrollLeft + 12) categoryRail.scrollLeft = Math.max(0, left - 12);
    else if (right > categoryRail.scrollLeft + categoryRail.clientWidth - 12) categoryRail.scrollLeft = right - categoryRail.clientWidth + 12;
  }
}

/* Store region: US stores come from stores.json; UK, Canada and Europe from data/regions.json. */
const REGIONS = TIM.regions || { US: { label: "United States", short: "US" } };
const regionCodes = Object.keys(REGIONS);
function regionStores() { return (REGIONS[region] && REGIONS[region].stores) || {}; }
function storeConfig(name) { return TIM.stores[name] || regionStores()[name]; }
function storesForProduct(product) {
  if (region === "US" || !REGIONS[region] || !REGIONS[region].byCategory) return product.retailerSearchStores || [];
  return REGIONS[region].byCategory[product.category] || [];
}
const STORE_HINTS = {
  Amazon: "Wide selection", "Best Buy": "Local pickup", Newegg: "PC specialist", "Micro Center": "In-store pickup",
  Walmart: "Everyday retailer", Target: "Everyday retailer", GameStop: "Trade-ins", eBay: "Used & open-box"
};
const storeHint = name => STORE_HINTS[name] || (regionStores()[name] && regionStores()[name].hint) || "Official store";
function retailerSearchUrl(store, productName) {
  const config = storeConfig(store);
  if (!config) return "#";
  const url = new URL(config.url);
  url.searchParams.set(config.param || "q", productName);
  return url.href;
}

function offerRowsMarkup(product) {
  return storesForProduct(product)
    .slice().sort((a, b) => (STORE_HINTS[a] ? 1 : 0) - (STORE_HINTS[b] ? 1 : 0))
    .filter((storeName, index, stores) => storeConfig(storeName) && stores.indexOf(storeName) === index)
    .map(storeName => {
      const store = escapeHtml(storeName);
      return `<a class="store-gateway-link" href="${escapeHtml(retailerSearchUrl(storeName, fullProductName(product)))}" target="_blank" rel="noopener noreferrer">
          <span class="store-icon" aria-hidden="true"><img src="stores/${escapeHtml(storeName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))}.svg" alt="" width="34" height="34" loading="lazy" decoding="async"></span>
          <span>${store}</span>
          <span class="store-hint">${escapeHtml(storeHint(storeName))} ↗</span>
        </a>`;
    }).join("") || `<p class="gateway-disclosure">No product-specific retailer searches are listed for this item yet.</p>`;
}
function gatewayNote() {
  return `You pick the exact model and seller. Tech It More doesn't quote prices.${region === "US" ? "" : " Official brand stores are US-only here, so regional retailers are shown."}`;
}
function regionSwitchMarkup() {
  if (regionCodes.length < 2) return "";
  return `<div class="tm-region" role="group" aria-label="Store region">${regionCodes.map(code => `<button type="button" data-region="${escapeHtml(code)}" aria-pressed="${code === region}" aria-label="${escapeHtml(REGIONS[code].label)}" title="${escapeHtml(REGIONS[code].label)}">${escapeHtml(REGIONS[code].short)}</button>`).join("")}</div>`;
}
function setRegion(code) {
  if (!REGIONS[code] || code === region) return;
  region = code;
  Promise.resolve(saveSetting("region", code)).catch(() => {});
  const id = dialogContent.querySelector(".detail-content")?.dataset.productId;
  const product = catalogProducts.find(item => item.id === id);
  if (!product) return;
  const list = dialogContent.querySelector(".offer-list");
  if (list) list.innerHTML = offerRowsMarkup(product);
  const note = dialogContent.querySelector("#gateway-note");
  if (note) note.textContent = gatewayNote();
  dialogContent.querySelectorAll("[data-region]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.region === code)));
}

async function openProduct(productId, { fromHistory = false } = {}) {
  const requestId = ++productDialogRequest;
  stopGallerySlideshow();
  try {
    const product = catalogProducts.find(item => item.id === productId);
    if (!product) {
      // Old or mistyped link: say so and drop it, so a reload does not repeat the error.
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
      showToast("That product is no longer in the catalog.");
      return;
    }
    if (!fromHistory && !handlingProductHistory) {
      const currentProductId = new URLSearchParams(window.location.hash.slice(1)).get("product");
      if (currentProductId !== productId) {
        const state = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
        window.history.pushState({ ...state, productDialog: true }, "", `#product=${encodeURIComponent(productId)}`);
      }
    }
    if (requestId !== productDialogRequest) return;
    const productName = escapeHtml(product.name);
    const brand = escapeHtml(product.brand);
    const category = escapeHtml(product.category);
    const specs = escapeHtml(product.specs || "Specifications are not listed yet. Check the store pages for details.");
    const icon = escapeHtml(product.icon);
    const productIdAttribute = escapeHtml(product.id);
    const artClass = product.art ? ` ${escapeHtml(product.art)}` : "";
    const photoCredit = `<p class="photo-credit"><span id="photo-credit-label">Product photo: </span><a id="photo-credit-link" href="${escapeHtml(product.imageSource || product.productSource || "https://commons.wikimedia.org/")}" target="_blank" rel="noopener noreferrer">${escapeHtml(product.imageCreator || (product.imageSource ? "manufacturer source" : "photo source"))} ↗</a>${product.productSource ? ` · <a href="${escapeHtml(product.productSource)}" target="_blank" rel="noopener noreferrer">product record ↗</a>` : ""}</p>`;
    const rows = offerRowsMarkup(product);
    const v = product.verdict || {};
    const checked = product.checked && checkedDate(product.checked);
    const brandName = escapeHtml(brandLabel(product.brand));
    const specChips = String(product.specs || "").split(/\s*·\s*/).filter(item => item && !/not listed|check the/i.test(item)).slice(0, 5).map(item => `<li>${escapeHtml(item)}</li>`).join("");
    const savedNow = watchlist.has(product.id);
    const comparedNow = compareIds.includes(product.id);
    const COMPARE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
    const fullName = escapeHtml(fullProductName(product));
    const typeText = escapeHtml(typeLine(product));
    const tagline = product.summary ? String(product.summary).replace(/\.$/, "") + "." : "";
    const rowsHtml = `<div><dt>Type</dt><dd dir="auto">${typeText}</dd></div><div><dt>Brand</dt><dd dir="auto">${brandName}</dd></div>${v.bestFor ? `<div><dt>Best for</dt><dd dir="auto">${escapeHtml(v.bestFor)}</dd></div>` : ""}${v.tier ? `<div><dt>Price tier</dt><dd>${escapeHtml(v.tier)}</dd></div>` : ""}`;
    const cap = text => String(text).charAt(0).toUpperCase() + String(text).slice(1);
    const verdictCard = (v.downside || v.skipIf)
      ? `<div class="tm-callouts">${v.downside ? `<div class="tm-callout tm-callout-catch"><strong>The catch</strong><p dir="auto">${escapeHtml(v.downside)}.</p></div>` : ""}${v.skipIf ? `<div class="tm-callout"><strong>Skip it if</strong><p dir="auto">${escapeHtml(cap(v.skipIf))}.</p></div>` : ""}</div>
        <details class="dx-before"><summary>Price tier and data check</summary><p class="dx-fine">${v.tier ? `${escapeHtml(v.tier)} is a rough price guide, not a quote. ` : ""}${checked ? `Checked ${escapeHtml(checked)} against the manufacturer's page.` : "Not yet re-checked against the manufacturer's page."}</p></details>`
      : "";
    dialogContent.innerHTML = `<div class="detail-content dx" data-product-id="${productIdAttribute}" data-kind="${category}">
      <div class="product-photo-gallery" id="product-photo-gallery" data-selected-index="0">
        <div class="detail-photo-wrap">
          <button class="photo-gallery-arrow previous" type="button" data-photo-step="-1" aria-label="Show previous product photo" disabled hidden>‹</button>
        <img class="detail-photo" id="gallery-main-photo" src="${escapeHtml(product.imageUrl || "")}" alt="${fullName} ${/\.svg(\?|$)/.test(product.imageUrl) ? "illustration" : "product photo"}" role="button" tabindex="0" aria-label="Open ${productName} photo full screen" decoding="async" ${product.imageUrl ? "" : "hidden"}>
        <div class="photo-unavailable detail-photo-unavailable"${product.imageUrl ? " hidden" : ""}><span class="product-art detail-art${artClass}" aria-hidden="true">${categoryIcon(product.category)}</span><span>Official product photo unavailable</span></div>
          <span class="photo-gallery-counter" id="photo-gallery-counter" aria-live="polite" hidden>1 / 1</span>
          <button class="photo-gallery-arrow next" type="button" data-photo-step="1" aria-label="Show next product photo" disabled hidden>›</button>
        </div>
        <div class="photo-gallery-thumbnails" id="photo-gallery-thumbnails" role="group" aria-label="Product photos" hidden></div>
        <button class="gallery-slideshow-toggle" id="gallery-slideshow-toggle" type="button" aria-pressed="false" aria-label="Play photo slideshow" disabled hidden>▶ Play</button>
        <p class="photo-gallery-status" id="photo-gallery-status" role="status"></p>
      </div>
      <div class="detail-info-column dx-info">
        <nav class="dx-crumbs" aria-label="Breadcrumb"><button type="button" data-close-dialog>Browse</button><span aria-hidden="true">/</span><span>${category}</span><span aria-hidden="true">/</span><span>${brandName}</span></nav>
        <p class="dx-eyebrow">${typeText} · ${brandName}</p>
        <h2 id="detail-name" class="dx-title" dir="auto">${fullName}</h2>
        ${tagline ? `<p class="dx-sub" dir="auto">${escapeHtml(tagline)}</p>` : ""}
        <div class="dx-actions">
          <button class="tm-primary dx-cta" type="button" data-scroll-offers>See where to buy</button>
          <button class="dx-act" type="button" data-dx-compare="${productIdAttribute}" aria-pressed="${comparedNow}" aria-label="Add ${productName} to compare">${COMPARE_ICON}<span class="label">${comparedNow ? "Added to compare" : "Add to compare"}</span></button>
          <button class="dx-act" type="button" data-dx-save="${productIdAttribute}" aria-pressed="${savedNow}" aria-label="Save ${productName} to your list">${HEART_ICON}<span class="label">${savedNow ? "Saved" : "Save"}</span></button>
        </div>
        ${verdictCard}
        <dl class="dx-rows">${rowsHtml}</dl>
        ${specChips ? `<ul class="dx-chips" aria-label="Key specs">${specChips}</ul>` : ""}
        <section class="dx-offers" aria-labelledby="offers-heading">
          <h3 class="offers-heading" id="offers-heading">Where to buy <span class="offers-notice">Opens each store's own search</span></h3>
          ${regionSwitchMarkup()}
          <div class="offer-list store-gateway-list">${rows}</div>
          <p class="gateway-disclosure" id="gateway-note">${gatewayNote()}</p>
        </section>
        ${reviewMarkup(product)}
        ${alternativesMarkup(product)}
        ${photoCredit}
        <button class="share-product" type="button" data-share-product="${product.id}">↗ Share this product</button>
      </div>
    </div>`;
    if (dialog.hidden) previouslyFocusedElement = document.activeElement;
    dialog.hidden = false;
    dialog.classList.add("visible");
    dialog.setAttribute("aria-hidden", "false");
    dialog.setAttribute("aria-labelledby", "detail-name");
    dialogBackdrop.classList.add("visible");
    document.body.style.overflow = "hidden";
    document.querySelector("#dialog-close").focus();
    renderAdditionalProductPhotos(product);
    rememberRecent(product.id);
  } catch (error) {
    if (requestId === productDialogRequest) showError("Could not open product details.", error);
  }
}

function closeDialog({ fromHistory = false } = {}) {
  productDialogRequest++;
  if (dialog.hidden) return;
  if (!fromHistory && !handlingProductHistory) {
    if (history.state?.productDialog) {
      history.back();
      return;
    }
    if (new URLSearchParams(window.location.hash.slice(1)).has("product")) {
      history.replaceState(history.state, "", `${window.location.pathname}${window.location.search}`);
    }
  }
  stopGallerySlideshow();
  closePhotoLightbox();
  dialog.hidden = true;
  dialog.classList.remove("visible");
  dialog.setAttribute("aria-hidden", "true");
  dialogBackdrop.classList.remove("visible");
  document.body.style.overflow = "";
  if (previouslyFocusedElement instanceof HTMLElement && previouslyFocusedElement.isConnected) previouslyFocusedElement.focus();
}

function showError(message, error) {
  console.error(message, error);
  showToast(message);
}

/* Copies text; if the clipboard is blocked or missing, tries the old copy command, and finally shows the text in a prompt so the visitor can always copy it by hand. Returns true when it was copied silently. */
async function copyText(text, promptLabel) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) { /* blocked: try the next way */ }
  try {
    const box = document.createElement("textarea");
    box.value = text;
    box.setAttribute("readonly", "");
    box.className = "sr-only";
    document.body.appendChild(box);
    box.select();
    const copied = document.execCommand("copy");
    box.remove();
    if (copied) return true;
  } catch (error) { /* last resort below */ }
  window.prompt(promptLabel, text);
  return false;
}
function showToast(message, action) {
  toast.textContent = "";
  const text = document.createElement("span");
  text.textContent = message;
  toast.append(text);
  toast.classList.toggle("has-action", Boolean(action));
  if (action) {
    const undo = document.createElement("button");
    undo.type = "button";
    undo.className = "toast-action";
    undo.textContent = action.label;
    undo.addEventListener("click", () => {
      window.clearTimeout(toastTimer);
      toast.classList.remove("visible");
      Promise.resolve(action.run()).catch(error => showError("Could not undo that.", error));
    }, { once: true });
    toast.append(undo);
  }
  toast.classList.add("visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("visible"), action ? 8000 : 5000);
}

function setWatchlistFilter(selected) {
  watchlistFilter.setAttribute("aria-pressed", String(selected));
  watchlistFilter.classList.toggle("selected", selected);
}

document.addEventListener("error", event => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;
  if (image.matches(".photo-thumb img")) {
    image.closest(".photo-thumb-item").hidden = true;
  } else if (image.matches(".product-photo, .tm-photo, .tm-mini-photo, #gallery-main-photo, .tm-cmp-photo img, .tm-pick-art img")) {
    image.hidden = true;
    if (image.nextElementSibling instanceof HTMLElement) image.nextElementSibling.hidden = false;
  }
}, true);

if (categoryRail) categoryRail.addEventListener("click", event => {
  const button = event.target.closest("[data-category]");
  if (!button) return;
  const chosen = button.dataset.category;
  if (chosen === "All products" || (selCats.size === 1 && selCats.has(chosen))) selCats.clear();
  else setOnlyCategory(chosen);
  renderCategories();
  renderCatalog();
  // The row stays pinned on phones: after switching type deep in the list, start the new list at its top.
  const top = document.querySelector(".tm-results-col").getBoundingClientRect().top;
  if (top < 0 && window.matchMedia("(max-width: 899px)").matches) window.scrollBy({ top: top - 58, behavior: "instant" });
});

grid.addEventListener("click", event => {
  const button = event.target.closest("[data-product-id]");
  const watchButton = event.target.closest("[data-watch-id]");
  if (watchButton) {
    event.preventDefault();
    event.stopPropagation();
    toggleWatchlist(watchButton.dataset.watchId).catch(error => showError("Could not update your watchlist.", error));
  } else if (button) {
    openProduct(button.dataset.productId);
  }
});

/* ---------- Filter drawer (small screens) ---------- */
const filterSidebar = document.querySelector("#filter-sidebar");
const filtersBackdrop = document.querySelector("#filters-backdrop");
const filtersOpen = document.querySelector("#filters-open");
function setFiltersOpen(open) {
  filterSidebar.classList.toggle("open", open);
  filtersBackdrop.hidden = !open;
  filtersOpen.setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("tm-lock", open);
  if (open) filterSidebar.querySelector("#filters-close").focus();
  else if (document.activeElement && filterSidebar.contains(document.activeElement)) filtersOpen.focus();
}
filtersOpen.addEventListener("click", () => setFiltersOpen(true));
filtersBackdrop.addEventListener("click", () => setFiltersOpen(false));
document.querySelector("#filters-close").addEventListener("click", () => setFiltersOpen(false));
document.querySelector("#filters-apply").addEventListener("click", () => { setFiltersOpen(false); scrollToCatalog(); });
window.matchMedia("(min-width: 900px)").addEventListener("change", event => { if (event.matches) setFiltersOpen(false); });
filterSidebar.addEventListener("click", event => {
  if (!event.target.closest("[data-brand-more]")) return;
  brandsExpanded = !brandsExpanded;
  renderFilterPanel();
});
filterSidebar.addEventListener("change", event => {
  const input = event.target.closest("[data-filter]");
  if (!input) return;
  const group = input.dataset.filter, value = input.value, on = input.checked;
  const flip = set => { if (on) set.add(value); else set.delete(value); };
  if (group === "cat") flip(selCats);
  else if (group === "brand") flip(selBrands);
  else if (group === "tier") flip(selTiers);
  else if (group === "conn") { if (value === "wireless") wirelessOnly = on; else wiredOnly = on; }
  renderCategories();
  renderCatalog();
  const again = filterSidebar.querySelector(`[data-filter="${group}"][value="${CSS.escape(value)}"]`);
  if (again) again.focus({ preventScroll: true });
});

/* ---------- Compare tray and side-by-side view ---------- */
const compareOpenButton = document.querySelector("#compare-open");
const compareModal = document.querySelector("#compare-modal");
const compareContent = document.querySelector("#compare-content");
function productById(id) { return products.find(item => item.id === id); }
function syncCompareChecks() {
  grid.querySelectorAll("[data-compare-id]").forEach(input => { input.checked = compareIds.includes(input.dataset.compareId); });
}
let compareRestored = false;
function persistCompare() {
  if (!compareRestored) return;
  try { window.sessionStorage.setItem(STORAGE_PREFIX + "compare", JSON.stringify(compareIds)); } catch (error) { /* session storage unavailable */ }
}
function renderCompareTray() {
  persistCompare();
  const count = compareIds.length;
  for (const badge of [document.querySelector("#compare-badge"), document.querySelector("#menu-compare-count")]) {
    if (!badge) continue;
    badge.textContent = String(count);
    if (count) badge.removeAttribute("data-zero"); else badge.setAttribute("data-zero", "");
  }
  compareOpenButton.setAttribute("aria-label", count ? `Compare ${count} selected ${count === 1 ? "product" : "products"}` : "Compare products");
  dialogContent.querySelectorAll("[data-dx-compare]").forEach(button => {
    const on = compareIds.includes(button.dataset.dxCompare);
    button.setAttribute("aria-pressed", String(on));
    const label = button.querySelector(".label");
    if (label) label.textContent = on ? "Added to compare" : "Add to compare";
  });
}
function setCompared(id, on) {
  const at = compareIds.indexOf(id);
  if (on && at === -1) {
    if (compareIds.length >= COMPARE_MAX) { showToast(`You can compare up to ${COMPARE_MAX} products at a time.`); syncCompareChecks(); return; }
    compareIds.push(id);
  } else if (!on && at !== -1) compareIds.splice(at, 1);
  syncCompareChecks();
  renderCompareTray();
}
/* Pulls one spec phrase (sensor, battery, polling) out of the listed specs, exactly as written. */
function specPart(item, pattern) {
  return String(specText(item)).split(" · ").map(part => part.trim()).find(part => pattern.test(part)) || "";
}
/* Consoles, handhelds and PC parts are not wired-or-wireless choices, so the Wireless row only appears when a peripheral is being compared. */
const PERIPHERAL_CATEGORIES = ["Mice", "Keyboards", "Headsets", "Controllers"];
function compareRows(items = []) {
  const v = item => item.verdict || {};
  const extra = [["Sensor", /sensor|dpi/i], ["Battery", /battery/i], ["Polling rate", /polling/i]]
    .filter(([, pattern]) => items.some(item => specPart(item, pattern)))
    .map(([label, pattern]) => [label, item => specPart(item, pattern) || "Not listed"]);
  return [
    ["Category", item => item.category],
    ["Price tier", item => v(item).tier || "Not rated"],
    ...(items.some(item => PERIPHERAL_CATEGORIES.includes(item.category)) ? [["Wireless", item => (isWireless(item) ? "Yes" : "No, or not listed")]] : []),
    ...extra,
    ["Best for", item => v(item).bestFor || "Not listed"],
    ["The catch", item => (v(item).downside ? `${v(item).downside}.` : "Not listed"), "tm-cmp-catch"],
    ["Skip it if", item => (v(item).skipIf ? `${v(item).skipIf}.` : "Not listed")],
    ["Key specs", item => specText(item) || "Not listed"]
  ];
}
function renderCompare() {
  const items = compareIds.map(productById).filter(Boolean);
  const head = items.map(item => {
    const brand = escapeHtml(brandLabel(item.brand));
    const photo = item.imageUrl ? `<img src="${escapeHtml(item.imageUrl)}" alt="" loading="lazy" decoding="async">` : "";
    return `<th scope="col"><span class="tm-cmp-photo">${photo}</span><span class="tm-brand">${brand}</span><span class="tm-cmp-name">${escapeHtml(item.name)}</span></th>`;
  }).join("");
  const body = compareRows(items).map(([label, get, cls]) => `<tr><th scope="row">${label}</th>${items.map(item => `<td${cls ? ` class="${cls}"` : ""}>${escapeHtml(get(item))}</td>`).join("")}</tr>`).join("");
  const foot = items.map(item => `<td><button type="button" class="tm-btn" data-compare-open="${escapeHtml(item.id)}">Where to buy</button></td>`).join("");
  compareContent.innerHTML = `<table class="tm-cmp-table"><caption class="sr-only">Comparison of ${items.length} products</caption><thead><tr><td></td>${head}</tr></thead><tbody>${body}<tr><th scope="row"><span class="sr-only">Actions</span></th>${foot}</tr></tbody></table><p class="tm-cmp-actions"><button type="button" class="tm-link" data-compare-clear>Clear comparison</button></p>`;
}
function openCompare() {
  if (compareIds.length < 2) return;
  renderCompare();
  compareModal.hidden = false;
  compareModal.setAttribute("aria-hidden", "false");
  document.body.classList.add("tm-lock");
  document.querySelector("#compare-close").focus();
}
function closeCompare() {
  if (compareModal.hidden) return;
  compareModal.hidden = true;
  compareModal.setAttribute("aria-hidden", "true");
  document.body.classList.remove("tm-lock");
  compareOpenButton.focus();
}
grid.addEventListener("change", event => {
  const input = event.target.closest("[data-compare-id]");
  if (input) setCompared(input.dataset.compareId, input.checked);
});
function currentProductId() {
  return dialog.hidden ? "" : (dialogContent.querySelector(".detail-content")?.dataset.productId || "");
}
function askCompare() {
  if (compareIds.length >= 2) { openCompare(); return; }
  const viewing = currentProductId();
  if (viewing) {
    /* Compare was pressed while reading a product: put this product in the list, go back to browsing, and ask for the second one. */
    if (!compareIds.includes(viewing)) setCompared(viewing, true);
    closeDialog();
    showToast(compareIds.length >= 2 ? "Ready. Press Compare to see them side by side." : "Added to compare. Tick Compare on one more product.");
    return;
  }
  showToast(compareIds.length ? "Tick Compare on one more product." : "Tick Compare on two products to compare them.");
}
compareOpenButton.addEventListener("click", askCompare);
document.querySelector(".brand")?.addEventListener("click", event => {
  if (dialog.hidden) return;
  event.preventDefault();
  closeDialog();
  window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
});
/* "Browse" in the phone menu: leave any open product and go back to the top of the list. */
window.addEventListener("tm:browse", () => {
  if (!dialog.hidden) closeDialog();
  window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
});
document.querySelector("#compare-close").addEventListener("click", closeCompare);
compareModal.addEventListener("click", event => {
  if (event.target === compareModal) { closeCompare(); return; }
  if (event.target.closest("[data-compare-clear]")) { compareIds.length = 0; syncCompareChecks(); renderCompareTray(); closeCompare(); return; }
  const open = event.target.closest("[data-compare-open]");
  if (open) { const id = open.dataset.compareOpen; closeCompare(); openProduct(id); }
});
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (!compareModal.hidden) { event.preventDefault(); closeCompare(); }
  else if (filterSidebar.classList.contains("open")) { event.preventDefault(); setFiltersOpen(false); }
});

/* Typing stays smooth: the input state updates instantly, but the heavier grid and
   suggestion rendering is batched into one frame after a short pause in typing. */
let searchRenderTimer = 0;
searchInput.addEventListener("input", () => {
  updateSearchState();
  window.clearTimeout(searchRenderTimer);
  searchRenderTimer = window.setTimeout(() => {
    window.requestAnimationFrame(() => {
      renderCatalog();
      renderSuggestions();
    });
  }, 70);
});
loadMoreButton.addEventListener("click", () => renderCatalog(true));
sortSelect.addEventListener("change", () => renderCatalog());
watchlistFilter.addEventListener("click", () => {
  if (!dialog.hidden) closeDialog();
  const selected = watchlistFilter.getAttribute("aria-pressed") === "true";
  setWatchlistFilter(!selected);
  renderCatalog();
  window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
});
exportButton.addEventListener("click", () => {
  exportLocalData().catch(error => showError("Could not export your data.", error));
});
dialogContent.addEventListener("click", event => {
  const regionButton = event.target.closest("[data-region]");
  if (regionButton) { setRegion(regionButton.dataset.region); return; }
  const altLink = event.target.closest("[data-open-product]");
  if (altLink && !(event.metaKey || event.ctrlKey || event.shiftKey || event.button)) {
    event.preventDefault();
    openProduct(altLink.dataset.openProduct).then(() => {
      const scroller = dialogContent.querySelector(".detail-content");
      if (scroller) scroller.scrollTop = 0;
      const info = dialogContent.querySelector(".detail-info-column");
      if (info) info.scrollTop = 0;
    });
    return;
  }
  if (event.target.closest("[data-close-dialog]")) { closeDialog(); return; }
  if (event.target.closest("[data-scroll-offers]")) {
    const heading = dialogContent.querySelector("#offers-heading");
    if (heading) heading.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
    return;
  }
  if (event.target.matches("#gallery-main-photo")) {
    openPhotoLightbox();
    return;
  }
  const photoButton = event.target.closest("[data-gallery-index]");
  if (photoButton) {
    selectProductGalleryPhoto(Number(photoButton.dataset.galleryIndex));
    return;
  }
  const photoStepButton = event.target.closest("[data-photo-step]");
  if (photoStepButton) {
    const buttons = dialogContent.querySelectorAll("[data-gallery-index]");
    const currentIndex = Number(dialogContent.querySelector("#product-photo-gallery").dataset.selectedIndex);
    const nextIndex = (currentIndex + Number(photoStepButton.dataset.photoStep) + buttons.length) % buttons.length;
    selectProductGalleryPhoto(nextIndex);
    return;
  }
  const dxSave = event.target.closest("[data-dx-save]");
  if (dxSave) {
    const id = dxSave.dataset.dxSave;
    toggleWatchlist(id).then(() => {
      const on = watchlist.has(id);
      dxSave.setAttribute("aria-pressed", String(on));
      const label = dxSave.querySelector(".label"); if (label) label.textContent = on ? "Saved" : "Save";
    }).catch(error => showError("Could not update your saved list.", error));
    return;
  }
  const dxCompare = event.target.closest("[data-dx-compare]");
  if (dxCompare) {
    const id = dxCompare.dataset.dxCompare;
    setCompared(id, !compareIds.includes(id));
    return;
  }
  const shareButton = event.target.closest("[data-share-product]");
  if (shareButton) {
    const url = new URL(`p/${encodeURIComponent(shareButton.dataset.shareProduct)}/`, new URL(".", window.location.href));
    if (navigator.share) {
      navigator.share({ title: "Tech It More product", text: "See this product and where to buy it.", url: url.href })
        .catch(error => {
          if (error.name !== "AbortError") showError("Could not share this product.", error);
        });
    } else {
      copyText(url.href, "Copy this link to share the product:").then(copied => { if (copied) showToast("Product link copied."); });
    }
    return;
  }
  const slideshowButton = event.target.closest("#gallery-slideshow-toggle");
  if (slideshowButton) {
    if (gallerySlideshowPlaying) stopGallerySlideshow();
    else {
      gallerySlideshowPlaying = true;
      updateGallerySlideshowButton();
      scheduleGallerySlide();
    }
    return;
  }
});
dialogContent.addEventListener("keydown", event => {
  if ((event.key === "Enter" || event.key === " ") && event.target.matches("#gallery-main-photo")) {
    event.preventDefault();
    openPhotoLightbox();
  }
});
document.querySelector("#dialog-close").addEventListener("click", closeDialog);
document.querySelector("#photo-lightbox-close").addEventListener("click", closePhotoLightbox);
photoLightboxScroll.addEventListener("click", () => {
  photoLightbox.scrollBy({ top: Math.max(200, Math.floor(window.innerHeight * 0.8)), behavior: "smooth" });
});
photoLightbox.addEventListener("click", event => {
  const stepButton = event.target.closest("[data-lightbox-step]");
  if (stepButton) {
    const buttons = dialogContent.querySelectorAll("[data-gallery-index]");
    if (buttons.length < 2) return;
    const gallery = dialogContent.querySelector("#product-photo-gallery");
    const currentIndex = Number(gallery.dataset.selectedIndex);
    const nextIndex = (currentIndex + Number(stepButton.dataset.lightboxStep) + buttons.length) % buttons.length;
    selectProductGalleryPhoto(nextIndex);
    return;
  }
  if (event.target === photoLightbox) closePhotoLightbox();
});
photoLightbox.addEventListener("scroll", updatePhotoLightboxScrollButton, { passive: true });
dialogBackdrop.addEventListener("click", closeDialog);
dialog.addEventListener("click", event => {
  if (event.target === dialog) closeDialog();
});
document.addEventListener("keydown", event => {
  if (!photoLightbox.hidden && event.key === "Escape") {
    event.preventDefault();
    closePhotoLightbox();
    return;
  }
  if (!photoLightbox.hidden && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    const buttons = dialogContent.querySelectorAll("[data-gallery-index]");
    if (buttons.length < 2) return;
    event.preventDefault();
    const gallery = dialogContent.querySelector("#product-photo-gallery");
    const currentIndex = Number(gallery.dataset.selectedIndex);
    const direction = event.key === "ArrowRight" ? 1 : -1;
    selectProductGalleryPhoto((currentIndex + direction + buttons.length) % buttons.length);
    return;
  }
  if (!photoLightbox.hidden && event.key === "Tab") {
    const focusable = [...photoLightbox.querySelectorAll("button:not([disabled])")];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  if (!photoLightbox.hidden) return;
  if (event.key === "Escape" && !dialog.hidden) {
    event.preventDefault();
    closeDialog();
    return;
  }
  if (event.key === "Tab" && !dialog.hidden) {
    const focusable = [...dialog.querySelectorAll("button:not([disabled]), a[href], input:not([disabled]), select:not([disabled])")];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "") || document.activeElement?.isContentEditable;
  const plainKey = !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    focusSearch();
    searchInput.select();
  } else if (shortcutsOn && plainKey && !typing && dialog.hidden && compareModal.hidden && event.key.toLowerCase() === "t") {
    event.preventDefault();
    themeToggle.click();
  } else if (shortcutsOn && plainKey && !typing && dialog.hidden && compareModal.hidden && event.key.toLowerCase() === "c") {
    event.preventDefault();
    if (compareIds.length >= 2) openCompare();
    else showToast("Tick two or more products to compare them.");
  } else if (shortcutsOn && event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && dialog.hidden
    && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "")) {
    event.preventDefault();
    focusSearch();
  }
});
window.addEventListener("popstate", () => {
  const productId = new URLSearchParams(window.location.hash.slice(1)).get("product");
  handlingProductHistory = true;
  if (productId) {
    const currentProduct = dialogContent.querySelector(".detail-content")?.dataset.productId;
    /* closing the sheet leaves its content behind, so a hidden sheet must reopen even for the same product (Back, then Forward) */
    if (dialog.hidden || currentProduct !== productId) openProduct(productId, { fromHistory: true });
  } else {
    closeDialog({ fromHistory: true });
  }
  handlingProductHistory = false;
});
document.addEventListener("visibilitychange", () => {
  if (!gallerySlideshowPlaying) return;
  if (document.hidden) window.clearTimeout(gallerySlideTimer);
  else scheduleGallerySlide();
});

async function start() {
  catalogProducts = products.map(product => ({ ...product, retailerSearchStores: product.stores || [] }));
  const knownIds = new Set(catalogProducts.map(product => product.id));
  watchlist = new Set(asIdList(await readSetting("watchlist")).filter(id => knownIds.has(id)));
  updateSavedCount();
  applyTheme(await readSetting("theme") || (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  recentIds = asIdList(await readSetting("recent")).filter(id => knownIds.has(id));
  shortcutsOn = (await readSetting("shortcuts")) !== false;
  renderShortcutsToggle();
  const savedRegion = await readSetting("region");
  if (typeof savedRegion === "string" && REGIONS[savedRegion]) region = savedRegion;
  try {
    const keptCompare = JSON.parse(window.sessionStorage.getItem(STORAGE_PREFIX + "compare") || "[]");
    for (const id of Array.isArray(keptCompare) ? keptCompare : []) if (knownIds.has(id) && compareIds.length < COMPARE_MAX && !compareIds.includes(id)) compareIds.push(id);
  } catch (error) { /* ignore a damaged session value */ }
  compareRestored = true;
  readUrlState();
  renderCategories();
  renderWatchlistPanel();
  renderCatalog();
  const heroCount = document.querySelector("#hero-count"); if (heroCount) heroCount.textContent = String(catalogProducts.length);
  const statP = document.querySelector("#hero-count-stat"), statC = document.querySelector("#hero-cat-stat");
  if (statP) statP.textContent = String(catalogProducts.length);
  if (statC) statC.textContent = String(categories.length - 1);
  const productId = new URLSearchParams(window.location.hash.slice(1)).get("product");
  if (productId) await openProduct(productId, { fromHistory: true });
  syncCompareChecks();
  renderCompareTray();
  followRoute();
}
/* /#saved and /#compare: links from the other pages (and from this one) */
function followRoute() {
  const route = window.location.hash;
  if (route !== "#saved" && route !== "#compare") return;
  history.replaceState(history.state, "", `${window.location.pathname}${window.location.search}`);
  if (!dialog.hidden) closeDialog();
  if (route === "#saved") { setWatchlistFilter(true); renderCatalog(); window.scrollTo({ top: 0 }); }
  else askCompare();
}
window.addEventListener("hashchange", followRoute);

themeToggle.addEventListener("click", async () => {
  const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(nextTheme);
  try {
    await saveSetting("theme", nextTheme);
  } catch (error) {
    applyTheme(nextTheme === "dark" ? "light" : "dark");
    showError("Could not save your appearance setting.", error);
  }
});

start().catch(error => {
  console.error("Tech It More could not start.", error);
  emptyState.textContent = "Sorry, the catalog could not load. Try reloading the page.";
  emptyState.hidden = false;
});

// Show the matching shortcut hint on Apple devices.
if (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) {
  const shortcutHint = document.querySelector(".tm-search kbd");
  if (shortcutHint) shortcutHint.textContent = "⌘ K";
}

searchInput.addEventListener("keydown", event => {
  if (event.key === "ArrowDown") {
    event.preventDefault();
    if (suggestionsBox.hidden) renderSuggestions();
    moveSuggestion(1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    moveSuggestion(-1);
  } else if (event.key === "Enter") {
    if (suggestionIndex >= 0) {
      event.preventDefault();
      const productId = suggestionItems[suggestionIndex].id;
      closeSuggestions();
      openProduct(productId);
    } else {
      closeSuggestions();
      const phone = window.matchMedia("(max-width: 899px)").matches;
      if (phone) searchInput.blur();
      window.setTimeout(scrollToCatalog, phone ? 80 : 0);
    }
  } else if (event.key === "Escape") {
    if (!suggestionsBox.hidden) {
      event.preventDefault();
      closeSuggestions();
    } else if (searchInput.value) {
      searchInput.value = "";
      updateSearchState();
      renderCatalog();
    }
  }
});
searchInput.addEventListener("blur", () => window.setTimeout(closeSuggestions, 120));
searchInput.addEventListener("focus", () => {
  if (searchInput.value.trim().length >= 2 || searchInput.value.trim().length === 0) renderSuggestions();
});
suggestionsBox.addEventListener("mousedown", event => event.preventDefault());
suggestionsBox.addEventListener("click", event => {
  const queryChip = event.target.closest("[data-suggest-query]");
  const categoryChip = event.target.closest("[data-suggest-category]");
  if (queryChip) {
    searchInput.value = queryChip.dataset.suggestQuery;
    updateSearchState(); closeSuggestions(); searchInput.blur(); renderCatalog();
    window.setTimeout(scrollToCatalog, 80);
    return;
  }
  if (categoryChip) {
    setOnlyCategory(categoryChip.dataset.suggestCategory);
    closeSuggestions(); searchInput.blur(); renderCategories(); renderCatalog();
    window.setTimeout(scrollToCatalog, 80);
    return;
  }
  const item = event.target.closest("[data-suggest-id]");
  if (!item) return;
  closeSuggestions();
  openProduct(item.dataset.suggestId);
});
searchClear.addEventListener("click", () => {
  searchInput.value = "";
  updateSearchState();
  closeSuggestions();
  renderCatalog();
  focusSearch();
});

emptyState.addEventListener("click", event => {
  const button = event.target.closest("[data-empty-action]");
  if (!button) return;
  const action = button.dataset.emptyAction;
  if (action === "clear-query") clearFilter("query");
  else if (action === "clear-tier") clearFilter("tier");
  else if (action === "clear-all") clearFilter("all");
  else if (action === "clear-saved-filter") clearFilter("saved");
  else if (action === "clear-filters") {
    resetFilters(); setWatchlistFilter(false);
    renderCategories(); renderCatalog();
  } else if (action.startsWith("query:")) {
    searchInput.value = action.slice("query:".length);
    updateSearchState(); renderCatalog(); focusSearch();
  } else if (action.startsWith("product:")) {
    openProduct(action.slice("product:".length));
  } else if (action.startsWith("category:")) {
    searchInput.value = ""; resetFilters(); setWatchlistFilter(false);
    setOnlyCategory(action.slice("category:".length));
    updateSearchState(); renderCategories(); renderCatalog(); scrollToCatalog();
  }
});
activeFiltersEl.addEventListener("click", event => {
  const button = event.target.closest("[data-clear]");
  if (button) clearFilter(button.dataset.clear, button.dataset.value || "");
});
recentRow.addEventListener("click", event => {
  const arrow = event.target.closest("[data-recent-scroll]");
  if (arrow) {
    const list = recentRow.querySelector(".tm-recent-list");
    if (list) list.scrollBy({ left: Number(arrow.dataset.recentScroll) * Math.max(160, list.clientWidth * 0.8), behavior: "smooth" });
    return;
  }
  if (event.target.closest("[data-clear-recent]")) {
    recentIds = [];
    Promise.resolve(saveSetting("recent", recentIds)).catch(() => {});
    renderRecent();
    return;
  }
  const button = event.target.closest("[data-product-id]");
  if (button) openProduct(button.dataset.productId);
});

document.querySelector("#surprise-button").addEventListener("click", () => {
  const pool = searchableProducts(catalogProducts);
  const choices = pool.length ? pool : catalogProducts;
  if (choices.length) openProduct(choices[Math.floor(Math.random() * choices.length)].id);
});

shortcutsToggle.addEventListener("click", () => {
  shortcutsOn = !shortcutsOn;
  saveSetting("shortcuts", shortcutsOn);
  renderShortcutsToggle();
  showToast(shortcutsOn ? "Keyboard shortcuts turned on." : "Keyboard shortcuts turned off.");
});

shareListButton.addEventListener("click", async () => {
  const url = new URL(window.location.href);
  url.hash = "";
  url.search = "";
  url.searchParams.set("list", [...watchlist].join(","));
  const link = url.toString();
  try {
    if (navigator.share && /Mobi|Android/i.test(navigator.userAgent)) {
      await navigator.share({ title: "My Tech It More list", url: link });
    } else if (await copyText(link, "Copy this link to share your saved list:")) {
      showToast("Link to your saved list copied.");
    }
  } catch (error) {
    if (error?.name !== "AbortError") window.prompt("Copy this link to share your saved list:", link);
  }
});
document.querySelector("#shared-save").addEventListener("click", async () => {
  if (!sharedIds) return;
  try {
    const next = new Set([...watchlist, ...sharedIds]);
    await saveSetting("watchlist", [...next]);
    watchlist = next;
    renderWatchlistPanel();
    renderCatalog();
    showToast(`Saved ${sharedIds.length} ${sharedIds.length === 1 ? "product" : "products"} to your list.`);
  } catch (error) {
    showError("Could not save the shared list.", error);
  }
});
document.querySelector("#shared-exit").addEventListener("click", () => {
  sharedIds = null;
  renderCategories();
  renderCatalog();
});

const phoneWidth = window.matchMedia("(max-width: 760px)");
let lastScrollY = window.scrollY;
window.addEventListener("scroll", () => {
  const y = window.scrollY;
  // On phones the button only appears while scrolling back up, so it never sits over the text being read.
  backToTop.classList.toggle("visible", y > 900 && (!phoneWidth.matches || y < lastScrollY));
  lastScrollY = y;
}, { passive: true });
backToTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" }));

// Footer quick links: search for a product type from anywhere on the page.
document.querySelectorAll("[data-query]").forEach(button => {
  button.addEventListener("click", () => {
    searchInput.value = button.dataset.query;
    resetFilters();
    sharedIds = null;
    setWatchlistFilter(false);
    updateSearchState();
    renderCategories();
    renderCatalog();
    scrollToCatalog();
  });
});

// The logo takes you back to the start of the page. It never loads another page.
document.querySelectorAll(".brand").forEach(link => {
  link.addEventListener("click", event => {
    event.preventDefault();
    sharedIds = null;
    clearFilter("all");
    closeSuggestions();
    window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  });
});

// Clearing the saved list takes two clicks so it can't happen by accident.
clearSavedButton.addEventListener("click", async () => {
  if (!clearSavedButton.classList.contains("confirming")) {
    clearSavedButton.classList.add("confirming");
    clearSavedButton.textContent = `Remove all ${watchlist.size}? Click again`;
    clearSavedTimer = window.setTimeout(resetClearSaved, 4000);
    return;
  }
  resetClearSaved();
  const previousIds = [...watchlist];
  try {
    await saveSetting("watchlist", []);
    watchlist = new Set();
    renderWatchlistPanel();
    renderCatalog();
    showToast("Saved list cleared.", {
      label: "Undo",
      run: async () => {
        await saveSetting("watchlist", previousIds);
        watchlist = new Set(previousIds);
        renderWatchlistPanel();
        renderCatalog();
      }
    });
  } catch (error) {
    showError("Could not clear your saved list.", error);
  }
});
renderSpotlight();
document.addEventListener("click", event => {
  if (event.target.closest("[data-spot-again]")) { pickOffset += 1; renderSpotlight(); return; }
  const open = event.target.closest("[data-open-pick]");
  if (open && !(event.metaKey || event.ctrlKey || event.shiftKey || event.button)) { event.preventDefault(); openProduct(open.dataset.openPick); }
});

// Mobile: the product view sits just under the top bar, so keep that height available to CSS.
(() => {
  const header = document.querySelector(".tm-header");
  if (!header || !("ResizeObserver" in window)) return;
  new ResizeObserver(() => document.documentElement.style.setProperty("--hdr-live", header.offsetHeight + "px")).observe(header);
})();

// Mobile: keep the suggestion list inside the part of the screen the keyboard leaves free.
(() => {
  const vv = window.visualViewport;
  if (!vv) return;
  const set = () => document.documentElement.style.setProperty("--tm-vvh", Math.round(vv.height) + "px");
  vv.addEventListener("resize", set);
  set();
})();

// Mobile: load the next page of results as you near the end of the list.
(() => {
  if (!("IntersectionObserver" in window)) return;
  const phone = window.matchMedia("(max-width: 760px)");
  const observer = new IntersectionObserver(entries => {
    if (phone.matches && !loadMoreButton.hidden && entries.some(entry => entry.isIntersecting)) renderCatalog(true);
  }, { rootMargin: "900px 0px" });
  observer.observe(loadMoreButton);
})();

/* Open straight into search when a page links to /#search (static pages' Search tab). */
function focusSearchFromHash() {
  if (window.location.hash !== "#search") return;
  focusSearch({ preventScroll: false });
  searchInput.scrollIntoView({ block: "center" });
}
window.addEventListener("hashchange", focusSearchFromHash);
window.addEventListener("load", focusSearchFromHash);

/* Offline support: register the service worker on HTTPS (and localhost). */
if ("serviceWorker" in navigator && (window.location.protocol === "https:" || window.location.hostname === "localhost")) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => {}); });
}


/* Swipe the product sheet down to close it (phones only, and only when it is scrolled to the top). */
(function enableSheetSwipe() {
  const sheet = document.querySelector("#product-dialog");
  if (!sheet) return;
  const phone = window.matchMedia("(max-width: 760px)");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  let startY = 0, startX = 0, dy = 0, tracking = false, locked = false;
  sheet.addEventListener("touchstart", event => {
    if (!phone.matches || event.touches.length !== 1 || sheet.scrollTop > 0) return;
    if (event.target.closest("#product-photo-gallery, input, select, textarea")) return;
    startY = event.touches[0].clientY; startX = event.touches[0].clientX;
    dy = 0; tracking = true; locked = false;
  }, { passive: true });
  sheet.addEventListener("touchmove", event => {
    if (!tracking) return;
    const moveY = event.touches[0].clientY - startY;
    const moveX = event.touches[0].clientX - startX;
    if (!locked) {
      if (Math.abs(moveX) > Math.abs(moveY) || moveY < 0) { tracking = false; return; }
      if (moveY < 8) return;
      locked = true;
    }
    dy = Math.max(0, moveY);
    sheet.style.transition = "none";
    sheet.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  function end() {
    if (!tracking) return;
    tracking = false;
    sheet.style.transition = reduce.matches ? "none" : "transform .2s ease";
    if (locked && dy > 110) {
      sheet.style.transform = "";
      sheet.style.transition = "";
      closeDialog();
    } else {
      sheet.style.transform = "";
      window.setTimeout(() => { sheet.style.transition = ""; }, 220);
    }
    locked = false; dy = 0;
  }
  sheet.addEventListener("touchend", end);
  sheet.addEventListener("touchcancel", end);
})();


/* When filters like Budget or Wireless are on but no Type is chosen, results mix very different gear: offer a way to narrow. */
function renderTypeHint(visible) {
  let hint = document.querySelector("#type-hint");
  if (!hint) {
    hint = document.createElement("p");
    hint.id = "type-hint";
    hint.className = "tm-type-hint";
    activeFiltersEl.insertAdjacentElement("afterend", hint);
  }
  const types = [...new Set(visible.map(product => product.category))];
  const filtered = selBrands.size || selTiers.size || wirelessOnly || wiredOnly;
  if (selCats.size || sharedIds || !filtered || types.length < 3 || visible.length < 4) { hint.hidden = true; hint.textContent = ""; return; }
  hint.hidden = false;
  hint.innerHTML = `<span>These results mix ${types.length} types of gear. Narrow to:</span> ${types.map(type => `<button type="button" class="tm-link" data-hint-category="${escapeHtml(type)}">${escapeHtml(type)}</button>`).join("")}`;
}
document.addEventListener("click", event => {
  const button = event.target.closest("[data-hint-category]");
  if (!button) return;
  const rail = categoryRail.querySelector(`[data-category="${CSS.escape(button.dataset.hintCategory)}"]`);
  if (rail) rail.click();
});


/* "Start here" buttons in the hero reuse the category rail, then bring the results into view. */
document.addEventListener("click", event => {
  const button = event.target.closest("[data-start-category]");
  if (!button) return;
  const rail = categoryRail.querySelector(`[data-category="${CSS.escape(button.dataset.startCategory)}"]`);
  if (!rail) return;
  rail.click();
  const target = document.querySelector("#catalog");
  if (target) target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
});
