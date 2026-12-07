// ai-capture.js — KI Erfassung für den Kalorien Tracker
// Foto einer Mahlzeit oder Freitext ("zwei Brötchen mit Käse") -> Einträge mit Nährwerten.
//
// Öffentliche API:
//   analyzePhoto(fileOrBlob, opts?) -> Promise<Result>
//   analyzeText(text, opts?)        -> Promise<Result>
//   renderSettings(container)       -> rendert das Feld für den API Schlüssel
//   getApiKey() / setApiKey(key)
//
// Result = {
//   meal: "breakfast" | "lunch" | "dinner" | "snack",
//   items: [{ name, brand, amount_g, kcal, protein_g, carbs_g, fat_g,
//             per100g: {kcal, protein_g, carbs_g, fat_g},
//             confidence: "low"|"medium"|"high", source: "ai"|"openfoodfacts",
//             assumptions: string[] }],
//   totals: { kcal, protein_g, carbs_g, fat_g },
//   notes: string,
//   model: string
// }
//
// opts: { apiKey?, mealHint?, now?: Date, lookup?: boolean (Open Food Facts, Standard true),
//         client? (für Tests), fetch? (für Tests), signal? }
//
// Der Schlüssel liegt nur lokal auf dem Gerät (localStorage "kt.anthropicKey") und geht
// direkt an api.anthropic.com. Kein eigener Server.

import Anthropic from "./vendor/anthropic-sdk.min.js";

export const MODEL = "claude-opus-5-5";
const KEY_STORAGE = "kt.anthropicKey";
const MAX_IMAGE_EDGE = 1568; // größere Bilder bringen der Bilderkennung keinen Vorteil
const MEALS = ["breakfast", "lunch", "dinner", "snack"];

// ---------- Schlüssel ----------

export function getApiKey() {
  try { return localStorage.getItem(KEY_STORAGE) || ""; } catch { return ""; }
}
export function setApiKey(key) {
  const k = (key || "").trim();
  if (k) localStorage.setItem(KEY_STORAGE, k); else localStorage.removeItem(KEY_STORAGE);
}

// ---------- Prompt und Schema ----------

const SYSTEM_PROMPT = `Du bist die Ernährungserfassung einer persönlichen Kalorien Tracker App (Deutschland).
Aus einem Foto einer Mahlzeit oder einer kurzen Beschreibung erstellst du eine Liste einzelner Lebensmittel mit Menge und Nährwerten.

So gehst du vor:
- Zerlege die Mahlzeit in sinnvolle Einzelposten (z. B. "Brötchen", "Gouda", "Butter"), nicht in ein einziges Gericht, außer es ist ein typisches Fertiggericht.
- Schätze die Menge in Gramm (bei Getränken ml, 1 ml = 1 g). Nutze bei Fotos Referenzen wie Tellergröße (ca. 26 cm), Besteck, Hände, Verpackungen.
- Gib Nährwerte pro 100 g an, orientiert an deutschen Referenzwerten (Bundeslebensmittelschlüssel, Herstellerangaben) bzw. USDA. Die App rechnet die Gesamtwerte selbst aus.
- Erkennst du ein Markenprodukt (Verpackung, Logo, Name im Text), trage die Marke in "brand" ein und einen kurzen Suchbegriff in "search_term", damit die App die Herstellerdaten nachschlagen kann. Sonst ist search_term ein kurzer deutscher Gattungsbegriff.
- Versteckte Kalorien mitdenken: Öl, Butter, Soßen, Dressing, Zucker im Getränk. Wenn du sie annimmst, nimm sie als eigenen Posten auf und schreibe die Annahme dazu.
- Unklare Mengen: nimm eine übliche Portion an (z. B. 1 Brötchen = 60 g, 1 Scheibe Käse = 20 g, 1 EL Öl = 10 g) und schreibe die Annahme in "assumptions" (kurz, Deutsch).
- confidence: "high" bei klarer Menge und eindeutigem Lebensmittel, "medium" bei geschätzter Portion, "low" bei schlecht erkennbarem Bild oder starker Unsicherheit.
- meal: Ordne die Mahlzeit einer Kategorie zu. Ein ausdrücklicher Hinweis im Text oder vom Nutzer hat Vorrang, sonst entscheide nach Uhrzeit und Art des Essens (breakfast, lunch, dinner, snack).
- Ist auf dem Bild kein Essen zu sehen oder der Text kein Essen, gib eine leere items Liste zurück und erkläre es kurz in "notes".
- "notes": höchstens ein kurzer Satz auf Deutsch, z. B. was schwer zu erkennen war.`;

const nullableString = { anyOf: [{ type: "string" }, { type: "null" }] };

const OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["meal", "items", "notes"],
  properties: {
    meal: { type: "string", enum: MEALS },
    notes: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "brand", "search_term", "amount_g", "kcal_per_100g",
          "protein_per_100g", "carbs_per_100g", "fat_per_100g", "confidence", "assumptions"],
        properties: {
          name: { type: "string" },
          brand: nullableString,
          search_term: { type: "string" },
          amount_g: { type: "number" },
          kcal_per_100g: { type: "number" },
          protein_per_100g: { type: "number" },
          carbs_per_100g: { type: "number" },
          fat_per_100g: { type: "number" },
          confidence: { type: "string", enum: ["low", "medium", "high"] },
          assumptions: { type: "array", items: { type: "string" } },
        },
      },
    },
  },
};

// ---------- Hilfen ----------

export function mealFromTime(date = new Date()) {
  const h = date.getHours() + date.getMinutes() / 60;
  if (h >= 4.5 && h < 10.5) return "breakfast";
  if (h >= 11 && h < 14.5) return "lunch";
  if (h >= 17 && h < 21.5) return "dinner";
  return "snack";
}

function contextText(opts) {
  const now = opts.now || new Date();
  const time = now.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  let s = `Aktuelle Uhrzeit: ${time}. Vorschlag nach Uhrzeit: ${mealFromTime(now)}.`;
  if (opts.mealHint && MEALS.includes(opts.mealHint)) {
    s += ` Der Nutzer erfasst gerade für: ${opts.mealHint}. Verwende diese Kategorie.`;
  }
  return s;
}

function getClient(opts) {
  if (opts.client) return opts.client;
  const apiKey = opts.apiKey || getApiKey();
  if (!apiKey) {
    const err = new Error("Kein API Schlüssel hinterlegt. Bitte in den Einstellungen eintragen.");
    err.code = "NO_KEY";
    throw err;
  }
  // Persönliche App ohne Server: der Schlüssel bleibt auf dem eigenen Gerät.
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 90_000 });
}

const round1 = (n) => Math.round(n * 10) / 10;
const num = (v) => (typeof v === "number" && isFinite(v) && v >= 0 ? v : 0);

// Bild verkleinern und als JPEG kodieren (wandelt auch HEIC vom iPhone um, da Safari es dekodiert).
async function imageToBase64Jpeg(blob) {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

// ---------- Claude Aufruf ----------

async function callClaude(content, opts) {
  const client = getClient(opts);
  let response;
  try {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      thinking: { type: "adaptive" },
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: OUTPUT_SCHEMA },
      },
      // Bei einer Ablehnung durch Sicherheitsfilter springt automatisch ein anderes Modell ein.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content }],
    }, { signal: opts.signal });
  } catch (e) {
    throw friendlyError(e);
  }

  if (response.stop_reason === "refusal") {
    throw Object.assign(new Error("Die KI hat diese Anfrage abgelehnt. Bitte manuell eintragen."), { code: "REFUSAL" });
  }
  if (response.stop_reason === "max_tokens") {
    throw Object.assign(new Error("Antwort zu lang. Bitte weniger auf einmal erfassen."), { code: "TRUNCATED" });
  }
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  let parsed;
  try { parsed = JSON.parse(text); } catch {
    throw Object.assign(new Error("Antwort der KI konnte nicht gelesen werden. Bitte erneut versuchen."), { code: "PARSE" });
  }
  return { parsed, model: response.model || MODEL };
}

function friendlyError(e) {
  const A = Anthropic;
  let msg = "Verbindung zur KI fehlgeschlagen. Bitte später erneut versuchen.";
  let code = "API";
  if (e instanceof A.AuthenticationError) { msg = "API Schlüssel ungültig. Bitte in den Einstellungen prüfen."; code = "AUTH"; }
  else if (e instanceof A.PermissionDeniedError) { msg = "Der API Schlüssel hat keinen Zugriff auf dieses Modell."; code = "PERMISSION"; }
  else if (e instanceof A.RateLimitError) { msg = "Zu viele Anfragen. Bitte kurz warten."; code = "RATE_LIMIT"; }
  else if (e instanceof A.BadRequestError) { msg = "Anfrage abgelehnt (z. B. Bild zu groß oder Guthaben leer)."; code = "BAD_REQUEST"; }
  else if (e instanceof A.APIConnectionError) { msg = "Keine Internetverbindung zur KI."; code = "OFFLINE"; }
  else if (e?.name === "AbortError" || e instanceof A.APIUserAbortError) { msg = "Abgebrochen."; code = "ABORTED"; }
  return Object.assign(new Error(msg), { code, cause: e });
}

// ---------- Open Food Facts Abgleich ----------

// Nur für erkannte Markenprodukte: Herstellerwerte aus Open Food Facts übernehmen,
// wenn sie plausibel zur KI Schätzung passen (verhindert falsche Treffer der Suche).
export async function lookupOpenFoodFacts(item, fetchFn = globalThis.fetch, signal) {
  if (!item.brand) return null;
  const q = `${item.brand} ${item.search_term || item.name}`.trim();
  const url = "https://world.openfoodfacts.org/cgi/search.pl?" + new URLSearchParams({
    search_terms: q, search_simple: "1", action: "process", json: "1", page_size: "5",
    fields: "product_name,brands,nutriments,code", lc: "de", cc: "de",
  });
  let data;
  try {
    const res = await fetchFn(url, { signal, headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    data = await res.json();
  } catch { return null; }
  const brandLc = item.brand.toLowerCase();
  for (const p of data?.products || []) {
    const n = p.nutriments || {};
    const kcal = n["energy-kcal_100g"];
    if (typeof kcal !== "number") continue;
    if (!(p.brands || "").toLowerCase().includes(brandLc)) continue;
    const est = item.kcal_per_100g;
    if (est > 0 && (kcal < est * 0.6 || kcal > est * 1.6)) continue; // unplausibel
    return {
      name: p.product_name || item.name,
      barcode: p.code || null,
      per100g: {
        kcal, protein_g: num(n.proteins_100g), carbs_g: num(n.carbohydrates_100g), fat_g: num(n.fat_100g),
      },
    };
  }
  return null;
}

// ---------- Ergebnis aufbereiten ----------

export async function buildResult(parsed, opts = {}) {
  const lookup = opts.lookup !== false;
  const fetchFn = opts.fetch || globalThis.fetch;
  const raw = Array.isArray(parsed.items) ? parsed.items : [];
  const items = await Promise.all(raw.map(async (it) => {
    let per100g = {
      kcal: num(it.kcal_per_100g), protein_g: num(it.protein_per_100g),
      carbs_g: num(it.carbs_per_100g), fat_g: num(it.fat_per_100g),
    };
    let source = "ai", name = it.name, barcode = null;
    const assumptions = Array.isArray(it.assumptions) ? [...it.assumptions] : [];
    if (lookup && it.brand && fetchFn) {
      const off = await lookupOpenFoodFacts(it, fetchFn, opts.signal);
      if (off) {
        per100g = off.per100g; source = "openfoodfacts"; barcode = off.barcode;
        name = off.name || name;
        assumptions.push("Nährwerte aus Open Food Facts, Menge von der KI geschätzt");
      }
    }
    const g = num(it.amount_g);
    const f = g / 100;
    return {
      name, brand: it.brand || null, barcode, amount_g: Math.round(g),
      kcal: Math.round(per100g.kcal * f),
      protein_g: round1(per100g.protein_g * f),
      carbs_g: round1(per100g.carbs_g * f),
      fat_g: round1(per100g.fat_g * f),
      per100g, confidence: it.confidence || "medium", source, assumptions,
    };
  }));
  const totals = items.reduce((t, i) => ({
    kcal: t.kcal + i.kcal, protein_g: round1(t.protein_g + i.protein_g),
    carbs_g: round1(t.carbs_g + i.carbs_g), fat_g: round1(t.fat_g + i.fat_g),
  }), { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
  const meal = (opts.mealHint && MEALS.includes(opts.mealHint)) ? opts.mealHint
    : (MEALS.includes(parsed.meal) ? parsed.meal : mealFromTime(opts.now || new Date()));
  return { meal, items, totals, notes: parsed.notes || "", model: opts.model || MODEL };
}

// Menge eines Postens ändern und Werte neu rechnen (für die Bearbeitung in der App).
export function scaleItem(item, newAmountG) {
  const f = num(newAmountG) / 100, p = item.per100g;
  return { ...item, amount_g: Math.round(num(newAmountG)), kcal: Math.round(p.kcal * f),
    protein_g: round1(p.protein_g * f), carbs_g: round1(p.carbs_g * f), fat_g: round1(p.fat_g * f) };
}

// ---------- Öffentliche Funktionen ----------

export async function analyzePhoto(fileOrBlob, opts = {}) {
  if (!fileOrBlob) throw new Error("Kein Foto ausgewählt.");
  const data = opts.imageBase64 || await imageToBase64Jpeg(fileOrBlob);
  const content = [
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data } },
    { type: "text", text: `${contextText(opts)}\nErkenne die Mahlzeit auf dem Foto und erfasse alle Lebensmittel.` +
      (opts.note ? `\nZusatzinfo vom Nutzer: ${opts.note}` : "") },
  ];
  const { parsed, model } = await callClaude(content, opts);
  return buildResult(parsed, { ...opts, model });
}

export async function analyzeText(text, opts = {}) {
  const t = (text || "").trim();
  if (!t) throw new Error("Bitte beschreibe, was du gegessen hast.");
  const content = [{ type: "text", text: `${contextText(opts)}\nBeschreibung des Nutzers:\n${t}` }];
  const { parsed, model } = await callClaude(content, opts);
  return buildResult(parsed, { ...opts, model });
}

// ---------- Einstellungen ----------

export function renderSettings(container) {
  const has = !!getApiKey();
  container.innerHTML = `
    <div class="aic-settings">
      <label class="aic-label" for="aic-key">Anthropic API Schlüssel</label>
      <input id="aic-key" class="aic-input" type="password" autocomplete="off" autocapitalize="off"
        spellcheck="false" placeholder="${has ? "Gespeichert ••••••••" : "sk-ant-…"}">
      <div class="aic-row">
        <button type="button" class="aic-btn" data-act="save">Speichern</button>
        <button type="button" class="aic-btn aic-btn-plain" data-act="clear" ${has ? "" : "hidden"}>Entfernen</button>
      </div>
      <p class="aic-hint">Wird nur auf diesem Gerät gespeichert und direkt an Anthropic gesendet.
        Schlüssel erstellst du unter console.anthropic.com → API Keys.</p>
    </div>`;
  const input = container.querySelector("#aic-key");
  container.querySelector('[data-act="save"]').onclick = () => {
    if (!input.value.trim()) return;
    setApiKey(input.value); renderSettings(container);
  };
  container.querySelector('[data-act="clear"]').onclick = () => { setApiKey(""); renderSettings(container); };
}
