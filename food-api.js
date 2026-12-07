// Produktdaten aus Open Food Facts (frei, ohne API Schlüssel, CORS erlaubt).
const FIELDS = 'code,product_name,product_name_de,generic_name,brands,image_front_small_url,nutriments,serving_size,serving_quantity,quantity';

function round1(x) { return Math.round((Number(x) || 0) * 10) / 10; }

export function normalizeProduct(p) {
  if (!p) return null;
  const n = p.nutriments || {};
  let kcal = n['energy-kcal_100g'];
  if (kcal == null && n['energy_100g'] != null) kcal = n['energy_100g'] / 4.184; // kJ -> kcal
  if (kcal == null && n['energy-kj_100g'] != null) kcal = n['energy-kj_100g'] / 4.184;
  const name = p.product_name_de || p.product_name || p.generic_name;
  if (!name || kcal == null) return null;
  return {
    id: 'off:' + p.code,
    barcode: p.code,
    name: String(name).trim(),
    brand: (p.brands || '').split(',')[0].trim(),
    image: p.image_front_small_url || '',
    per100: {
      kcal: Math.round(kcal),
      protein: round1(n.proteins_100g),
      carbs: round1(n.carbohydrates_100g),
      fat: round1(n.fat_100g),
      sugar: round1(n.sugars_100g),
      fiber: round1(n.fiber_100g),
      salt: round1(n.salt_100g),
    },
    serving: Number(p.serving_quantity) > 0 ? { g: Number(p.serving_quantity), label: p.serving_size || '' } : null,
    source: 'Open Food Facts',
  };
}

export async function lookupBarcode(code) {
  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${FIELDS}`;
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('Open Food Facts nicht erreichbar (' + res.status + ')');
  const data = await res.json();
  if (data.status !== 1 && data.status !== 'success') return null;
  return normalizeProduct(data.product);
}

export async function searchFoods(query) {
  const q = encodeURIComponent(query.trim());
  // 1. Neue Suche (search-a-licious), schnell und tolerant
  try {
    const res = await fetch(`https://search.openfoodfacts.org/search?q=${q}&langs=de,en&page_size=30&fields=${FIELDS}`);
    if (res.ok) {
      const data = await res.json();
      const list = (data.hits || []).map(normalizeProduct).filter(Boolean);
      if (list.length) return list;
    }
  } catch (e) { /* Fallback unten */ }
  // 2. Klassische Suche
  const res = await fetch(`https://world.openfoodfacts.org/cgi/search.pl?search_terms=${q}&search_simple=1&action=process&json=1&page_size=30&lc=de&fields=${FIELDS}`);
  if (!res.ok) throw new Error('Suche fehlgeschlagen (' + res.status + ')');
  const data = await res.json();
  return (data.products || []).map(normalizeProduct).filter(Boolean);
}

// Liest einen Produktcode aus Barcode oder QR Code Inhalt.
// Unterstützt: reine EAN/UPC/GTIN, GS1 Digital Link (https://.../01/<GTIN>), Open Food Facts Links.
export function extractProductCode(text) {
  const t = String(text || '').trim();
  if (/^\d{8,14}$/.test(t)) return t;
  const gs1 = t.match(/\/01\/(\d{8,14})/);
  if (gs1) return gs1[1].replace(/^0+(?=\d{13})/, '');
  const off = t.match(/openfoodfacts\.org\/product\/(\d{8,14})/);
  if (off) return off[1];
  const raw = t.match(/^\(01\)(\d{14})/); // GS1 Element-String
  if (raw) return raw[1].replace(/^0/, '');
  return null;
}
