// Kalorien- und Makroberechnung.
// Grundumsatz: Mifflin-St Jeor (in Vergleichsstudien die genaueste Formel ohne Körperfettmessung,
// Frankenfield et al. 2005). Mit bekanntem Körperfettanteil: Katch-McArdle (nutzt fettfreie Masse).
// Gesamtumsatz = Grundumsatz x PAL (Aktivitätsfaktor).
// Abnehmen: Defizit aus Wunschtempo in % Körpergewicht pro Woche (7700 kcal pro kg Körperfett).
// Muskelaufbau: moderater Überschuss in % vom Gesamtumsatz.
// Protein: 1,6 bis 2,2 g/kg (Morton et al. 2018), in der Diät höher (Helms et al. 2014).

export const ACTIVITY = [
  { id: 'sedentary', pal: 1.2, label: 'Kaum aktiv', hint: 'Bürojob, kaum Sport, unter 5.000 Schritte' },
  { id: 'light', pal: 1.375, label: 'Leicht aktiv', hint: '1 bis 3 Trainings pro Woche oder 5.000 bis 8.000 Schritte' },
  { id: 'moderate', pal: 1.55, label: 'Mäßig aktiv', hint: '3 bis 5 Trainings pro Woche oder 8.000 bis 12.000 Schritte' },
  { id: 'active', pal: 1.725, label: 'Sehr aktiv', hint: '6 bis 7 Trainings pro Woche oder körperliche Arbeit' },
  { id: 'athlete', pal: 1.9, label: 'Extrem aktiv', hint: 'Zweimal täglich Training oder Schwerstarbeit' },
];

export const GOALS = [
  { id: 'lose', label: 'Abnehmen' },
  { id: 'maintain', label: 'Gewicht halten' },
  { id: 'gain', label: 'Muskelaufbau' },
];

export const PACES = {
  lose: [
    { id: 'slow', value: 0.005, label: 'Sanft', hint: '0,5 % Körpergewicht pro Woche, maximaler Muskelerhalt' },
    { id: 'normal', value: 0.0075, label: 'Moderat', hint: '0,75 % Körpergewicht pro Woche' },
    { id: 'fast', value: 0.01, label: 'Zügig', hint: '1 % Körpergewicht pro Woche, eher für höheren Körperfettanteil' },
  ],
  gain: [
    { id: 'slow', value: 0.05, label: 'Lean Bulk', hint: '+5 % über Gesamtumsatz, wenig Fettzunahme' },
    { id: 'normal', value: 0.1, label: 'Moderat', hint: '+10 % über Gesamtumsatz' },
    { id: 'fast', value: 0.15, label: 'Zügig', hint: '+15 % über Gesamtumsatz, für Einsteiger mit viel Potenzial' },
  ],
};

export const DEFAULT_SPLIT = { breakfast: 25, lunch: 35, dinner: 30, snack: 10 };

export function ageFrom(birthYear) {
  return new Date().getFullYear() - Number(birthYear);
}

export function bmr(p) {
  const w = Number(p.weight), h = Number(p.height), a = ageFrom(p.birthYear);
  const bf = Number(p.bodyFat);
  if (bf > 3 && bf < 60) {
    const lbm = w * (1 - bf / 100);
    return { value: 370 + 21.6 * lbm, method: 'Katch-McArdle' };
  }
  const base = 10 * w + 6.25 * h - 5 * a;
  return { value: p.sex === 'female' ? base - 161 : base + 5, method: 'Mifflin-St Jeor' };
}

export function computeTargets(p) {
  const b = bmr(p);
  const act = ACTIVITY.find(x => x.id === p.activity) || ACTIVITY[1];
  const tdee = b.value * act.pal;
  const w = Number(p.weight);
  let kcal = tdee, adjust = 0, floored = false;

  if (p.goal === 'lose') {
    const pace = PACES.lose.find(x => x.id === p.pace) || PACES.lose[0];
    adjust = -(pace.value * w * 7700) / 7;
    kcal = tdee + adjust;
    const floor = Math.max(b.value, p.sex === 'female' ? 1200 : 1500);
    if (kcal < floor) { kcal = floor; floored = true; }
  } else if (p.goal === 'gain') {
    const pace = PACES.gain.find(x => x.id === p.pace) || PACES.gain[0];
    adjust = tdee * pace.value;
    kcal = tdee + adjust;
  }
  kcal = Math.round(kcal / 10) * 10;

  // Makros
  const bf = Number(p.bodyFat);
  const lbm = bf > 3 && bf < 60 ? w * (1 - bf / 100) : null;
  let proteinG;
  if (p.goal === 'lose') proteinG = lbm ? 2.4 * lbm : 2.0 * w;
  else if (p.goal === 'gain') proteinG = 1.8 * w;
  else proteinG = 1.6 * w;
  let fatG = Math.max(0.8 * w, (kcal * 0.25) / 9);
  let carbsG = (kcal - proteinG * 4 - fatG * 9) / 4;
  if (carbsG < 50) { // sehr niedrige Kalorien: Fett auf Minimum reduzieren
    fatG = Math.max(0.6 * w, (kcal - proteinG * 4 - 50 * 4) / 9);
    carbsG = Math.max(0, (kcal - proteinG * 4 - fatG * 9) / 4);
  }

  const water = Math.round((w * 35) / 250) * 250; // ml, 35 ml pro kg

  return {
    bmr: Math.round(b.value), method: b.method, pal: act.pal, tdee: Math.round(tdee),
    adjust: Math.round(adjust), kcal, floored,
    protein: Math.round(proteinG), fat: Math.round(fatG), carbs: Math.round(carbsG),
    water,
  };
}

export function mealTargets(kcal, split) {
  const s = { ...DEFAULT_SPLIT, ...(split || {}) };
  const total = s.breakfast + s.lunch + s.dinner + s.snack || 100;
  const out = {};
  for (const k of Object.keys(s)) out[k] = Math.round((kcal * s[k]) / total);
  return out;
}
