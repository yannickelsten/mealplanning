// Het bordje: hoe een gerecht over je bord verdeeld is, naar gewicht zoals opgediend. Eén regel:
// elk ingrediënt telt mee met zijn gewicht in het recept, maal `gaar_factor` als het droog
// gewogen wordt en bij het koken water opneemt (rijst, pasta, couscous, droge linzen…), en valt
// op zijn `rol` in één van vier vakken. Kruiden en smaakmakers (sauzen, bouillon) tellen niet mee.
// Afgeleid, nooit bewaard. Alleen voor de weergave, dus geen tweeling in mealdata.py.
import { gram, regels, rekenIng } from "./voeding.js";
import { esc } from "./util.js";

export const VAKKEN = [
  { id: "groente", naam: "Groente en fruit", rollen: ["groente", "fruit"] },
  { id: "eiwit", naam: "Eiwit en zuivel", rollen: ["eiwitbron", "peulvrucht", "zuivel"] },
  { id: "kh", naam: "Koolhydraten", rollen: ["koolhydraat"] },
  { id: "rest", naam: "Overig", rollen: ["vet", "overig", "snack"] },
];
const VAK_VAN = Object.fromEntries(VAKKEN.flatMap((v, i) => v.rollen.map((r) => [r, i])));

// Gram per vak (opgediend) en het rauwe totaal (om een deelrecept in gram naar verhouding te nemen,
// zoals voeding() dat doet).
function wegen(recept, data, keuze, stapel) {
  const vak = [0, 0, 0, 0];
  let rauw = 0;
  for (const regel of regels(recept, keuze)) {
    if (regel.recept) {
      const sub = data.recepten[regel.recept];
      if (!sub || stapel.includes(sub.id)) continue;
      const st = wegen(sub, data, regel.keuze, [...stapel, recept.id]);
      let factor = regel.hoeveelheid ?? 1;
      if (regel.eenheid === "portie") factor /= sub.porties || 1;
      else if (regel.eenheid != null && regel.eenheid !== "keer") {
        const g = gram(regel, {}, data.eenheden);
        const totaal = sub.opbrengst_g || st.rauw;
        if (g == null || !totaal) continue;
        factor = g / totaal;
      }
      st.vak.forEach((g, i) => { vak[i] += g * factor; });
      rauw += st.rauw * factor;
      continue;
    }
    const ing = rekenIng(data.ingredienten, regel.ingredient);
    if (!ing || regel.hoeveelheid == null) continue;
    const g = gram(regel, ing, data.eenheden);
    if (g == null) continue;
    rauw += g;
    const i = VAK_VAN[ing.rol];
    if (i != null) vak[i] += g * (ing.gaar_factor || 1);
  }
  return { vak, rauw };
}

// Aandeel per vak (samen 1), of null als er niets te wegen valt.
export function bordje(recept, data, keuze) {
  const { vak } = wegen(recept, data, keuze, []);
  const som = vak.reduce((a, b) => a + b, 0);
  return som > 0 ? vak.map((g) => g / som) : null;
}

const procent = (d) => `${Math.round(d * 100)}%`;
export const bordjeTekst = (delen) =>
  VAKKEN.map((v, i) => (delen[i] >= 0.005 ? `${v.naam.toLowerCase()} ${procent(delen[i])}` : "")).filter(Boolean).join(", ");

// Het bordje als SVG: een bord met rand, daarbinnen de vakken (groente vanaf twaalf uur, met de klok mee).
export function bordjeSvg(delen, px = 44, klasse = "") {
  if (!delen) return "";
  const c = 50, r = 37;
  let hoek = -Math.PI / 2, vakken = "";
  const punt = (a) => `${(c + r * Math.cos(a)).toFixed(2)} ${(c + r * Math.sin(a)).toFixed(2)}`;
  delen.forEach((d, i) => {
    if (d < 0.005) return;
    const tot = hoek + d * 2 * Math.PI;
    vakken += d > 0.995
      ? `<circle cx="${c}" cy="${c}" r="${r}" class="b-${VAKKEN[i].id}"/>`
      : `<path d="M${c} ${c}L${punt(hoek)}A${r} ${r} 0 ${d > 0.5 ? 1 : 0} 1 ${punt(tot)}Z" class="b-${VAKKEN[i].id}"/>`;
    hoek = tot;
  });
  const tekst = esc(bordjeTekst(delen));
  return `<svg class="bordje${klasse ? ` ${klasse}` : ""}" width="${px}" height="${px}" viewBox="0 0 100 100" role="img" aria-label="Op je bord: ${tekst}"><title>Op je bord: ${tekst}</title>`
    + `<circle class="b-bord" cx="50" cy="50" r="48"/><circle class="b-rand" cx="50" cy="50" r="41.5"/><g class="b-vakken">${vakken}</g></svg>`;
}

// Legenda in woorden met precieze procenten (receptpagina).
export const bordjeLegenda = (delen) => (delen ? `<ul class="b-legenda">${VAKKEN.map((v, i) => (delen[i] >= 0.005
  ? `<li><i class="b-${v.id}"></i>${v.naam}<b>${procent(delen[i])}</b></li>` : "")).join("")}</ul>` : "");
