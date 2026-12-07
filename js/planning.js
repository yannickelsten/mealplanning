// Rekenwerk voor menu, voorraad, boodschappen en suggesties.
// Hoeveelheden zijn steeds {hoeveelheid, eenheid}, zoals in de recepten.
//
// De voorraad bestaat uit partijen: wat je op één dag gekocht hebt, of een aangebroken
// verpakking. {id, ingredient, plek, hoeveelheid?, eenheid?, gekocht?, geopend?, tht?}.
// Zonder hoeveelheid betekent "in huis, genoeg" (zout, kruiden…).

import { afgeleideTags, gekozenOpties, gram, groepVan, regels, rekenIng, voeding } from "./voeding.js";
import { breuk, dagenTot, datumNl, geleden, hoeveelheid, houdbaar, nieuwId, nl, plusDagen, vandaag } from "./util.js";

export const PLEKKEN = [["koelkast", "Koelkast"], ["vriezer", "Vriezer"], ["kast", "Voorraadkast"]];
const GAUW = 3; // dagen: "gauw opmaken"

// Eenheden die je in de voorraad bijhoudt: gewicht, volume, stuks en verpakkingen (pak, blok…).
// Bij el/tl/snufje koop je een pot of fles, dan is een hoeveelheid niet zinvol.
export function voorraadEenheden(eenheden) {
  return ["g", "kg", "ml", "l", "stuk", ...Object.keys(eenheden).filter((e) => eenheden[e].verpakking)];
}
const telbaar = (e, eenheden) => e === "stuk" || !!eenheden[e]?.verpakking;

// Uien, citroenen, knoflook, aardappelen ("per_stuk" bij het ingrediënt): je koopt een zak,
// net of bol, maar pakt er losse stuks uit. Zo'n zak gaat niet "open": wat overblijft blijft
// heel, op dezelfde plek en even lang goed. Alleen een half gebruikte ui wordt een open partij.
export const perStuk = (ing) => !!ing?.per_stuk;

// Een dichte zak/net/bol van zo'n ingrediënt omzetten in losse stuks (in gram als het gewicht
// per stuk niet bekend is): 1 net uien (1 kg) → 10 stuks, 1 zak aardappelen → 1500g.
// Past p aan.
function uitpakken(p, ing, eenheden) {
  if (!perStuk(ing) || p.geopend || p.hoeveelheid == null || !eenheden[p.eenheid]?.verpakking) return;
  const doel = ing.gram_per?.stuk ? "stuk" : "g";
  const v = omrekenen(p, doel, ing, eenheden);
  if (v == null) return;
  p.hoeveelheid = rond(v, doel, eenheden);
  p.eenheid = doel;
}

// Kun je er één van aansnijden (een citroen, een ui)? Dan krijgt de partij een knop daarvoor
// in plaats van "Open".
export const aansnijdbaar = (p, ing, eenheden) => perStuk(ing) && !!ing.gram_per?.stuk
  && (p.eenheid === "stuk" || !!eenheden[p.eenheid]?.verpakking);

// Bewaaradvies voor een ingrediënt: groepsadvies uit data/bewaren.json, aangevuld met
// wat er bij het ingrediënt zelf staat. {plek, dagen, open, open_plek}
export function bewaren(ing, data) {
  return { ...data.bewaren.standaard, ...(data.bewaren.groepen[ing.groep] || {}), ...(ing.bewaren || {}) };
}
export const standaardPlek = (ing, data) => bewaren(ing, data).plek;

// Varianten (merken) van hetzelfde product horen bij een algemene soort: "Tofu (Jumbo)" en
// "Tofu (Singh Tahoe)" zijn allebei "tofu". Voorraad en boodschappen kijken naar de soort.
// Een variant die anders gewogen wordt (bonen "incl. vocht", `eigen_weging`) telt apart: 340 g
// met vocht is geen 340 g uitgelekte bonen.
export const soortVan = (data, slug) => {
  const i = data.ingredienten[slug];
  return i?.soort && !i.eigen_weging ? i.soort : slug;
};
// Het ingrediënt om mee te rekenen (een soort neemt waarden over van zijn standaardvariant).
export const ingVan = (data, slug) => rekenIng(data.ingredienten, slug);

// Eet je het ook tussendoor (brood, komkommer, pindakaas; `tussendoor` bij de algemene soort)?
// Dan weet de app niet alles wat er opgaat: wat het koken gebruikt gaat er gewoon af, maar er kan
// minder zijn. Een hoeveelheid is dan "hooguit", en hoe lang het meegaat leert de app uit je
// aankopen (gaatMee).
export const tussendoor = (data, slug) => !!data.ingredienten[soortVan(data, slug)]?.tussendoor;

// Uiterlijk op te maken op (datum), of null als dat niet te zeggen is. Een ingevulde tht gaat
// altijd voor, ook als die later is dan het bewaaradvies: zo zeg je "dit is nog goed". Bij het
// openen vervalt een tht die later is dan de houdbaarheid na openen (zie naOpenen).
export function opTegen(p, data) {
  if (p.tht) return p.tht;
  const ing = ingVan(data, p.ingredient);
  const vanaf = p.geopend || p.gekocht;
  return ing && vanaf ? plusDagen(vanaf, adviesDagen(p, ing, data)) : null;
}

// Hoeveel dagen het bewaaradvies een partij geeft: in de vriezer (als het daar normaal niet hoort)
// vriezer_dagen, open de dagen na openen, anders de dagen dicht.
function adviesDagen(p, ing, data) {
  const b = bewaren(ing, data);
  return p.plek === "vriezer" && b.plek !== "vriezer" ? data.bewaren.vriezer_dagen : p.geopend ? b.open : b.dagen;
}

// "Nog goed" (bij iets dat gauw op moet): de nieuwe tht, vanaf vandaag de helft van het
// bewaaradvies dat voor de partij geldt, en minstens zo lang dat het even uit "Gauw op" is.
// Niet voor rauw vlees en vis (`vlees`): daar geldt de datum op de verpakking. Of null.
export function nogGoedTot(p, data) {
  const ing = ingVan(data, p.ingredient);
  if (!ing || ing.vlees) return null;
  return plusDagen(vandaag(), Math.max(GAUW + 1, Math.ceil(adviesDagen(p, ing, data) / 2)));
}

// "Ik ben weg" (instellingen.vakantie = {vertrek, terug}): vertrek = de eerste dag weg, terug = de
// eerste dag weer thuis. Eén regel voor alles: wat over de datum gaat terwijl je weg bent, moet op
// vóór je vertrekt, dus telt alsof het op je laatste dag thuis over de datum gaat (`bruikbaarTot`).
// In de aanloop (de week voor vertrek) is al wat zo vóór vertrek op moet "gauw" (`gauwDagen`), en
// koopt de boodschappenlijst alleen wat een gerecht nodig heeft, of wat de reis overleeft. Na
// terugkomst, tot je weer iets kocht: "Meestal in huis" (boodschappenlijst, items.thuis).
const AANLOOP = 7; // dagen vóór vertrek
const THUIS_DAGEN = 14; // na terugkomst hooguit zo lang "Meestal in huis"
const isDatum = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
// De vakantie zoals die nu telt, of null (geen, ongeldig, of al terug en weer boodschappen gedaan).
// {vertrek, terug, laatsteThuis, voor: nog niet weg, aanloop: binnen AANLOOP dagen weg, weg: nu weg,
// thuis: weer terug}.
export function vakantieVan(data) {
  const v = data.instellingen?.vakantie;
  if (!v || !isDatum(v.vertrek) || !isDatum(v.terug) || v.terug <= v.vertrek) return null;
  const nu = vandaag();
  const thuis = nu >= v.terug;
  if (thuis && (-dagenTot(v.terug) >= THUIS_DAGEN || (data.logboek?.ingekocht || []).some((x) => x.datum >= v.terug))) return null;
  return { vertrek: v.vertrek, terug: v.terug, laatsteThuis: plusDagen(v.vertrek, -1), voor: nu < v.vertrek,
    aanloop: nu < v.vertrek && dagenTot(v.vertrek) <= AANLOOP, weg: nu >= v.vertrek && !thuis, thuis };
}
// Ben je op deze dag weg? Dan plant de app er niets.
export const isWeg = (data, dag, v = vakantieVan(data)) => !!v && dag >= v.vertrek && dag < v.terug;
// Een datum "op tegen" zoals die voor de planning telt: valt hij in je vakantie (en ben je nog
// niet weg), dan je laatste dag thuis.
export function bruikbaar(datum, data, v = vakantieVan(data)) {
  return datum && v?.voor && datum >= v.vertrek && datum < v.terug ? v.laatsteThuis : datum;
}
export const bruikbaarTot = (p, data, v = vakantieVan(data)) => bruikbaar(opTegen(p, data), data, v);
// Binnen hoeveel dagen iets "gauw op" moet: GAUW, en in de aanloop alles tot je laatste dag thuis.
export function gauwDagen(data, v = vakantieVan(data)) {
  return v?.aanloop ? Math.max(GAUW, dagenTot(v.laatsteThuis)) : GAUW;
}

// Een partij naar de vriezer (vóór vertrek): de tht geldt daar niet meer, het bewaaradvies van de
// vriezer wel (zie opTegen). Geeft de partijen terug.
export function naarVriezer(partijen, id) {
  return partijen.map((p) => {
    if (p.id !== id) return p;
    const { tht, ...rest } = p;
    return { ...rest, plek: "vriezer" };
  });
}

// Een partij gaat open (past p aan): de tht van de dichte verpakking geldt dan niet meer, tenzij
// die eerder is dan de houdbaarheid na openen.
function naOpenen(p, b, datum) {
  p.geopend = datum;
  if (p.tht && p.tht >= plusDagen(datum, b.open)) delete p.tht;
}

// Alle partijen van dezelfde soort (dus ook andere merken).
export function partijenVan(data, slug) {
  const s = soortVan(data, slug);
  return data.voorraad.ingredienten.filter((p) => soortVan(data, p.ingredient) === s);
}

const sleutelIng = (slug) => `ing:${slug}`;
export const sleutelExtra = (id) => `extra:${id}`;

// Bewaarde porties uitgedrukt in "keer het recept": 2 porties van een recept voor 4 = 0,5 keer;
// bij basisrecepten (crispy tofu, hoemoes) is één bewaarde portie één keer gemaakt.
const keerVan = (data, p) => {
  const r = data.recepten[p.recept];
  return r?.porties ? p.aantal / r.porties : p.aantal;
};

// Wat er aan zelfgemaakte onderdelen klaarstaat: {beschikbaar: Map(recept → keer), gebruikt: []}.
// Geef dit mee aan bladRegels/benodigd, dan worden die onderdelen eerst gebruikt.
export function bewaardeOnderdelen(data) {
  const beschikbaar = new Map();
  for (const p of data.voorraad.porties) beschikbaar.set(p.recept, (beschikbaar.get(p.recept) || 0) + keerVan(data, p));
  return { beschikbaar, gebruikt: [] };
}

// Alle ingrediëntregels van een recept, met deelrecepten (crispy tofu, hoemoes…) uitgevouwen.
// Levert [regel, factor]: de hoeveelheid in de regel × factor is wat er nodig is.
// Zelfde omrekening van deelrecepten als voeding() in voeding.js.
// Met `onderdelen` (zie bewaardeOnderdelen) wordt een deelrecept dat al gemaakt in de
// koelkast/vriezer staat daaruit genomen in plaats van opnieuw gekookt. Met `alleenKlaar` (zonder
// koken: boterhammen) alleen dat: wat niet klaarstaat, wordt niet uit zijn ingrediënten gemaakt.
export function* bladRegels(recept, data, keuze, factor = 1, stapel = [], onderdelen = null, alleenKlaar = false) {
  for (const regel of regels(recept, keuze)) {
    if (!regel.recept) {
      yield [regel, factor];
      continue;
    }
    const sub = data.recepten[regel.recept];
    if (!sub || stapel.includes(sub.id)) continue;
    let f = regel.hoeveelheid ?? 1;
    if (regel.eenheid === "portie") f /= sub.porties || 1;
    else if (regel.eenheid != null && regel.eenheid !== "keer") {
      const g = gram(regel, {}, data.eenheden);
      const totaal = sub.opbrengst_g || voeding(sub, data, regel.keuze).gram;
      if (g == null || !totaal) continue;
      f = g / totaal;
    }
    let keer = factor * f;
    const klaar = onderdelen?.beschikbaar.get(sub.id) || 0;
    if (klaar > 1e-9) {
      const neem = Math.min(klaar, keer);
      onderdelen.beschikbaar.set(sub.id, klaar - neem);
      onderdelen.gebruikt.push({ recept: sub.id, keer: neem, voor: recept.titel });
      keer -= neem;
    }
    if (keer > 1e-9 && !alleenKlaar) yield* bladRegels(sub, data, regel.keuze, keer, [...stapel, recept.id], onderdelen);
  }
}

// Wat je koopt voor een receptregel (× factor): {slug: de soort, q: hoeveelheid of null, ing: om
// q mee om te rekenen}, of null als er niets te kopen valt (vrije tekst, of "altijd in huis" zoals
// water). Citroensap "komt uit" citroenen: 2 el sap = ¾ citroen (gram_per.stuk = het sap van één).
export function koopVorm(regel, factor, data) {
  const eigen = data.ingredienten[regel.ingredient];
  if (!eigen || eigen.altijd_in_huis) return null;
  let q = regel.hoeveelheid == null ? null : { hoeveelheid: regel.hoeveelheid * factor, eenheid: regel.eenheid };
  const bron = eigen.komt_uit && data.ingredienten[eigen.komt_uit];
  if (!bron) return { slug: soortVan(data, regel.ingredient), q, ing: ingVan(data, regel.ingredient) };
  if (q) {
    const stuks = omrekenen(q, "stuk", ingVan(data, regel.ingredient), data.eenheden);
    q = stuks == null ? null : { hoeveelheid: stuks, eenheid: "stuk" };
  }
  return { slug: soortVan(data, eigen.komt_uit), q, ing: ingVan(data, eigen.komt_uit) };
}

// Factor t.o.v. het recept: 6 porties van een recept voor 3 = 2. Bij basisrecepten
// (porties null) is `porties` het aantal keer.
export const factorVoor = (recept, porties) => (porties ?? recept.porties ?? 1) / (recept.porties || 1);

function basisVan(e, eenheden) {
  if (e === "stuk") return ["stuk", 1];
  const eh = eenheden[e] || {};
  if (eh.gram != null) return ["g", eh.gram];
  if (eh.ml != null) return ["ml", eh.ml];
  return [null, null];
}

// Hoeveelheid q omrekenen naar eenheid `naar` (voor ingrediënt ing), of null als dat niet kan.
// Stuks en verpakkingen gaan via het gewicht per stuk/verpakking van het ingrediënt.
export function omrekenen(q, naar, ing, eenheden) {
  if (q.eenheid === naar) return q.hoeveelheid;
  const [fa, ka] = basisVan(q.eenheid, eenheden);
  const [fb, kb] = basisVan(naar, eenheden);
  if (fa && fa === fb && fa !== "stuk") return (q.hoeveelheid * ka) / kb;
  const g = gram(q, ing, eenheden);
  const per = gram({ hoeveelheid: 1, eenheid: naar }, ing, eenheden);
  return g != null && per ? g / per : null;
}

// Telt q op bij een lijst hoeveelheden (meestal één). Andere eenheden worden omgerekend
// (el + tl → ml, stuk + g → g als het gewicht per stuk bekend is); lukt dat niet, dan
// komt er een aparte hoeveelheid bij ("2 stuks + 100g").
function optellen(lijst, q, ing, eenheden) {
  for (const x of lijst) {
    if (x.eenheid === q.eenheid) {
      x.hoeveelheid += q.hoeveelheid;
      return;
    }
    for (const doel of [basisVan(x.eenheid, eenheden)[0], "g"]) {
      if (!doel) continue;
      const a = omrekenen(x, doel, ing, eenheden);
      const b = omrekenen(q, doel, ing, eenheden);
      if (a != null && b != null) {
        x.eenheid = doel;
        x.hoeveelheid = a + b;
        return;
      }
    }
  }
  lijst.push({ ...q });
}

// Wat er per soort nodig is voor een lijst gerechten [{recept, porties, keuze, dag?}].
// Map soort → {slug, ing, nodig: [hoeveelheden], zonderHoeveelheid, recepten: Set van titels,
// dag: vroegste dag waarop het nodig is (zonder dag: vandaag)}.
// Varianten van dezelfde soort tellen samen ("Tofu", niet "Tofu (Jumbo)"), en wat ergens uit
// komt telt bij wat je koopt (citroensap bij citroen, zie koopVorm).
// Regels zonder databasekoppeling ("Pastawater") en water tellen niet mee.
// Met `onderdelen` worden bewaarde deelrecepten eerst gebruikt; wat daaruit kwam staat
// daarna in onderdelen.gebruikt.
export function benodigd(gerechten, data, onderdelen = null) {
  const m = new Map();
  const nu = vandaag();
  for (const g of gerechten) {
    const r = data.recepten[g.recept];
    if (!r) continue;
    const dag = kookDag(g);
    // Zonder koken (boterhammen), vooruit gepland: alles hoeft er alleen te zijn (`aanwezig`),
    // zonder hoeveelheid; een zelfgemaakt onderdeel dat klaarstaat (hoemoes) is dan altijd genoeg.
    // Wat je echt at (`gegeten`, om af te boeken) telt wel met hoeveelheden. Een onderdeel dat niet
    // klaarstaat wordt nooit uit zijn ingrediënten gemaakt.
    const vrij = zonderKoken(r, data);
    const alleenAanwezig = vrij && !g.gegeten;
    const ond = alleenAanwezig ? { beschikbaar: new Map(data.voorraad.porties.map((p) => [p.recept, Infinity])), gebruikt: [] } : onderdelen;
    for (const [regel, f] of bladRegels(r, data, kiesKeuze(r, data, g.keuze), factorVoor(r, g.porties), [], ond, vrij)) {
      const k = koopVorm(regel, f, data);
      if (!k) continue;
      const ing = ingVan(data, k.slug);
      let x = m.get(k.slug);
      if (!x) m.set(k.slug, (x = { slug: k.slug, ing, nodig: [], zonderHoeveelheid: false, recepten: new Set(), dag }));
      if (dag < x.dag) x.dag = dag;
      x.recepten.add(r.titel);
      if (alleenAanwezig) x.aanwezig = true;
      if (k.q == null || alleenAanwezig) x.zonderHoeveelheid = true;
      else optellen(x.nodig, k.q, ing, data.eenheden);
    }
  }
  return m;
}

// Vergelijkt wat nodig is met de partijen in voorraad. Geeft {status, rest}:
//   "kopen"   rest = wat je nog moet halen (kan minder zijn dan nodig)
//   "genoeg"  in huis; een partij zonder hoeveelheid geldt altijd als genoeg
//   "onzeker" wel in huis, maar niet te vergelijken (bv. 'stuks' zonder gewicht per stuk)
// Bij wat je ook tussendoor eet is de voorraad "hooguit": is dat te weinig, dan kopen; anders
// "onzeker" (misschien is er minder). Moet het er alleen zijn (nodig leeg), dan is iets genoeg.
export function vergelijk(nodig, partijen, data) {
  if (!partijen.length) return { status: "kopen", rest: nodig };
  if (!nodig.length || partijen.some((p) => p.hoeveelheid == null)) return { status: "genoeg", rest: [] };
  const rest = nodig.map((q) => ({ ...q }));
  let vergeleken = false;
  for (const p of partijen) {
    const ing = ingVan(data, p.ingredient); // elke partij rekent met zijn eigen merk (blok van 500 g…)
    let over = p.hoeveelheid;
    for (const x of rest) {
      if (over <= 1e-9) break;
      if (x.hoeveelheid <= 1e-9) continue;
      const v = omrekenen({ hoeveelheid: over, eenheid: p.eenheid }, x.eenheid, ing, data.eenheden);
      if (v == null || v <= 0) continue;
      vergeleken = true;
      const gebruikt = Math.min(v, x.hoeveelheid);
      x.hoeveelheid -= gebruikt;
      over *= 1 - gebruikt / v;
    }
  }
  if (rest.length && !vergeleken) return { status: "onzeker", rest: [] };
  const kopen = rest.filter((x) => x.hoeveelheid > 1e-6);
  if (kopen.length) return { status: "kopen", rest: kopen };
  return { status: partijen.some((p) => tussendoor(data, p.ingredient)) ? "onzeker" : "genoeg", rest: [] };
}

// De verpakking waarin je een ingrediënt koopt: [eenheid, gram], bv. ["blok", 500], of null.
export function verpakkingVan(ing, eenheden) {
  const e = Object.keys(ing.gram_per || {}).find((k) => eenheden[k]?.verpakking);
  return e ? [e, ing.gram_per[e]] : null;
}

// De varianten van een soort die als hetzelfde voedsel tellen (alle, behalve wat anders gewogen
// wordt: bonen "incl. vocht" hebben `eigen_weging` en tellen als eigen soort, zie soortVan).
export const variantenVan = (data, soort) => Object.keys(data.ingredienten)
  .filter((x) => data.ingredienten[x].soort === soort && !data.ingredienten[x].eigen_weging);

// Bederft het snel als het open is (kikkererwten, zuivel, verse groente)? Dan is wat na het koken
// over is uit een geopende verpakking waarschijnlijk weggegooid; pasta of rijst blijft gewoon goed.
export const BEDERF_DAGEN = 14;
export const bederftOpen = (ing, data) => bewaren(ing, data).open < BEDERF_DAGEN;

// De verpakkingen waarin je een soort koopt: die van het ingrediënt zelf en van elke variant.
// [{slug, eenheid, gram, gewoon: wat je normaal koopt}]
export function verpakkingen(data, soort) {
  const gen = data.ingredienten[soort];
  if (!gen) return [];
  const gewoon = gen.standaard || soort;
  const uit = [];
  for (const s of [soort, ...variantenVan(data, soort)]) {
    // De soort zelf erft de verpakking van zijn standaardvariant: die telt maar één keer.
    const v = verpakkingVan(s === soort ? gen : ingVan(data, s), data.eenheden);
    if (v) uit.push({ slug: s, eenheid: v[0], gram: v[1], gewoon: s === gewoon });
  }
  return uit.sort((a, b) => b.gewoon - a.gewoon); // wat je normaal koopt eerst
}

// Wat je het best koopt voor `lijst` (hoeveelheden van een soort): de goedkoopste keuze in hele
// verpakkingen. Wat open overblijft telt als weggegooid als het snel bederft (bederftOpen), anders
// houd je het voor later en telt alleen de prijs per kg. Zo goed als gelijk (1%): wat je normaal
// koopt, dan minder verpakkingen. Zonder prijzen telt elke gram even zwaar.
// 400 g kikkererwten → 1 pot (400 g) in plaats van 2 pakken (460 g, 60 g bederft);
// 400 g pasta → de grote zak, als die per kg goedkoper is (de rest blijft goed).
// Met `gewoonAlleen` alleen wat je normaal koopt (vaste voorraad: "3 pakken").
// Geeft [{slug, hoeveelheid, eenheid, gram}], of null (geen verpakking bekend, of niet in gram).
export function besteVerpakking(lijst, soort, data, gewoonAlleen = false) {
  const opties = verpakkingen(data, soort).filter((v) => !gewoonAlleen || v.gewoon);
  const ing = ingVan(data, soort);
  if (!opties.length || !lijst.length || !ing) return null;
  let g = 0;
  for (const q of lijst) {
    const x = gram(q, ing, data.eenheden);
    if (x == null) return null;
    g += x;
  }
  // Wat je los koopt (een citroen, een ui): pas een net of zak als je er minstens een hele nodig hebt.
  if (ing.per_stuk && g < Math.min(...opties.map((v) => v.gram)) * 0.98) return null;
  const nodig = g * 0.98; // een paar procent te weinig is genoeg
  const max = (v) => Math.max(1, Math.ceil(nodig / v.gram - 1e-9));
  const bederft = bederftOpen(ing, data);
  // Prijs per kg per verpakking (zijn eigen product, anders die van de soort; zonder prijs: 1).
  const perKg = (v) => ingVan(data, v.slug)?.prijs_per_kg ?? ing.prijs_per_kg ?? 1;
  let beste = null;
  const kleiner = (a, b) => (Math.abs(a[0] - b[0]) > 0.01 * Math.max(a[0], b[0]) ? a[0] < b[0]
    : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2]);
  const probeer = (keuze) => {
    const totaal = keuze.reduce((s, [v, n]) => s + v.gram * n, 0);
    const prijs = keuze.reduce((s, [v, n]) => s + v.gram * n * perKg(v), 0);
    // Kosten: alles wat je betaalt als de rest bederft, anders alleen het deel dat je gebruikt.
    const kosten = bederft ? prijs : (prijs * g) / totaal;
    const score = [kosten, keuze.every(([v]) => v.gewoon) ? 0 : 1, keuze.reduce((s, [, n]) => s + n, 0)];
    if (!beste || kleiner(score, beste.score)) beste = { keuze, score };
  };
  for (const [i, a] of opties.entries()) {
    probeer([[a, max(a)]]);
    for (const b of opties.slice(i + 1)) {
      for (let na = 1; na < max(a); na++) probeer([[a, na], [b, Math.max(1, Math.ceil((nodig - na * a.gram) / b.gram - 1e-9))]]);
    }
  }
  return beste.keuze.map(([v, n]) => ({ slug: v.slug, hoeveelheid: n, eenheid: v.eenheid, gram: v.gram * n }));
}

// Geschatte prijs van verpakkingen (uit besteVerpakking), elk met de prijs van zijn eigen product.
export function prijsVanPakken(pakken, soort, data) {
  let s = 0;
  for (const p of pakken) {
    const prijs = ingVan(data, p.slug)?.prijs_per_kg ?? ingVan(data, soort)?.prijs_per_kg;
    if (prijs == null) return null;
    s += (p.gram / 1000) * prijs;
  }
  return s;
}

// De verpakking volgens de Jumbo-link van een ingrediënt, zonder iets op te halen:
// ".../jumbo-biologische-kikkererwten-405-g-692551PAK" → {eenheid: "pak", gram: 405}. Of null.
// Een suggestie: bij blikken en potten rekenen recepten met het uitlekgewicht.
const JUMBO_CODE = { ZK: "zak", TAS: "zak", POT: "pot", PAK: "pak", DS: "pak", STK: "pak", FLS: "fles", CAN: "fles",
  BAK: "bak", CUP: "bak", BKR: "bak", TRA: "bak", SC: "bak", EM: "bak", BLK: "blik", NET: "net" };
const LINK_MAAT = { g: 1, gr: 1, gram: 1, kg: 1000, ml: 1, cl: 10, l: 1000, liter: 1000 };
export function pakVanLink(ing) {
  const m = /^https:\/\/www\.jumbo\.com\/producten\/(.+)-\d+([A-Z]+)$/.exec(ing?.product || "");
  if (!m || !JUMBO_CODE[m[2]]) return null;
  const delen = [...m[1].matchAll(/(?:^|-)(\d+)-?(kg|gram|gr|g|ml|cl|liter|l|stuks|st)(?=-|$)/g)];
  const d = delen.at(-1);
  // "40-150g" (van-tot) of "4-x-..." (meerpak): niet te zeggen.
  if (!d || /(?:^|-)(\d+|x)-$/.test(m[1].slice(0, d.index + (d[0].startsWith("-") ? 1 : 0)))) return null;
  const n = Number(d[1]);
  let gram;
  if (d[2] === "stuks" || d[2] === "st") gram = ing.gram_per?.stuk ? n * ing.gram_per.stuk : null;
  else gram = n * LINK_MAAT[d[2]] * (["ml", "cl", "l", "liter"].includes(d[2]) ? ing.dichtheid || 1 : 1);
  if (!(gram > 0)) return null;
  const eenheid = m[2] === "STK" && ["ml", "cl", "l", "liter"].includes(d[2]) ? "fles" : JUMBO_CODE[m[2]];
  return { eenheid, gram: Math.round(gram) };
}

// Alle manieren om een soort te kopen, voor een keuzelijst ("Wat heb je gekocht?"): de
// verpakkingen van het ingrediënt en zijn varianten, en losse eenheden.
// [{waarde: "slug|eenheid", slug, eenheid, gram?, tekst, kort?, nieuw?}]; `kort` = zonder de variant
// ("pot (400g)"), voor een smalle keuzelijst.
// Met `vrij` (waar ook het gewicht gevraagd en getoond wordt, zoals bij Voorraad): ook een verpakking
// die alleen uit de Jumbo-link bekend is (nieuw: het gewicht staat al ingevuld, je bevestigt het), en
// als er nog geen verpakking bekend is elke verpakking (gewicht invullen). Een geraden gewicht wordt
// dus nooit bewaard zonder dat je het ziet.
export function verpakkingOpties(data, soort, { vrij = false } = {}) {
  const s0 = soortVan(data, soort);
  if (!data.ingredienten[s0]) return [];
  const g = (x) => toonHoeveelheid([{ hoeveelheid: x, eenheid: "g" }]);
  const variantNaam = (s) => (s !== s0 ? ` · ${data.ingredienten[s].naam}` : "");
  const uit = verpakkingen(data, s0).map((v) => ({ slug: v.slug, eenheid: v.eenheid, gram: v.gram,
    tekst: `${v.eenheid} (${g(v.gram)})${variantNaam(v.slug)}`, kort: `${v.eenheid} (${g(v.gram)})` }));
  const slugs = [s0, ...variantenVan(data, s0)];
  for (const s of vrij ? slugs : []) {
    // Alleen als er nog helemaal geen verpakking bekend is (en niet dubbel met de standaardvariant).
    const ing = ingVan(data, s);
    const l = pakVanLink(ing);
    if (!l || verpakkingVan(ing, data.eenheden) || (s === s0 && data.ingredienten[s0].standaard)) continue;
    uit.push({ slug: s, eenheid: l.eenheid, gram: l.gram, nieuw: true, tekst: `${l.eenheid} (${g(l.gram)}, volgens Jumbo)${variantNaam(s)}` });
  }
  const ing = ingVan(data, s0);
  if (ing.gram_per?.stuk || ing.per_stuk) uit.push({ slug: s0, eenheid: "stuk", tekst: "stuks" });
  // ml en l alleen bij iets vloeibaars (dichtheid bekend, of de Jumbo-link noemt ml/liter).
  const vloeibaar = slugs.some((s) => ingVan(data, s).dichtheid || /-\d+-?(ml|cl|l|liter)(-|$)/.test(ingVan(data, s).product || ""));
  for (const e of ["g", "kg", ...(vloeibaar ? ["ml", "l"] : [])]) uit.push({ slug: s0, eenheid: e, tekst: e });
  if (vrij && !uit.some((o) => o.gram && !o.nieuw)) {
    for (const e of Object.keys(data.eenheden).filter((x) => data.eenheden[x].verpakking && !uit.some((o) => o.eenheid === x))) {
      uit.push({ slug: s0, eenheid: e, tekst: `${e} (gewicht invullen)` });
    }
  }
  return uit.map((o) => ({ ...o, waarde: `${o.slug}|${o.eenheid}` }));
}

// De keuze die vooraf geselecteerd staat: een bekende verpakking (van `slug` als die er een
// heeft), dan een uit de Jumbo-link, dan stuks, dan gram.
export function eersteOptie(opties, slug = null) {
  return opties.find((o) => o.slug === slug && o.gram && !o.nieuw) || opties.find((o) => o.gram && !o.nieuw)
    || opties.find((o) => o.nieuw && o.gram) || opties.find((o) => o.eenheid === "stuk") || opties.find((o) => o.eenheid === "g") || opties[0];
}

// Gerechten op het menu die gekookt moeten worden (niet: "uit de voorraad" opeten, niet de
// rest van een kookbeurt die al op het menu staat, en niet wat al gekookt/gegeten is).
// Wat op een voorbije dag stond telt niet mee (ook niet voor de boodschappen) tot het een
// nieuwe dag krijgt: dat is gebeurd of niet doorgegaan ("Nog te koken").
export const teKoken = (data) => data.menu.gerechten.filter((g) => g.uit !== "voorraad" && !g.van && !g.gegeten
  && data.recepten[g.recept] && !(g.dag && g.dag < vandaag()));

// De kooklijst ("Nog te koken"): gerechten op het menu zonder dag, die je deze week ergens kookt
// (een ruw weekplan, of "Deze week, nog geen dag"). Hoe laat uiterlijk: kookUiterlijk.
export const kookLijst = (data) => data.menu.gerechten.filter((g) => !g.dag && !g.gegeten && !g.van && g.uit !== "voorraad"
  && data.recepten[g.recept]);

// De dag waarop een gerecht op het menu gekookt wordt, voor wat er dan nodig is: zijn `dag`, anders
// (op de kooklijst) `vanaf`, de eerste dag van het ruwe weekplan waar het uit kwam; nooit vóór vandaag.
export function kookDag(g) {
  const d = g.dag || g.vanaf;
  return d && d > vandaag() ? d : vandaag();
}

// Hoeveel dagen je vooruit plant (keuze in het weekplan-venster).
export const planDagen = (data) => data.instellingen.planner?.dagen || 7;

// Een gerecht op het menu afvinken (gekookt of gegeten): het blijft grijs in het rooster staan,
// op de dag dat je het at. Was dat een voorbije dag (later ingevuld), dan gaat het weg. Meteen
// opruimen: afgevinkte gerechten en "elders" van voorbije dagen (het rooster toont die niet meer).
// Een gerecht van de kooklijst (zonder dag) krijgt ook het moment waarop je het at (`moment`), zodat
// het niet het avondeten bezet als je 's middags kookte.
// Werkt op het menu-document (in wijzig("menu", …)).
export function afvinken(doc, id, datum = vandaag(), moment = null) {
  const nu = vandaag();
  for (const g of doc.gerechten) {
    if (g.id !== id) continue;
    g.gegeten = true;
    if (datum >= nu) {
      if (!g.dag && moment) g.moment = moment;
      g.dag = datum;
    } else delete g.dag; // voorbij: wordt hieronder opgeruimd
  }
  doc.gerechten = doc.gerechten.filter((g) => !((g.gegeten || g.elders) && (!g.dag || g.dag < nu)));
}

// ---- Maaltijdmomenten ----
export const MOMENTEN = [["ontbijt", "Ontbijt"], ["lunch", "Lunch"], ["diner", "Avondeten"], ["snack", "Tussendoor"]];
export const MOMENT_NAAM = Object.fromEntries(MOMENTEN);
const MOMENT_RANG = Object.fromEntries(MOMENTEN.map(([m], i) => [m, i]));
// Tot hoe laat (uur) je een maaltijd nog kunt plannen: om 17:00 is de lunch van vandaag voorbij.
const MOMENT_EINDE = { ontbijt: 10, lunch: 14, diner: 21, snack: 23 };
export const voorbij = (dag, moment) => dag < vandaag() || (dag === vandaag() && new Date().getHours() >= MOMENT_EINDE[moment]);

// Bij welke momenten een recept past: van het recept zelf, anders van het basisrecept (bij een
// variant), anders van de categorie (categorieen.json). Onderdelen (sauzen…) passen nergens.
export function momentenVan(r, data) {
  if (!r) return [];
  if (r.momenten?.length) return r.momenten;
  const basis = r.variant_van && data.recepten[r.variant_van];
  if (basis?.momenten?.length) return basis.momenten;
  return standaardMomenten(r.categorie, data);
}
export const standaardMomenten = (categorie, data) => data.categorieen.find((c) => c.id === categorie)?.momenten || [];

// Maaltijden die je alleen klaarzet, zoals boterhammen (categorie met "zonder_koken"): ✓ is meteen
// "gegeten", zonder venster. Er gaat niets uit de voorraad: wat erop gaat verschilt per keer, en
// je eet er ook tussendoor van. Wel moet het in huis zijn (zie benodigd).
export const zonderKoken = (r, data) => !!r && !!data.categorieen.find((c) => c.id === r.categorie)?.zonder_koken;

// Het moment van een gerecht op het menu. Zonder moment (van voor het weekrooster):
// avondeten, of het eerste moment waar het recept bij past (overnight oats → ontbijt).
export function momentVan(g, data) {
  if (g.moment) return g.moment;
  const m = momentenVan(data.recepten[g.recept], data);
  return !m.length || m.includes("diner") ? "diner" : m[0];
}

// Bij welk moment van vandaag iets hoort dat je nu kookt of eet: het eerste moment dat bij het recept
// past (en dat je plant) en nog niet voorbij is; laat op de avond het laatste.
export function momentNu(r, data) {
  const gepland = data.instellingen.planner?.momenten || ["lunch", "diner"];
  const past = momentenVan(r, data);
  const kies = MOMENTEN.map(([m]) => m).filter((m) => past.includes(m) && gepland.includes(m));
  const lijst = kies.length ? kies : past.length ? past : ["diner"];
  return lijst.find((m) => !voorbij(vandaag(), m)) || lijst.at(-1);
}

// De rest van een kookbeurt op het menu (gerechten met van = die id).
export const restenVan = (gerechten, id) => gerechten.filter((g) => g.van === id);
const som = (lijst) => lijst.reduce((s, g) => s + g.porties, 0);

// Wat er van een kookbeurt op het menu gebeurt: {nu, resten (porties), vriezer}. Zonder
// `eten` eet je alles wat niet als rest gepland staat meteen op (zoals vóór het weekrooster).
export function kookVerdeling(g, gerechten) {
  const resten = som(restenVan(gerechten, g.id));
  const nu = Math.max(0, Math.min(g.eten ?? g.porties - resten, g.porties - resten));
  return { nu, resten, vriezer: Math.max(0, g.porties - nu - resten) };
}

// De kookbeurt van een recept op het menu (niet: een rest of een portie uit de voorraad), de vroegste eerst.
export const kookbeurtOpMenu = (data, id) => data.menu.gerechten
  .filter((g) => g.recept === id && !g.van && g.uit !== "voorraad" && !g.gegeten)
  .sort((a, b) => (a.dag || "9").localeCompare(b.dag || "9"))[0];

// ---- Wat "in huis" is zonder hoeveelheid (olie, sauzen, kruiden) raakt ook op ----
// Geschat uit het logboek: alles wat sinds het kopen gekookt is, in gram. Niets hiervan wordt
// opgeslagen; haal je een kookbeurt uit het logboek, dan klopt de schatting vanzelf weer.
const SNUFJE = 1; // gram voor een regel zonder hoeveelheid ("zout", "peper") of zonder gewicht
export const BIJNA_OP = 0.8; // vanaf dit deel van een verpakking: op de boodschappenlijst
export const OP_DAGEN = 14; // zo lang staat iets dat je als "op" markeerde op de boodschappenlijst

// Gram per soort uit alle kookbeurten: Map soort → [[datum, gram]].
const verbruikCache = new WeakMap();
function gekooktVerbruik(data) {
  const lijst = data.logboek.gekookt;
  let m = verbruikCache.get(lijst);
  if (m) return m;
  m = new Map();
  for (const k of lijst) {
    const r = data.recepten[k.recept];
    if (!r) continue;
    for (const [regel, f] of bladRegels(r, data, k.keuze, factorVoor(r, k.porties))) {
      const x = koopVorm(regel, f, data);
      if (!x) continue;
      const g = x.q == null ? null : gram(x.q, x.ing, data.eenheden);
      if (!m.has(x.slug)) m.set(x.slug, []);
      m.get(x.slug).push([k.datum, g ?? SNUFJE]);
    }
  }
  verbruikCache.set(lijst, m);
  return m;
}

// Gram in een gewone verpakking: die van het ingrediënt (fles van 500 ml…), anders de
// vuistregel voor de groep (bewaren.json, "inhoud").
export const inhoud = (ing, data) => verpakkingVan(ing, data.eenheden)?.[1] || bewaren(ing, data).inhoud || null;

// Hoe lang iets dat je ook tussendoor eet meestal meegaat (dagen): de mediaan van de tijd tussen
// je laatste aankopen ervan (logboek.ingekocht; dezelfde dag telt één keer). Daar zit alles in:
// koken, boterhammen en tussendoortjes. null zolang er minder dan twee tussenpozen zijn.
const meeCache = new WeakMap();
export function gaatMee(data, soort) {
  const lijst = data.logboek.ingekocht || [];
  let m = meeCache.get(lijst);
  if (!m) meeCache.set(lijst, (m = new Map()));
  if (m.has(soort)) return m.get(soort);
  const dagen = [...new Set(lijst.filter((x) => soortVan(data, x.ingredient) === soort).map((x) => x.datum))].sort().slice(-7);
  const tussen = dagen.slice(1).map((d, i) => dagenTot(d) - dagenTot(dagen[i])).sort((a, b) => a - b);
  const h = tussen.length >> 1;
  const uit = tussen.length < 2 ? null : tussen.length % 2 ? tussen[h] : (tussen[h - 1] + tussen[h]) / 2;
  m.set(soort, uit);
  return uit;
}

// Aankopen in het logboek zetten (past het logboek-document aan): één regel per soort per dag.
// Geeft de ids van de nieuwe regels (voor "Ongedaan maken").
export function ingekochtLoggen(doc, data, slugs, datum = vandaag()) {
  doc.ingekocht ||= [];
  const ids = [];
  for (const s of new Set(slugs.filter((x) => data.ingredienten[x]).map((x) => soortVan(data, x)))) {
    if (doc.ingekocht.some((x) => x.datum === datum && soortVan(data, x.ingredient) === s)) continue;
    const id = nieuwId();
    ids.push(id);
    doc.ingekocht.push({ id, datum, ingredient: s });
  }
  return ids;
}

// Welk deel van een partij "in huis" (zonder hoeveelheid) naar schatting al gebruikt is
// (0 = vol, 1 = op), of null als dat niet te zeggen is. Telt vanaf het kopen, of vanaf
// `geteld` (gezet bij "nog genoeg"). Wat je ook tussendoor eet (met of zonder hoeveelheid):
// de dagen sinds het kopen tegen hoe lang het meestal meegaat, op dag `dag`.
export function geschatGebruikt(p, data, dag = vandaag()) {
  if (tussendoor(data, p.ingredient)) {
    const n = gaatMee(data, soortVan(data, p.ingredient));
    const vanaf = p.geteld || p.gekocht;
    const ritme = n && vanaf ? Math.max(0, dagenTot(dag) - dagenTot(vanaf)) / n : null;
    // Met een hoeveelheid, en gekocht in een verpakking (pot, bak, zak): minstens wat er van één
    // verpakking al uit is (1 − hoeveel nog ÷ verpakking), zodat een bijna lege pot ook "bijna op?"
    // is voordat de app je koopritme kent. Losse groente heeft geen verpakking: dan alleen het ritme.
    const ing = p.hoeveelheid != null ? ingVan(data, p.ingredient) : null;
    const vol = ing && verpakkingVan(ing, data.eenheden)?.[1];
    const g = vol ? gram(p, ing, data.eenheden) : null;
    const leeg = g != null ? Math.max(0, 1 - g / vol) : null;
    return ritme == null ? leeg : leeg == null ? ritme : Math.max(ritme, leeg);
  }
  if (p.hoeveelheid != null) return null;
  const ing = ingVan(data, p.ingredient);
  const vol = ing && inhoud(ing, data);
  if (!vol) return null;
  const vanaf = p.geteld || p.gekocht || "";
  const g = (gekooktVerbruik(data).get(soortVan(data, p.ingredient)) || [])
    .reduce((s, [datum, x]) => (datum >= vanaf ? s + x : s), 0);
  return g / vol;
}

// Kruiden en specerijen: hooguit eens per zoveel dagen (na het kopen, of na "nog genoeg") de vraag
// "nog genoeg?". De schatting is bij potjes grof, en een herinnering af en toe is genoeg.
export const NAKIJKEN_DAGEN = 30;

// Is deze soort (alle partijen "in huis") naar schatting bijna op (op dag `dag`)? Geeft het
// geschatte deel, of null. Wat je ook tussendoor eet: ook partijen met een hoeveelheid.
export function bijnaOp(partijen, data, dag = vandaag()) {
  if (!partijen.length) return null;
  if (!tussendoor(data, partijen[0].ingredient) && partijen.some((p) => p.hoeveelheid != null)) return null;
  const ing = ingVan(data, soortVan(data, partijen[0].ingredient));
  if (!ing || ing.altijd_in_huis) return null;
  if (ing.verwaarloosbaar && partijen.some((p) => (p.geteld || p.gekocht) && dagenTot(p.geteld || p.gekocht) > -NAKIJKEN_DAGEN)) return null;
  const f = partijen.map((p) => geschatGebruikt(p, data, dag));
  if (f.some((x) => x == null)) return null;
  const min = Math.min(...f);
  return min >= BIJNA_OP ? min : null;
}

// Vaste voorraad ("altijd minstens 2 pakken kikkererwten in huis"), per soort:
// {soort: {hoeveelheid, eenheid}} uit instellingen.json.
export const minimumVan = (data, slug) => (data.instellingen.minimum || {})[soortVan(data, slug)] || null;

// De boodschappenlijst: één item per ingrediënt, voor alles op het menu, plus de vaste
// voorraad aanvullen, plus wat "in huis" is maar naar schatting bijna op (`bijnaOp`): dat
// krijgt status "nakijken" (de vraag "nog genoeg?", nog niet om te kopen).
// Status per item: "kopen", "nakijken", "genoeg" of "onzeker" (zie vergelijk).
// Zelfgemaakte onderdelen die al klaarstaan (crispy tofu in de koelkast) gaan eerst; die
// staan in lijst.onderdelen. Verse dingen die pas later in de week nodig zijn krijgen `later`:
// de dag vanaf wanneer je ze kunt kopen zonder dat ze bederven.
export function boodschappenlijst(data) {
  const reis = vakantieVan(data);
  // Vlak voor en tijdens een vakantie: wat niet voor een gerecht is (vaste voorraad, bijna op, op)
  // alleen als het de reis overleeft; de rest wacht tot je terug bent (`naVakantie`).
  const mager = reis && (reis.aanloop || reis.weg);
  const onderdelen = bewaardeOnderdelen(data);
  const items = [];
  const m = benodigd(teKoken(data), data, onderdelen);
  const leeg = (s) => ({ slug: s, ing: ingVan(data, s), nodig: [], zonderHoeveelheid: false, recepten: new Set(), dag: vandaag() });
  // Vaste voorraad komt bovenop wat het menu nodig heeft.
  for (const [slug, q] of Object.entries(data.instellingen.minimum || {})) {
    if (!data.ingredienten[slug]) continue;
    const s = soortVan(data, slug);
    if (!m.has(s)) m.set(s, leeg(s));
    const x = m.get(s);
    x.minimum = q;
    optellen(x.nodig, { ...q }, x.ing, data.eenheden);
  }
  // Wat zonder hoeveelheid in huis is (en wat je ook tussendoor eet), ook als het niet op het
  // menu staat (misschien bijna op).
  for (const p of data.voorraad.ingredienten) {
    const s = soortVan(data, p.ingredient);
    if ((p.hoeveelheid == null || tussendoor(data, s)) && data.ingredienten[p.ingredient] && !m.has(s)) m.set(s, leeg(s));
  }
  // Wat je de laatste twee weken als "op" hebt gemarkeerd en nog niet opnieuw in huis is.
  const grens = plusDagen(vandaag(), -(OP_DAGEN - 1));
  for (const o of data.logboek.opgemaakt || []) {
    if (o.datum < grens || o.niet_kopen || !data.ingredienten[o.ingredient]) continue;
    const s = soortVan(data, o.ingredient);
    if (partijenVan(data, s).length) continue;
    if (!m.has(s)) m.set(s, leeg(s));
    m.get(s).opgemaakt = o.datum;
  }
  for (const x of m.values()) {
    if (x.ing?.altijd_in_huis) continue; // water
    const partijen = partijenVan(data, x.slug);
    let v = vergelijk(x.nodig, partijen, data);
    // Wat je ook tussendoor eet: bijna op op de dag dat het menu het nodig heeft?
    const op = bijnaOp(partijen, data, x.recepten.size ? x.dag : vandaag());
    if (op != null && v.status !== "kopen") v = { status: "nakijken", rest: [], bijnaOp: op };
    // Niet voor het menu en niets te kopen of na te kijken: hoort niet op deze lijst.
    if (!x.recepten.size && v.status !== "kopen" && v.status !== "nakijken") continue;
    const houdbaar = bewaren(x.ing, data).dagen;
    if (mager && !x.recepten.size && plusDagen(vandaag(), houdbaar) < reis.terug) {
      items.push({ ...x, ...v, partijen, later: reis.terug, naVakantie: true, sleutel: sleutelIng(x.slug) });
      continue;
    }
    const later = v.status === "kopen" && !x.minimum && op == null && dagenTot(x.dag) > houdbaar
      ? plusDagen(x.dag, -houdbaar) : null;
    items.push({ ...x, ...v, partijen, later, sleutel: sleutelIng(x.slug) });
  }
  items.onderdelen = onderdelen.gebruikt;
  items.thuis = reis?.thuis ? meestalInHuis(data, items) : [];
  return items;
}

// Terug van vakantie: wat je geregeld koopt (gaatMee: een vast ritme, de laatste 60 dagen nog
// gekocht) en nu niet in huis is, en nog niet op de lijst staat. Voorstellen, geen lijst: alleen
// jij weet of je het nodig hebt. [{slug, ing}]
function meestalInHuis(data, items) {
  const opLijst = new Set([...items.filter((x) => x.status === "kopen" || x.status === "nakijken").map((x) => x.slug),
    ...data.boodschappen.extra.filter((x) => x.ingredient && data.ingredienten[x.ingredient]).map((x) => soortVan(data, x.ingredient))]);
  const grens = plusDagen(data.instellingen.vakantie.vertrek, -60);
  const laatst = new Map();
  for (const x of data.logboek.ingekocht || []) {
    if (!data.ingredienten[x.ingredient]) continue;
    const s = soortVan(data, x.ingredient);
    if (!(laatst.get(s) >= x.datum)) laatst.set(s, x.datum);
  }
  return [...laatst].filter(([s, d]) => d >= grens && !opLijst.has(s) && !partijenVan(data, s).length
      && !ingVan(data, s)?.altijd_in_huis && gaatMee(data, s) != null)
    .map(([s]) => ({ slug: s, ing: ingVan(data, s) }))
    .sort((a, b) => a.ing.naam.localeCompare(b.ing.naam, "nl"));
}

// Geschatte prijs van wat je koopt (lijst hoeveelheden of verpakkingen), of null zonder prijs.
export function prijsVan(lijst, ing, eenheden) {
  if (ing?.prijs_per_kg == null || !lijst.length) return null;
  let g = 0;
  for (const q of lijst) {
    const x = gram(q, ing, eenheden);
    if (x == null) return null;
    g += x;
  }
  return (g / 1000) * ing.prijs_per_kg;
}

// Afronden zoals je het opschrijft: grammen hele getallen, stuks en verpakkingen op kwarten.
export function rond(v, eenheid, eenheden = {}) {
  if (eenheid === "stuk" || eenheden[eenheid]?.verpakking) return Math.round(v * 4) / 4;
  if (eenheid === "g" || eenheid === "ml") return Math.round(v);
  return Math.round(v * 100) / 100;
}

// "240g", "1,5kg", "2 stuks", "3 blokken", "1½ el"; meerdere hoeveelheden met " + ".
// Met `ing` krijgen stuks de naam van het ingrediënt als die er is ("4 teentjes" knoflook).
export function toonHoeveelheid(lijst, eenheden = {}, ing = null) {
  return lijst.map((q) => {
    const v = q.hoeveelheid;
    if ((q.eenheid === "g" || q.eenheid === "ml") && v >= 1000) return `${nl(v / 1000, 2)}${q.eenheid === "g" ? "kg" : "l"}`;
    if (q.eenheid === "stuk" && ing?.stuknaam) return `${breuk(v)} ${ing.stuknaam[v > 1 ? 1 : 0]}`;
    if (q.eenheid === "stuk" || eenheden[q.eenheid]?.verpakking) {
      return `${breuk(v)} ${v > 1 ? eenheden[q.eenheid]?.meervoud || q.eenheid : q.eenheid}`;
    }
    return hoeveelheid(q);
  }).join(" + ");
}

// Eén partij als tekst: "3 blokken (1,5kg)", "1 net (±10 stuks)", "200g open", "in huis".
export function toonPartij(p, data) {
  if (p.hoeveelheid == null) return "in huis";
  const { eenheden } = data;
  const ing = ingVan(data, p.ingredient);
  let t = toonHoeveelheid([p], eenheden, ing);
  if (eenheden[p.eenheid]?.verpakking && ing) {
    const stuks = perStuk(ing) && ing.gram_per?.stuk ? omrekenen(p, "stuk", ing, eenheden) : null;
    const g = gram(p, ing, eenheden);
    if (stuks != null) t += ` (±${toonHoeveelheid([{ hoeveelheid: Math.round(stuks), eenheid: "stuk" }], eenheden, ing)})`;
    else if (g != null) t += ` (${toonHoeveelheid([{ hoeveelheid: g, eenheid: "g" }])})`;
  }
  if (tussendoor(data, p.ingredient)) t = `hooguit ${t}`; // je eet er ook tussendoor van
  return p.geopend ? `${t} open` : t;
}
export const toonPartijen = (lijst, data) =>
  lijst.length ? lijst.map((p) => toonPartij(p, data)).join(" + ") : "op";

// Volgorde van opmaken: eerst wat al open is, dan de oudste dichte partij.
const opmaakVolgorde = (a, b) => (a.geopend ? 0 : 1) - (b.geopend ? 0 : 1)
  || (a.geopend || a.gekocht || "").localeCompare(b.geopend || b.gekocht || "");

// Haalt `nodig` uit de partijen van één ingrediënt, zoals in een echte keuken: eerst wat al
// open is, dan een dichte verpakking die binnen een paar dagen op moet, dan de dichte partij
// waarvan het minst open overblijft (400 g kikkererwten: de pot van 400 g, niet twee pakken van
// 230 g), bij gelijkspel de oudste. Wordt een verpakking (of een ui, een aubergine) maar half
// gebruikt, dan wordt de rest een open partij, op de plek waar die na openen hoort.
// De partijen mogen van verschillende merken van dezelfde soort zijn; elke partij rekent met
// zijn eigen merk. Een zak uien of een net citroenen gaat niet open: die wordt losse stuks
// (zie uitpakken), en wat in gram over is (aardappelen, wortelen) blijft dicht.
// Geeft {partijen: nieuwe lijst, gelukt: of er iets afgeboekt kon worden}.
export function afboeken(partijen, nodig, data, datum = vandaag()) {
  const { eenheden } = data;
  const lijst = partijen.map((p) => ({ ...p }));
  const volgorde = lijst.filter((p) => p.hoeveelheid != null).sort(opmaakVolgorde);
  // Wat gauw op moet, gezien vanaf de kookdag (in het weekplan kan die na vandaag liggen).
  const vanaf = dagenTot(datum > vandaag() ? datum : vandaag());
  const gauw = (p) => { const d = opTegen(p, data); return !!d && dagenTot(d) - vanaf <= GAUW; };
  // Hoeveel er (in de eenheid van q) open overblijft als je `rest` uit p haalt, of null als p
  // het niet alleen kan. Wat open niet bederft (pasta, rijst) telt als 0: dan gewoon de oudste.
  // Rekent op een kopie: p zelf verandert niet.
  const openOver = (p, rest, q) => {
    const ing = ingVan(data, p.ingredient);
    if (!ing || !(p.hoeveelheid > 0)) return null;
    const x = { ...p };
    uitpakken(x, ing, eenheden);
    const beschikbaar = omrekenen({ hoeveelheid: x.hoeveelheid, eenheid: x.eenheid }, q.eenheid, ing, eenheden);
    if (beschikbaar == null || beschikbaar < rest - 1e-9) return null;
    if (!bederftOpen(ing, data)) return 0;
    if (!telbaar(x.eenheid, eenheden)) return perStuk(ing) ? 0 : beschikbaar - rest;
    const neemP = (rest / beschikbaar) * x.hoeveelheid;
    return ((Math.ceil(neemP - 1e-6) - neemP) * beschikbaar) / x.hoeveelheid;
  };
  let gelukt = false;
  for (const q of nodig) {
    let rest = q.hoeveelheid;
    const gehad = new Set();
    while (rest > 1e-9) {
      const kandidaten = volgorde.filter((p) => !gehad.has(p) && p.hoeveelheid > 0);
      let p = kandidaten.find((x) => x.geopend) || kandidaten.find(gauw);
      if (!p) {
        const passend = kandidaten.map((x) => [x, openOver(x, rest, q)]).filter(([, o]) => o != null);
        p = passend.reduce((a, b) => (b[1] < a[1] - 1e-6 ? b : a), passend[0] || [kandidaten[0]])[0];
      }
      if (!p) break;
      gehad.add(p);
      const ing = ingVan(data, p.ingredient);
      if (!ing) continue;
      const b = bewaren(ing, data);
      uitpakken(p, ing, eenheden);
      const beschikbaar = omrekenen({ hoeveelheid: p.hoeveelheid, eenheid: p.eenheid }, q.eenheid, ing, eenheden);
      if (beschikbaar == null || beschikbaar <= 0) continue;
      gelukt = true;
      const neem = Math.min(rest, beschikbaar);
      const neemP = (neem / beschikbaar) * p.hoeveelheid; // in de eenheid van de partij
      rest -= neem;
      if (!p.geopend && telbaar(p.eenheid, eenheden)) {
        // Hele verpakkingen/stuks aanbreken; wat overblijft wordt een open partij. Niet meer dan
        // er is: een dichte partij van "¼ pot" heeft maar een kwart pot om aan te breken.
        const heel = Math.min(Math.ceil(neemP - 1e-6), p.hoeveelheid);
        const over = heel - neemP;
        p.hoeveelheid -= heel;
        if (over > 0.02) {
          const doel = basisVan(q.eenheid, eenheden)[0];
          const inBasis = p.eenheid !== "stuk" && (doel === "g" || doel === "ml")
            ? omrekenen({ hoeveelheid: over, eenheid: p.eenheid }, doel, ing, eenheden) : null;
          const open = inBasis != null ? { hoeveelheid: rond(inBasis, doel), eenheid: doel }
            : { hoeveelheid: rond(over, p.eenheid, eenheden), eenheid: p.eenheid };
          if (open.hoeveelheid > 0) {
            const nieuw = { id: nieuwId(), ingredient: p.ingredient, ...open,
              // Uit de vriezer (brood, een zak groente): de rest gaat terug de vriezer in.
              plek: p.plek === "vriezer" ? "vriezer" : b.open_plek,
              ...(p.gekocht ? { gekocht: p.gekocht } : {}), ...(p.tht ? { tht: p.tht } : {}), ...(p.plan ? { plan: true } : {}) };
            naOpenen(nieuw, b, datum);
            lijst.push(nieuw);
          }
        }
      } else {
        p.hoeveelheid = rond(p.hoeveelheid - neemP, p.eenheid, eenheden);
        if (p.hoeveelheid > 0 && !p.geopend && !perStuk(ing)) {
          naOpenen(p, b, datum);
          if (p.plek !== "vriezer") p.plek = b.open_plek;
        }
      }
    }
  }
  return { partijen: lijst.filter((p) => p.hoeveelheid == null || p.hoeveelheid > 0.001), gelukt };
}

// Een verpakking openen (zonder te koken): bij meerdere dichte verpakkingen gaat er één
// open; die wordt waar mogelijk in gram omgerekend en verhuist naar de plek na openen.
// Bij een zak/net per stuk (citroenen) is dat aansnijden: de zak wordt losse stuks en er gaat
// er één open; de rest blijft heel.
export function openen(partijen, id, data, datum = vandaag()) {
  const { eenheden } = data;
  const lijst = partijen.map((p) => ({ ...p }));
  const p = lijst.find((x) => x.id === id);
  if (!p || p.geopend) return lijst;
  const ing = ingVan(data, p.ingredient);
  const b = bewaren(ing, data);
  if (perStuk(ing)) {
    uitpakken(p, ing, eenheden);
    if (p.eenheid !== "stuk") return lijst; // in gram: niets om aan te snijden
  }
  let open = p;
  if (telbaar(p.eenheid, eenheden) && p.hoeveelheid > 1) {
    p.hoeveelheid -= 1;
    open = { ...p, id: nieuwId(), hoeveelheid: 1 };
    lijst.push(open);
  }
  if (eenheden[open.eenheid]?.verpakking && open.hoeveelheid != null) {
    const g = omrekenen(open, "g", ing, eenheden);
    if (g != null) Object.assign(open, { hoeveelheid: rond(g, "g"), eenheid: "g" });
  }
  naOpenen(open, b, datum);
  if (open.plek !== "vriezer" || b.open_plek === "vriezer") open.plek = b.open_plek;
  return lijst;
}

// Gekochte boodschappen als nieuwe partij in de voorraad (past `partijen` aan). `slug` mag een
// variant zijn (de pot kikkererwten); `plek` leeg = waar het normaal hoort.
// Komt bij een dichte partij van dezelfde dag, plek en eenheid.
export function inVoorraad(partijen, slug, gekocht, data, datum = vandaag(), plek = null) {
  const { eenheden } = data;
  const ing = ingVan(data, slug);
  if (ing.altijd_in_huis) return;
  const tellen = ing.verwaarloosbaar ? [] : gekocht.filter((q) => voorraadEenheden(eenheden).includes(q.eenheid));
  const q = tellen.length === 1 && tellen.length === gekocht.length ? tellen[0] : null;
  plek ||= standaardPlek(ing, data);
  if (!q) {
    // Hoeveelheid onbekend (een potje kruiden e.d.): "in huis", tenzij er al iets ligt.
    // Ligt het er al zonder hoeveelheid, dan is dit een nieuwe verpakking: opnieuw beginnen met tellen.
    const s = soortVan(data, slug);
    const vanSoort = partijen.filter((p) => soortVan(data, p.ingredient) === s);
    if (!vanSoort.length) partijen.push({ id: nieuwId(), ingredient: slug, plek, gekocht: datum });
    for (const p of vanSoort) {
      if (p.hoeveelheid != null) continue;
      p.gekocht = datum;
      delete p.geteld;
      delete p.geopend;
    }
    return;
  }
  const hv = rond(q.hoeveelheid, q.eenheid, eenheden) || 1;
  const zelfde = partijen.find((p) => p.ingredient === slug && !p.geopend && p.gekocht === datum
    && p.plek === plek && p.eenheid === q.eenheid && p.hoeveelheid != null && !p.tht);
  if (zelfde) zelfde.hoeveelheid = rond(zelfde.hoeveelheid + hv, q.eenheid, eenheden);
  else partijen.push({ id: nieuwId(), ingredient: slug, plek, hoeveelheid: hv, eenheid: q.eenheid, gekocht: datum });
}

// Wat een maaltijd uit de voorraad haalt, per ingrediënt dat in huis is:
// {slug, ing, nodig, voor: partijen nu, na: partijen daarna (null = niet te berekenen)}.
// Met `metOnderdelen` worden bewaarde deelrecepten (crispy tofu…) eerst gebruikt; welke
// staat in uit.onderdelen ([{recept, keer, voor}]). Ook zonder koken (boterhammen): wat je at.
export function verbruik(recept, porties, keuze, data, metOnderdelen = true) {
  const uit = [];
  const onderdelen = metOnderdelen ? bewaardeOnderdelen(data) : null;
  uit.onderdelen = [];
  for (const x of benodigd([{ recept: recept.id, porties, keuze, gegeten: true }], data, onderdelen).values()) {
    const voor = partijenVan(data, x.slug);
    if (!voor.length) continue;
    const metHv = voor.filter((p) => p.hoeveelheid != null);
    if (!metHv.length && x.ing.verwaarloosbaar) continue; // zout, kruiden: blijft gewoon in huis
    const af = metHv.length && x.nodig.length ? afboeken(voor, x.nodig, data) : null;
    uit.push({ slug: x.slug, ing: x.ing, nodig: x.nodig, voor, na: af?.gelukt ? af.partijen : null });
  }
  if (onderdelen) uit.onderdelen = onderdelen.gebruikt;
  return uit;
}

// Gebruikte bewaarde onderdelen uit de porties halen (past `porties` uit voorraad.json aan):
// eerst de koelkast, de oudste eerst. `gebruikt` = [{recept, keer}].
export function onderdelenAfnemen(porties, gebruikt, data) {
  for (const { recept, keer } of gebruikt) {
    const r = data.recepten[recept];
    let rest = r?.porties ? keer * r.porties : keer; // in porties van dat recept
    const volgorde = porties.filter((p) => p.recept === recept)
      .sort((a, b) => (a.plek === "koelkast" ? 0 : 1) - (b.plek === "koelkast" ? 0 : 1) || a.sinds.localeCompare(b.sinds));
    for (const p of volgorde) {
      if (rest <= 1e-9) break;
      const neem = Math.min(rest, p.aantal);
      p.aantal = Math.round((p.aantal - neem) * 100) / 100;
      rest -= neem;
    }
  }
  for (let i = porties.length - 1; i >= 0; i--) if (!(porties[i].aantal > 0.01)) porties.splice(i, 1);
}

// n bewaarde porties van een recept opeten (past `porties` aan): eerst de koelkast, de oudste
// eerst. Geeft wat er genomen is: [{plek, kookId?, aantal}].
export function portiesNemen(porties, recept, n) {
  const uit = [];
  const volgorde = porties.filter((p) => p.recept === recept)
    .sort((a, b) => (a.plek === "koelkast" ? 0 : 1) - (b.plek === "koelkast" ? 0 : 1) || a.sinds.localeCompare(b.sinds));
  for (const p of volgorde) {
    if (n <= 1e-9) break;
    const neem = Math.min(n, p.aantal);
    p.aantal = Math.round((p.aantal - neem) * 100) / 100;
    n -= neem;
    uit.push({ plek: p.plek, ...(p.kookId ? { kookId: p.kookId } : {}), aantal: neem });
  }
  for (let i = porties.length - 1; i >= 0; i--) if (!(porties[i].aantal > 0.01)) porties.splice(i, 1);
  return uit;
}

// ---- Koken vastleggen (het venster "Gekookt" en "Gegeten zoals gepland") ----

// Gram van de partijen met een hoeveelheid, of null als dat niet te zeggen is.
function gramVan(partijen, data) {
  let s = 0;
  for (const p of partijen.filter((x) => x.hoeveelheid != null)) {
    const g = gram(p, ingVan(data, p.ingredient), data.eenheden);
    if (g == null) return null;
    s += g;
  }
  return s;
}

// Een kookbeurt in voorraad.json verwerken (past doc aan): ingrediënten afboeken, gebruikte bewaarde
// onderdelen (crispy tofu…) eruit, en de porties uit `verdeling` in de koelkast/vriezer.
// `alleen`: Set van soorten om af te boeken (de vinkjes in het venster); null = alles wat lukt.
// Een aangevinkte soort die niet af te boeken is, was op: die partijen gaan weg.
// Geeft {afgeboekt, onderdelen}: wat eruit ging, zodat "Uit het logboek halen" het terug kan geven.
export function kookInVoorraad(doc, data, { recept, porties, keuze, datum, kookId, verdeling, metOnderdelen = true, alleen = null }) {
  const zicht = { ...data, voorraad: doc };
  const alles = verbruik(recept, porties, keuze, zicht, metOnderdelen);
  const afgeboekt = [];
  for (const x of alles) {
    if (alleen ? !alleen.has(x.slug) : !x.na) continue;
    const vanSoort = (p) => soortVan(data, p.ingredient) === x.slug;
    const voor = doc.ingredienten.filter(vanSoort);
    const anders = doc.ingredienten.filter((p) => !vanSoort(p));
    if (!x.na) { // aangevinkt als 'op'
      doc.ingredienten = anders;
      for (const p of voor) afgeboekt.push({ ingredient: p.ingredient, ...(p.hoeveelheid != null ? { hoeveelheid: p.hoeveelheid, eenheid: p.eenheid } : {}) });
      continue;
    }
    const na = afboeken(voor, x.nodig, zicht, datum).partijen;
    doc.ingredienten = [...anders, ...na];
    const gv = gramVan(voor, data), gn = gramVan(na, data);
    if (gv != null && gn != null) {
      if (gv - gn >= 1) afgeboekt.push({ ingredient: x.slug, hoeveelheid: Math.round(gv - gn), eenheid: "g" });
    } else {
      for (const q of x.nodig) afgeboekt.push({ ingredient: x.slug, hoeveelheid: rond(q.hoeveelheid, q.eenheid, data.eenheden), eenheid: q.eenheid });
    }
  }
  onderdelenAfnemen(doc.porties, alles.onderdelen, zicht);
  for (const plek of ["koelkast", "vriezer"]) {
    if (verdeling[plek]) {
      doc.porties.push({ id: nieuwId(), recept: recept.id, ...(keuze ? { keuze } : {}), aantal: verdeling[plek], plek, gekookt: datum, sinds: datum, kookId });
    }
  }
  return { afgeboekt, onderdelen: alles.onderdelen.map((o) => ({ recept: o.recept, keer: Math.round(o.keer * 100) / 100 })) };
}

// Wat een kookbeurt uit de voorraad haalde (`afgeboekt`, `onderdelen` uit het logboek) teruggeven
// (past doc aan). Bij een open partij van dezelfde soort komt het erbij (daar kwam het meestal
// vandaan), anders als nieuwe partij, gekocht op de dag van het koken.
export function teruggeven(doc, data, { afgeboekt = [], onderdelen = [] }, datum) {
  const { eenheden } = data;
  for (const a of afgeboekt) {
    const ing = ingVan(data, a.ingredient);
    if (!ing) continue;
    const s = soortVan(data, a.ingredient);
    const vanSoort = doc.ingredienten.filter((p) => soortVan(data, p.ingredient) === s);
    const nieuw = { id: nieuwId(), ingredient: a.ingredient, plek: standaardPlek(ing, data), gekocht: datum };
    if (a.hoeveelheid == null) {
      if (!vanSoort.length) doc.ingredienten.push(nieuw);
      continue;
    }
    const naar = (p) => omrekenen(a, p.eenheid, ingVan(data, p.ingredient), eenheden);
    const open = vanSoort.find((p) => p.geopend && p.hoeveelheid != null && naar(p) != null);
    if (open) {
      open.hoeveelheid = rond(open.hoeveelheid + naar(open), open.eenheid, eenheden);
      continue;
    }
    const e = voorraadEenheden(eenheden).includes(a.eenheid) ? a.eenheid : "g";
    const h = omrekenen(a, e, ing, eenheden);
    if (h > 0) doc.ingredienten.push({ ...nieuw, hoeveelheid: rond(h, e, eenheden), eenheid: e });
  }
  for (const o of onderdelen) {
    const r = data.recepten[o.recept];
    if (!r) continue;
    const aantal = Math.round((r.porties ? o.keer * r.porties : o.keer) * 100) / 100;
    if (aantal > 0) doc.porties.push({ id: nieuwId(), recept: o.recept, aantal, plek: "koelkast", gekookt: datum, sinds: datum });
  }
}

// Na het koken (menu-document, past het aan): de geplande resten van kookbeurt `kookId` worden
// porties "uit de voorraad". Alleen wat echt in de koelkast ging telt (wat je invriest, eet je niet
// deze week), en een rest moet ná de echte kookdag liggen, binnen REST_DAGEN. Resten die niet meer
// kloppen gaan weg; wat dan nog in de koelkast ligt (tot het geplande aantal) krijgt een nieuw vak
// met dezelfde regel als het weekplan (restVoorstel).
export function restenNaKoken(doc, data, kookId, datum, koelkast) {
  const k = doc.gerechten.find((g) => g.id === kookId);
  if (!k) return;
  const resten = restenVan(doc.gerechten, kookId)
    .sort((a, b) => (a.dag || "9").localeCompare(b.dag || "9") || MOMENT_RANG[momentVan(a, data)] - MOMENT_RANG[momentVan(b, data)]);
  let over = Math.min(koelkast, som(resten));
  const houden = [];
  for (const y of resten) {
    if (over <= 0 || !y.dag || y.dag <= datum || dagenTussen(datum, y.dag) > REST_DAGEN) continue;
    y.porties = Math.min(y.porties, over);
    over -= y.porties;
    houden.push(y);
  }
  doc.gerechten = doc.gerechten.filter((g) => g.van !== kookId || houden.includes(g));
  for (const y of houden) {
    delete y.van;
    y.uit = "voorraad";
  }
  if (over <= 0) return;
  const eters = etersPerMaaltijd(data);
  const bezet = houden.map((y) => vakSleutel(y.dag, momentVan(y, data)));
  for (const v of restVoorstel({ ...data, menu: doc }, { ...k, dag: datum }, Math.ceil(over / eters), bezet)) {
    const n = Math.min(eters, over);
    over -= n;
    doc.gerechten.push({ id: nieuwId(), recept: k.recept, porties: n, dag: v.dag, moment: v.moment, uit: "voorraad", ...(k.keuze ? { keuze: k.keuze } : {}) });
  }
}

// Alles in de voorraad dat binnen een paar dagen op moet: [{p, ing, datum, dagen, voorVertrek?}],
// vroegste eerst. In de aanloop van een vakantie: alles wat vóór vertrek op moet (bruikbaarTot);
// `voorVertrek` = staat er alleen daardoor (anders nog niet gauw).
export function gauwOp(data, dagen = null) {
  const v = vakantieVan(data);
  const grens = dagen ?? gauwDagen(data, v);
  return data.voorraad.ingredienten
    .map((p) => {
      const ing = data.ingredienten[p.ingredient];
      const datum = bruikbaarTot(p, data, v);
      const gewoon = opTegen(p, data);
      return { p, ing, datum, dagen: datum ? dagenTot(datum) : null, ...(datum !== gewoon && dagenTot(gewoon) > GAUW ? { voorVertrek: true } : {}) };
    })
    .filter((x) => x.datum && x.dagen <= grens)
    .sort((a, b) => a.datum.localeCompare(b.datum));
}

// Hoe goed past een recept bij de voorraad? Alleen ingrediënten die er echt toe doen
// (met hoeveelheid, geen zout/kruiden). `gauw` = gebruikt iets dat binnen 3 dagen op moet
// (ook aangebroken verpakkingen).
// Optioneel voor een aantal porties en een keuze (de receptpagina); anders het recept zoals het is.
// Met een latere `dag` (een vak in het weekplan) telt "gauw" vanaf die dag: wat dan al bedorven is
// telt niet, wat binnen 3 dagen daarna op moet wel. Zonder dag (of vandaag): vanaf vandaag.
// In het weekplan liggen er ook verpakkingen die het plan zelf koopt (`plan`): wat alleen daardoor
// in huis is, staat in `gepland` (is er nu nog niet, maar kost niets extra), de rest in `ontbreekt`.
export function dekking(recept, data, porties = null, keuze = null, dag = null) {
  let totaal = 0;
  const ontbreekt = [], gauw = [], gepland = [];
  const ref = dag && dag > vandaag() ? dag : null;
  const vanaf = ref ? dagenTot(ref) : 0;
  const v = vakantieVan(data), grens = gauwDagen(data, v); // vóór een vakantie: wat vóór vertrek op moet
  const g = { recept: recept.id, ...(porties != null ? { porties } : {}), ...(keuze ? { keuze } : {}) };
  for (const x of benodigd([g], data, bewaardeOnderdelen(data)).values()) {
    if (x.ing.verwaarloosbaar || (!x.nodig.length && !x.aanwezig)) continue;
    totaal++;
    const partijen = partijenVan(data, x.slug);
    if (vergelijk(x.nodig, partijen, data).status === "kopen") ontbreekt.push(x.ing.naam);
    else if (partijen.some((p) => p.plan) && vergelijk(x.nodig, partijen.filter((p) => !p.plan), data).status === "kopen") gepland.push(x.ing.naam);
    const eerst = partijen.map((p) => ({ p, datum: bruikbaarTot(p, data, v) })).filter((y) => y.datum && (!ref || y.datum >= ref))
      .sort((a, b) => a.datum.localeCompare(b.datum))[0];
    if (eerst && dagenTot(eerst.datum) - vanaf <= grens) {
      gauw.push({ naam: x.ing.naam, datum: eerst.datum, open: !!eerst.p.geopend, ...(eerst.p.plan ? { rest: true } : {}) });
    }
  }
  return { totaal, ontbreekt, gauw, gepland };
}

// Uiterlijk wanneer je een gerecht moet koken (een gerecht van de kooklijst), of null als niets
// haast heeft. Per ingrediënt de laatste dag waarop er nog genoeg van goed is: de partijen van laat
// naar vroeg optellen tot het genoeg is; de datum van de laatste die je nodig hebt telt. Wat je nog
// moet kopen telt als vandaag gekocht (bewaaradvies dicht; klopt precies zodra het gekocht is). Een
// partij zonder hoeveelheid is genoeg; wat al over de datum is, telt als vandaag (zoals op de
// boodschappenlijst). Elk gerecht apart: twee gerechten die dezelfde spinazie willen, zien die allebei.
// Geeft {dag, naam (het ingrediënt dat de datum bepaalt)} of null.
const ZONDER_DATUM = "9999-12-31";
export function kookUiterlijk(g, data) {
  const r = data.recepten[g.recept];
  if (!r || zonderKoken(r, data)) return null;
  const nu = kookDag(g); // vanaf wanneer je het kookt (meestal vandaag)
  const v = vakantieVan(data); // wat tijdens een vakantie over de datum gaat, moet vóór vertrek op
  let uit = null;
  const gerecht = { recept: g.recept, porties: g.porties, ...(g.keuze ? { keuze: g.keuze } : {}) };
  for (const x of benodigd([gerecht], data, bewaardeOnderdelen(data)).values()) {
    if (x.ing.verwaarloosbaar || x.ing.altijd_in_huis || !x.nodig.length) continue;
    // Kook je pas later (vanaf), dan is wat vóór die dag over de datum gaat er niet meer. Voor
    // vandaag blijft het staan: wat al over de datum is, moet juist vandaag op.
    const partijen = partijenVan(data, x.slug).filter((p) => !(nu > vandaag() && bruikbaarTot(p, data, v) < nu));
    const datum = (p) => (p.koop ? bruikbaar(p.datum, data, v) : bruikbaarTot(p, data, v)) || ZONDER_DATUM;
    let dag;
    if (partijen.some((p) => p.hoeveelheid == null)) {
      dag = partijen.filter((p) => p.hoeveelheid == null).map(datum).sort().at(-1);
    } else {
      const v = vergelijk(x.nodig, partijen, data);
      const lijst = [...partijen, ...(v.status === "kopen"
        ? v.rest.map((q) => ({ ...q, ingredient: x.slug, koop: true, datum: plusDagen(nu, bewaren(x.ing, data).dagen) })) : [])]
        .sort((a, b) => datum(b).localeCompare(datum(a)));
      dag = datum(lijst.at(-1));
      for (let n = 1; n <= lijst.length; n++) {
        if (vergelijk(x.nodig, lijst.slice(0, n), data).status === "kopen") continue;
        dag = datum(lijst[n - 1]);
        break;
      }
    }
    if (!dag || dag === ZONDER_DATUM) continue;
    if (dag < nu) dag = nu;
    if (!uit || dag < uit.dag) uit = { dag, naam: x.ing.naam };
  }
  return uit;
}

// kookUiterlijk als tekst: {kort: "uiterlijk wo" of "geen haast", lang: voor de tooltip}. Alleen een
// dag als die vóór of op `tot` valt (het eind van wat je plant); later = geen haast. Met een `vanaf`
// na vandaag (een ruw weekplan voor later) staat die ervoor: "vanaf za, uiterlijk di".
export function uiterlijkTekst(u, tot, vanaf = null) {
  // vandaag, morgen, "wo" binnen een week, daarna "wo 16" (anders is "wo" dubbelzinnig).
  const woord = (d) => {
    const n = dagenTot(d), [wd, dag] = datumNl(d).split(" ");
    return n <= 0 ? "vandaag" : n === 1 ? "morgen" : n < 7 ? wd : `${wd} ${dag}`;
  };
  const later = vanaf && vanaf > vandaag();
  const begin = later ? `Op je kooklijst vanaf ${datumNl(vanaf)}. ` : "";
  if (!u || u.dag > tot) {
    return { kort: later ? `vanaf ${woord(vanaf)}` : "geen haast", lang: `${begin}Geen haast: wat erin gaat, blijft nog wel even goed` };
  }
  const n = dagenTot(u.dag);
  return { kort: `${later ? `vanaf ${woord(vanaf)}, ` : ""}uiterlijk ${woord(u.dag)}`,
    lang: `${begin}Kook uiterlijk ${n <= 1 ? woord(u.dag) : datumNl(u.dag)} (${u.naam.toLowerCase().replace(/\s*\(.*?\)/g, "")} blijft tot dan goed)` };
}

// De keuze (bv. het beleg) waarmee een gerecht gemaakt wordt: wat je zelf koos, anders de eerste
// optie. Staat bij de keuzes "naar_voorraad", dan de optie die het best past bij wat in huis is:
// eerst wat gauw op moet, dan het minst te kopen, dan wat je het langst niet at, dan de volgorde.
// Zo volgen boodschappenlijst, suggesties en logboek de voorraad, zonder dat je kiest.
// Bij "vrij kiezen" (boterhammen) is het een lijst optie-ids: wat je opgaf, anders vrijeGok.
export function kiesKeuze(r, data, gevraagd = null) {
  const opties = r?.keuzes?.opties || [];
  if (!opties.length) return undefined;
  if (r.keuzes.vrij_kiezen) {
    const opgegeven = Array.isArray(gevraagd) || opties.some((o) => o.id === gevraagd);
    return opgegeven ? gekozenOpties(opties, gevraagd).map((o) => o.id) : vrijeGok(r, data);
  }
  if (gevraagd && opties.some((o) => o.id === gevraagd)) return gevraagd;
  if (!r.keuzes.naar_voorraad) return opties[0].id;
  const laatst = {};
  for (const m of data.logboek.maaltijden) {
    if (m.recept === r.id && m.keuze && !(laatst[m.keuze] >= m.datum)) laatst[m.keuze] = m.datum;
  }
  // Vergelijken op volgorde van belang: het eerste verschil beslist.
  const eerder = (a, b) => { for (let j = 0; j < a.length; j++) if (a[j] !== b[j]) return a[j] < b[j]; return false; };
  let beste = null;
  opties.forEach((o, i) => {
    const d = dekking(r, data, null, o.id);
    const k = [-d.gauw.length, d.ontbreekt.length, laatst[o.id] || "", i];
    if (!beste || eerder(k, beste.k)) beste = { id: o.id, k };
  });
  return beste.id;
}

// Is een optie van "vrij kiezen" (één ding: pindakaas, komkommer, hoemoes) in huis, en moet het
// gauw op? Een ingrediënt: er is een partij van (wat je ook tussendoor eet is toch "hooguit"); een
// zelfgemaakt onderdeel: er staat een portie van klaar. {inHuis, gauw, koop: te koop (geen onderdeel)}
export function optieInHuis(optie, data) {
  let inHuis = true, gauw = false, telt = false, koop = true;
  const v = vakantieVan(data), grens = gauwDagen(data, v);
  for (const regel of optie.ingredienten || []) {
    if (regel.recept) {
      koop = false;
      telt = true;
      const p = data.voorraad.porties.filter((x) => x.recept === regel.recept);
      if (!p.length) inHuis = false;
      if (p.some((x) => portieStatus(x).dagen >= BEWAARDAGEN[x.plek] - 1)) gauw = true;
      continue;
    }
    const k = koopVorm(regel, 1, data);
    if (!k || k.ing?.verwaarloosbaar) continue;
    telt = true;
    const partijen = partijenVan(data, k.slug);
    if (!partijen.length) inHuis = false;
    if (partijen.some((p) => { const d = bruikbaarTot(p, data, v); return !!d && dagenTot(d) <= grens; })) gauw = true;
  }
  return { inHuis: telt && inHuis, gauw: telt && inHuis && gauw, koop: telt && koop };
}

// Wat je bij "vrij kiezen" waarschijnlijk neemt, per groep één: wat in huis is (eerst wat gauw op
// moet, dan wat je het langst niet had, dan de volgorde). Is er van een groep niets in huis, dan
// wat je het vaakst nam (zonder zelfgemaakte onderdelen: die koop je niet), zodat het op de
// boodschappenlijst komt. Geeft optie-ids.
export function vrijeGok(r, data) {
  const opties = r.keuzes.opties;
  const laatst = {}, vaak = {};
  for (const m of data.logboek.maaltijden) {
    if (m.recept !== r.id || !Array.isArray(m.keuze)) continue;
    for (const id of m.keuze) {
      vaak[id] = (vaak[id] || 0) + 1;
      if (!(laatst[id] >= m.datum)) laatst[id] = m.datum;
    }
  }
  const uit = [];
  for (const groep of new Set(opties.map(groepVan))) {
    const xs = opties.map((o, i) => ({ o, i, st: optieInHuis(o, data) })).filter((x) => groepVan(x.o) === groep);
    const thuis = xs.filter((x) => x.st.inHuis)
      .sort((a, b) => b.st.gauw - a.st.gauw || (laatst[a.o.id] || "").localeCompare(laatst[b.o.id] || "") || a.i - b.i);
    const koop = xs.filter((x) => x.st.koop).sort((a, b) => (vaak[b.o.id] || 0) - (vaak[a.o.id] || 0) || a.i - b.i);
    const beste = thuis[0] || koop[0];
    if (beste) uit.push(beste.o.id);
  }
  return uit;
}

// De namen van wat je koos, klein: "pindakaas, komkommer" (of de naam van één optie).
export function keuzeNamen(r, keuze) {
  const opties = r?.keuzes?.opties || [];
  if (!opties.length || keuze == null) return "";
  const gekozen = r.keuzes.vrij_kiezen ? gekozenOpties(opties, keuze) : opties.filter((o) => o.id === keuze);
  return gekozen.map((o, i) => (r.keuzes.vrij_kiezen && i ? o.naam.toLowerCase() : o.naam)).join(", ");
}

// Bewaarde (zelfgekookte) porties. Vuistregel voor hoe lang ze goed blijven; daarna
// krijgen ze een waarschuwing. Pas de getallen gerust aan. (Het Voedingscentrum zegt 2 dagen
// voor restjes in de koelkast; 3-4 dagen is de ruimere vuistregel.)
export const BEWAARDAGEN = { koelkast: 4, vriezer: 90 };
export const PORTIE_PLEKKEN = [["koelkast", "Koelkast"], ["vriezer", "Vriezer"]];

// Hoe lang een portie al op zijn huidige plek ligt, en of dat te lang is.
export function portieStatus(p) {
  const dagen = Math.max(0, -dagenTot(p.sinds));
  return { dagen, oud: dagen >= BEWAARDAGEN[p.plek] };
}

// Bewaarde porties, die het eerst op moeten bovenaan: koelkast voor vriezer, oudste eerst.
export function bewaardePorties(data) {
  const rang = (p) => (p.plek === "koelkast" ? 0 : 1);
  return [...data.voorraad.porties].sort((a, b) =>
    rang(a) - rang(b) || a.sinds.localeCompare(b.sinds) || a.gekookt.localeCompare(b.gekookt));
}

// Aantal bewaarde porties per gerecht (varianten bij het basisrecept). {basisId: {koelkast, vriezer}}
export function bewaardPerGerecht(data) {
  const m = {};
  for (const p of data.voorraad.porties) {
    const id = data.recepten[p.recept]?.variant_van || p.recept;
    const x = (m[id] ||= { koelkast: 0, vriezer: 0 });
    x[p.plek] += p.aantal;
  }
  return m;
}

// Maaltijden zonder 'door' zijn van voor de mealprep-functie: die heb je zelf gegeten.
export const zelfGegeten = (m) => m.door !== "ander";

// Laatst zelf gegeten per gerecht. Varianten tellen mee voor het basisrecept.
// Geeft {basisId: {datum, aantal}}.
export function laatstGegeten(data) {
  const m = {};
  for (const e of data.logboek.maaltijden.filter(zelfGegeten)) {
    const id = data.recepten[e.recept]?.variant_van || e.recept;
    const x = (m[id] ||= { datum: e.datum, aantal: 0 });
    x.aantal++;
    if (e.datum > x.datum) x.datum = e.datum;
  }
  return m;
}

// Kenmerken van een gerecht voor afwisseling: categorie (pasta, rijst…), keuken en eiwitbron.
// "Overige gerechten" is een verzamelbak en zegt niets over afwisseling.
export function kenmerken(r, data) {
  const cat = data.categorieen.find((c) => c.id === r.categorie);
  return [...new Set([
    ...(cat && !cat.onderdeel && cat.id !== "overige-gerechten" ? [cat.naam.toLowerCase()] : []),
    ...(r.tags?.keuken || []),
    ...afgeleideTags(r, data).eiwit,
  ])];
}

// Wat er de afgelopen week gegeten is en wat er op het menu staat, geteld per kenmerk:
// Map("italiaans" → 2, "pastagerechten" → 1, "tofu" → 3).
export function dezeWeek(data) {
  const telling = new Map();
  const tel = (rid) => {
    const r = data.recepten[rid];
    if (!r) return;
    for (const k of kenmerken(data.recepten[r.variant_van] || r, data)) telling.set(k, (telling.get(k) || 0) + 1);
  };
  for (const m of data.logboek.maaltijden) if (zelfGegeten(m) && dagenTot(m.datum) >= -6) tel(m.recept);
  // Een rest is hetzelfde gerecht; wat al gegeten is, staat al in het logboek.
  for (const g of data.menu.gerechten) if (!g.van && !g.gegeten) tel(g.recept);
  return telling;
}

// Hoe vaak de kenmerken van een gerecht al voorkomen deze week: {score, meest: [kenmerk, aantal]}.
export function overlap(r, data, week) {
  let score = 0, meest = null;
  for (const k of kenmerken(r, data)) {
    const n = week.get(k) || 0;
    score += n;
    if (n && (!meest || n > meest[1])) meest = [k, n];
  }
  return { score, meest };
}

// Wat je zelf at per dag: {datum: {kcal, eiwit, maaltijden: [{recept, porties}]}}.
// Oude logregels (van voor de mealprep-functie, zonder 'door') betekenden "gekookt voor N";
// die tellen als 1 portie voor jezelf.
export function voedingPerDag(data, vanaf, tot = vandaag()) {
  const dagen = {};
  for (let d = vanaf; d <= tot; d = plusDagen(d, 1)) dagen[d] = { kcal: 0, eiwit: 0, maaltijden: [] };
  for (const m of data.logboek.maaltijden) {
    if (!zelfGegeten(m) || !dagen[m.datum]) continue;
    const r = data.recepten[m.recept];
    if (!r) continue;
    const t = voeding(r, data, m.keuze);
    const porties = m.door ? m.porties || 1 : 1;
    const deel = r.porties ? porties / r.porties : porties;
    dagen[m.datum].kcal += t.kcal * deel;
    dagen[m.datum].eiwit += t.eiwit * deel;
    dagen[m.datum].maaltijden.push({ recept: r, porties });
  }
  return dagen;
}

// Getal dat per dag verandert: om suggesties met gelijke score elke dag anders te schudden.
export function dagwaarde(tekst) {
  let h = 2166136261;
  for (const c of tekst + vandaag()) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

// ---- Weekplan voorstellen ----
// Hoe lang een rest uit de koelkast nog op het menu mag (dagen na het koken).
const REST_DAGEN = BEWAARDAGEN.koelkast;
const dagenTussen = (a, b) => dagenTot(b) - dagenTot(a);
const vakSleutel = (dag, moment) => `${dag}|${moment}`;
const basisId = (data, id) => data.recepten[id]?.variant_van || id;

// Met hoeveel mensen je eet (keuze in het weekplan-venster).
export const etersPerMaaltijd = (data) => data.instellingen.planner?.eters || 1;

// Kookbeurten op het menu waarvan je in vak (dag, moment) een rest kunt eten: eerder gekookt
// (een eerdere dag, hooguit REST_DAGEN ervoor, of eerder op dezelfde dag) en nog niet afgevinkt.
export function restKandidaten(data, dag, moment) {
  return data.menu.gerechten.filter((g) => g.dag && !g.van && g.uit !== "voorraad" && !g.gegeten && data.recepten[g.recept]?.porties
    && !zonderKoken(data.recepten[g.recept], data)
    && (g.dag < dag ? dagenTussen(g.dag, dag) <= REST_DAGEN : g.dag === dag && MOMENT_RANG[momentVan(g, data)] < MOMENT_RANG[moment]))
    .sort((a, b) => a.dag.localeCompare(b.dag) || MOMENT_RANG[momentVan(a, data)] - MOMENT_RANG[momentVan(b, data)]);
}

// Een rest (n porties) van kookbeurt `kookId` in vak (dag, moment) zetten; werkt op het
// menu-document. Wat je bij het koken zelf eet: `eten`, anders (zonder resten) n porties.
// Zijn er niet genoeg porties, dan kook je meer. Geeft {porties, meer} of null.
export function restErbij(doc, kookId, dag, moment, n) {
  const k = doc.gerechten.find((x) => x.id === kookId);
  if (!k) return null;
  const resten = som(restenVan(doc.gerechten, k.id));
  const nu = k.eten ?? (resten ? k.porties - resten : Math.min(n, k.porties));
  const meer = nu + resten + n > k.porties;
  if (meer) k.porties = nu + resten + n;
  doc.gerechten.push({ id: nieuwId(), recept: k.recept, porties: n, dag, moment, van: k.id, ...(k.keuze ? { keuze: k.keuze } : {}) });
  // 'eten' alleen bewaren als er iets naar de vriezer gaat (zie kookVerdeling).
  if (nu + resten + n < k.porties) k.eten = nu; else delete k.eten;
  return { porties: k.porties, meer };
}

// Waar de resten van een kookbeurt `g` (met dag) heen kunnen: de eerstvolgende vrije vakken
// (geen gerecht, geen "elders") binnen REST_DAGEN dagen, bij een moment dat bij het gerecht past
// en dat je laat invullen (weekplan-keuze, anders lunch en avondeten), niet twee keer op een dag.
// Zelfde regel als het weekplan. `bezet`: extra vakken ("dag|moment") die al gekozen zijn.
// Geeft hooguit n vakken [{dag, moment}].
export function restVoorstel(data, g, n, bezet = []) {
  const momenten = (data.instellingen.planner?.momenten || ["lunch", "diner"])
    .filter((m) => momentenVan(data.recepten[g.recept], data).includes(m))
    .sort((a, b) => MOMENT_RANG[a] - MOMENT_RANG[b]);
  const vol = new Set([...bezet, ...data.menu.gerechten.filter((x) => x.dag && x.id !== g.id)
    .map((x) => vakSleutel(x.dag, x.elders ? x.moment : momentVan(x, data)))]);
  const dagenMet = new Set([...bezet.map((s) => s.split("|")[0]), ...data.menu.gerechten
    .filter((x) => x.dag && x.id !== g.id && x.van !== g.id && basisId(data, x.recept) === basisId(data, g.recept)).map((x) => x.dag)]);
  const uit = [];
  const reis = vakantieVan(data);
  for (let na = 1; na <= REST_DAGEN && uit.length < n; na++) {
    const dag = plusDagen(g.dag, na);
    if (dag < vandaag() || dagenMet.has(dag) || isWeg(data, dag, reis)) continue;
    const m = momenten.find((x) => !vol.has(vakSleutel(dag, x)) && !voorbij(dag, x));
    if (m) uit.push({ dag, moment: m });
  }
  return uit;
}

// Een kopie van de gegevens om in te plannen: het menu (alleen wat een recept heeft, of "elders")
// en de voorraad mogen erin veranderen, de rest wordt gedeeld.
function planKopie(data) {
  return { ...data,
    menu: { gerechten: data.menu.gerechten.filter((g) => g.elders || data.recepten[g.recept]) },
    voorraad: { ingredienten: data.voorraad.ingredienten.map((p) => ({ ...p })),
      porties: data.voorraad.porties.map((p) => ({ ...p })) } };
}

// Een kookbeurt in een kopie van de gegevens "uitvoeren" op zijn dag (zonder dag: vandaag):
// ingrediënten en gebruikte onderdelen gaan uit de voorraad van de kopie, zodat het volgende
// gerecht ziet wat er over is. Wat ontbreekt wordt eerst "gekocht" in hele verpakkingen
// (koopInKopie): de rest van een aangebroken pak blijft dan in de kopie liggen, en een gerecht
// een paar dagen later dat het opmaakt, krijgt daar punten voor (zoals voor alles wat gauw op moet).
function kookInKopie(kopie, g) {
  const dag = kookDag(g);
  const onderdelen = bewaardeOnderdelen(kopie);
  for (const x of benodigd([g], kopie, onderdelen).values()) {
    if (!x.nodig.length) continue;
    koopInKopie(kopie, x, dag);
    const vanSoort = (p) => soortVan(kopie, p.ingredient) === x.slug;
    const partijen = kopie.voorraad.ingredienten.filter(vanSoort);
    if (!partijen.some((p) => p.hoeveelheid != null)) continue;
    const af = afboeken(partijen, x.nodig, kopie, dag);
    if (af.gelukt) kopie.voorraad.ingredienten = [...kopie.voorraad.ingredienten.filter((p) => !vanSoort(p)), ...af.partijen];
  }
  onderdelenAfnemen(kopie.voorraad.porties, onderdelen.gebruikt, kopie);
}

// Wat een gerecht in de kopie mist (x uit benodigd), kopen in de verpakkingen die je normaal zou
// nemen (besteVerpakking), gekocht op `dag` en gemerkt met `plan`. Los gekocht (een ui, geen
// verpakking bekend): niets, want dan koop je precies genoeg en blijft er niets over.
function koopInKopie(kopie, x, dag) {
  if (x.ing.verwaarloosbaar || x.ing.altijd_in_huis) return;
  const v = vergelijk(x.nodig, partijenVan(kopie, x.slug), kopie);
  if (v.status !== "kopen") return;
  for (const pak of besteVerpakking(v.rest, x.slug, kopie) || []) {
    kopie.voorraad.ingredienten.push({ id: nieuwId(), ingredient: pak.slug, plek: standaardPlek(ingVan(kopie, pak.slug), kopie),
      hoeveelheid: pak.hoeveelheid, eenheid: pak.eenheid, gekocht: dag, plan: true });
  }
}

// Hoe goed een gerecht nu past: één score voor de suggesties, het kiesvenster en het weekplan,
// zodat een gerecht overal even hoog staat. Lang niet gegeten (tot 60 dagen), afwisseling deze week,
// wat gauw op moet, wat in huis is, en (een duwtje) aanbiedingen.
// ctx: {week: dezeWeek(), laatst: laatstGegeten(), dag?: wanneer je het eet, metVoorraad, cache?: Map}
// Met een latere dag telt "gauw op" vanaf die dag (zie dekking).
// Geeft {score, l: laatst gegeten, dek: dekking, ov: overlap, actie: aanbiedingen}.
export function gerechtScore(r, data, ctx) {
  const l = ctx.laatst[r.id];
  const dek = dekking(r, data, null, null, ctx.dag ?? null);
  const ov = overlap(r, data, ctx.week);
  const dag = ctx.dag || vandaag();
  let score = Math.min(l ? -dagenTot(l.datum) : 60, 60) - 8 * ov.score;
  score += 12 * dek.gauw.filter((x) => dag <= x.datum).length;
  if (ctx.metVoorraad && dek.totaal) score += dek.ontbreekt.length ? -2 * dek.ontbreekt.length : 6;
  const actie = inDeAanbieding(r, data, ctx.dag || plusDagen(vandaag(), 6), ctx.cache);
  score += Math.min(12, 6 * actie.length);
  return { score, l, dek, ov, actie };
}

// Het eerste vrije vak vanaf nu (twee weken vooruit; wat vandaag al voorbij is niet) bij een
// moment dat bij het recept past en dat je plant (weekplan-keuze, anders lunch en avondeten): {dag, moment}.
export function eersteVrijVak(data, recept) {
  const past = momentenVan(recept, data);
  const gepland = data.instellingen.planner?.momenten || ["lunch", "diner"];
  const momenten = MOMENTEN.map(([m]) => m).filter((m) => past.includes(m) && gepland.includes(m));
  const kies = momenten.length ? momenten : past.length ? past : ["diner"];
  const vol = new Set(data.menu.gerechten.filter((g) => g.dag).map((g) => vakSleutel(g.dag, g.elders ? g.moment : momentVan(g, data))));
  const reis = vakantieVan(data);
  for (let n = 0; n < 14; n++) {
    const dag = plusDagen(vandaag(), n);
    if (isWeg(data, dag, reis)) continue;
    const m = kies.find((x) => !vol.has(vakSleutel(dag, x)) && !voorbij(dag, x));
    if (m) return { dag, moment: m };
  }
  return { dag: plusDagen(vandaag(), 1), moment: kies[0] };
}

// Waarom dit gerecht: korte zinnen voor op het voorstel.
export function redenenVoor(r, laatst, dek, metVoorraad, dag, actie = []) {
  const uit = [laatst ? `Laatst gegeten ${geleden(laatst.datum)}` : "Nog niet gegeten"];
  const gauw = dek.gauw.filter((x) => dag <= x.datum);
  // `rest`: de rest van een verpakking die het plan eerder in de week aanbreekt.
  if (gauw.length) uit.push(`Gebruikt ${gauw.map((x) => `${x.rest ? "de rest " : ""}${x.naam.toLowerCase()} (${x.open ? "open, " : ""}${houdbaar(x.datum)})`).join(", ")}`);
  if (metVoorraad && dek.totaal) {
    // Wat het plan zelf al koopt, is er nu nog niet: ook "nog kopen" (al kost het niets extra).
    const mis = [...dek.ontbreekt, ...(dek.gepland || [])];
    const n = mis.length;
    uit.push(!n ? "Alles in huis" : n <= 3 ? `Nog kopen: ${mis.join(", ").toLowerCase()}` : `Nog ${n} van ${dek.totaal} ingrediënten kopen`);
  }
  if (actie.length) uit.push(actieReden(actie));
  return uit;
}

// ---- Aanbiedingen ----
// data/aanbiedingen.json: wat er bij AH en Jumbo in de aanbieding is voor gekoppelde producten
// (het product en de alternatieven van een ingrediënt en zijn varianten), met de prijs per kg.
// Alleen opgehaald als je op de knop drukt (Boodschappen, laptop). Geen bestand = geen
// aanbiedingen, en dan werkt alles gewoon zoals zonder. Elke aanbieding geldt van `vanaf` t/m `tot`.
// Eén regel overal: een aanbieding telt als hij per kg minstens VOORDEEL % goedkoper is dan wat
// je normaal betaalt (de prijs van de soort, dus van de standaardvariant).
export const WINKEL_NAAM = { jumbo: "Jumbo", ah: "AH" };
export const VOORDEEL = 10;
const alleAanbiedingen = (data) => data.aanbiedingen?.aanbiedingen || [];
export const heeftAanbiedingen = (data) => alleAanbiedingen(data).some((a) => a.tot >= vandaag());
export const aanbiedingTekst = (a) => `${WINKEL_NAAM[a.winkel] || a.winkel}: ${a.actie}`;
// De gewone prijs per kg waarmee een aanbieding vergeleken wordt (of null).
export const normaalPrijs = (data, a) => ingVan(data, soortVan(data, a.ingredient))?.prijs_per_kg ?? null;
// Hoeveel procent goedkoper dan normaal (0 als dat niet te zeggen is).
export function voordeelVan(data, a) {
  const normaal = normaalPrijs(data, a);
  return a.per_kg > 0 && normaal > 0 ? (1 - a.per_kg / normaal) * 100 : 0;
}

// Aanbiedingen die tellen voor een soort en ergens tussen `van` en `tot` gelden, grootste voordeel eerst.
export function aanbiedingenVan(data, slug, van = vandaag(), tot = van) {
  return alleAanbiedingen(data)
    .filter((a) => data.ingredienten[a.ingredient] && soortVan(data, a.ingredient) === slug && a.vanaf <= tot && a.tot >= van)
    .map((a) => ({ a, v: voordeelVan(data, a) }))
    .filter((x) => x.v >= VOORDEEL)
    .sort((x, y) => y.v - x.v)
    .map((x) => x.a);
}

// De ingrediënten van een recept die ertoe doen (geen zout en kruiden): [{slug, naam}].
function soortenVan(r, data, cache) {
  if (cache?.has(r.id)) return cache.get(r.id);
  const uit = [...benodigd([{ recept: r.id }], data).values()]
    .filter((x) => !x.ing.verwaarloosbaar).map((x) => ({ slug: x.slug, naam: x.ing.naam }));
  cache?.set(r.id, uit);
  return uit;
}

// Wat er van een recept in de aanbieding is als je tussen vandaag en `dag` boodschappen doet:
// [{naam, a}]. `cache` (een Map) scheelt rekenwerk als je dit voor veel vakken vraagt.
export function inDeAanbieding(r, data, dag = plusDagen(vandaag(), 6), cache = null) {
  if (!heeftAanbiedingen(data)) return [];
  return soortenVan(r, data, cache)
    .map(({ slug, naam }) => ({ naam, a: aanbiedingenVan(data, slug, vandaag(), dag)[0] }))
    .filter((x) => x.a);
}

// Kort, voor op een kaart: [{naam, procent (goedkoper dan normaal), uitleg}], grootste voordeel eerst.
export const actieKort = (actie, data) => actie.map((x) => ({
  naam: x.naam.replace(/\s*\(.*?\)/g, "").toLowerCase(),
  procent: Math.round(voordeelVan(data, x.a)),
  uitleg: `${aanbiedingTekst(x.a)}, t/m ${datumNl(x.a.tot)}`,
})).sort((a, b) => b.procent - a.procent);
// Eén regel, voor de redenen bij een voorstel: "Aanbieding: tofu, aardappelen".
export const actieReden = (actie) => `Aanbieding: ${actie.map((x) => x.naam.replace(/\s*\(.*?\)/g, "").toLowerCase()).join(", ")}`;

// "Slim inslaan": wat nu in de aanbieding is, lang goed blijft (kast, vriezer) en wat je echt
// gebruikt (vaste voorraad, of in iets wat je de laatste 60 dagen kookte). Niet wat al op de
// lijst staat (daar staat de aanbieding al bij). Hooguit 3, grootste voordeel eerst.
export function koopAdvies(data, lijst) {
  if (!heeftAanbiedingen(data)) return [];
  const opLijst = new Set(lijst.filter((x) => x.status === "kopen").map((x) => x.slug));
  const gebruikt = new Set(Object.keys(data.instellingen.minimum || {}).map((s) => soortVan(data, s)));
  const grens = plusDagen(vandaag(), -60);
  const gezien = new Set();
  for (const k of data.logboek.gekookt || []) {
    if (k.datum < grens || gezien.has(k.recept) || !data.recepten[k.recept]) continue;
    gezien.add(k.recept);
    for (const s of soortenVan(data.recepten[k.recept], data)) gebruikt.add(s.slug);
  }
  const uit = [];
  for (const slug of gebruikt) {
    const ing = ingVan(data, slug);
    if (!ing || opLijst.has(slug)) continue;
    const b = bewaren(ing, data);
    if (!(b.plek === "vriezer" || b.dagen >= 30)) continue;
    // Ook wat over een paar dagen begint (Jumbo wisselt op woensdag, AH op maandag).
    const a = aanbiedingenVan(data, slug, vandaag(), plusDagen(vandaag(), 3))[0];
    if (a) uit.push({ slug, ing, a });
  }
  return uit.sort((x, y) => voordeelVan(data, y.a) - voordeelVan(data, x.a)).slice(0, 3);
}

// Stelt een menu voor de komende dagen voor. Niets wordt opgeslagen.
// opties: {begin, dagen, eters, momenten: welke vakken invullen, uitgesloten: Set recepten,
//   vast: voorstellen die blijven staan (uit een vorige ronde; met aan: false = afgewezen,
//   dat vak blijft dan leeg), ronde: 0, 1, 2… ("Opnieuw voorstellen" geeft een ander plan)}.
// Geeft [{tid, recept, porties, dag, moment, keuze?, eten?, van?, uit?, menuId?, redenen}]:
//   een kookbeurt (eten = porties bij die maaltijd), een rest daarvan (van = tid van de
//   kookbeurt), een bewaarde portie uit de koelkast (uit: "voorraad"), of een gerecht dat al op
//   je kooklijst stond (menuId = zijn id op het menu; het krijgt hier alleen een vak).
// Werkwijze: eerst wat al gekookt in de koelkast ligt; dan wat al op je kooklijst staat (eerst
// wat het eerst gekookt moet); dan per vak, in volgorde van de tijd, het gerecht met de beste score
// (lang niet gegeten, afwisseling, wat gauw op moet, wat in huis is); de porties die overblijven
// gaan naar volgende lunches/avondeten binnen 3 dagen. De voorraad wordt intussen "gekookt" op de
// dag van elk gerecht (kookInKopie), met hele verpakkingen voor wat ontbreekt.
// Een ruw weekplan (alleen welke gerechten, zonder dag) is dit plan zonder de vakken: zie weekplan.js.
export function stelPlanVoor(data, opties = {}) {
  const { begin = vandaag(), dagen = 7, eters = 1, momenten = ["lunch", "diner"], vast = [], ronde = 0 } = opties;
  const uitgesloten = new Set(opties.uitgesloten || []);
  const dagLijst = Array.from({ length: dagen }, (_, n) => plusDagen(begin, n));
  const volgorde = MOMENTEN.map(([m]) => m).filter((m) => momenten.includes(m));
  // `alleen`: ["dag|moment", …] = alleen deze vakken invullen (na "Ik eet hier niet").
  const alleen = opties.alleen && new Set(opties.alleen);
  const reis = vakantieVan(data); // dagen dat je weg bent, plant het niet
  const vakken = dagLijst.flatMap((dag) => volgorde.map((moment) => ({ dag, moment })))
    .filter((v) => (!alleen || alleen.has(vakSleutel(v.dag, v.moment))) && !voorbij(v.dag, v.moment) && !isWeg(data, v.dag, reis));

  // Werken op een kopie: het menu krijgt de voorstellen erbij, de voorraad raakt op.
  // "Elders" (geen recept) houdt alleen zijn vak bezet.
  const kopie = planKopie(data);
  const bezet = new Set();
  const gebruikt = new Set(); // basisrecepten die al op het menu of in dit plan staan
  const opDag = new Set(); // "dag|basisrecept": niet twee keer hetzelfde op één dag
  const neem = (g) => {
    if (g.dag) bezet.add(vakSleutel(g.dag, momentVan(g, data)));
    if (g.elders) return;
    gebruikt.add(basisId(data, g.recept));
    if (g.dag) opDag.add(`${g.dag}|${basisId(data, g.recept)}`);
  };
  for (const g of kopie.menu.gerechten) neem(g);
  // Wat al gepland is, gaat al van de voorraad af, in volgorde van de dag (de kooklijst: vandaag).
  for (const g of teKoken(kopie).sort((a, b) => (a.dag || "").localeCompare(b.dag || ""))) kookInKopie(kopie, g);
  const uitVoorraadGepland = new Map();
  for (const g of kopie.menu.gerechten) {
    if (g.uit === "voorraad" && !g.gegeten) uitVoorraadGepland.set(g.recept, (uitVoorraadGepland.get(g.recept) || 0) + g.porties);
  }

  const uit = [];
  let teller = 0;
  const tid = () => `${opties.sleutel || `v${ronde}`}-${++teller}`; // sleutel: uniek per aanroep
  // Vorige ronde: blijft staan. Afgewezen vakken (✗ = "hier eet ik niet") blijven leeg; het
  // gerecht zelf mag nog wel ergens anders ("Ander gerecht" sluit een gerecht uit).
  // Een gerecht van de kooklijst (menuId) staat al op het menu en is hierboven al gekookt: niet
  // nog eens koken of meetellen voor de afwisseling.
  for (const v of vast) {
    bezet.add(vakSleutel(v.dag, v.moment));
    if (v.aan !== false) {
      neem(v);
      if (!v.van && !v.uit && !v.menuId) kookInKopie(kopie, v);
      if (v.uit === "voorraad") uitVoorraadGepland.set(v.recept, (uitVoorraadGepland.get(v.recept) || 0) + v.porties);
      if (!v.menuId) kopie.menu.gerechten.push({ ...v, id: v.tid });
    }
    uit.push(v);
  }
  const vrij = (dag, moment) => !bezet.has(vakSleutel(dag, moment));
  // De rest van kookbeurt `kook`: volgende vakken waar het gerecht bij past, binnen een paar dagen,
  // niet twee keer op een dag.
  const zetResten = (kook, r, keuze) => {
    let rest = kook.porties - kook.eten;
    const past = momentenVan(r, data);
    const basis = basisId(data, r.id);
    for (const v of vakken) {
      if (rest <= 0) break;
      const na = dagenTussen(kook.dag, v.dag);
      if (na < 1 || na > REST_DAGEN || !past.includes(v.moment) || !vrij(v.dag, v.moment) || opDag.has(`${v.dag}|${basis}`)) continue;
      const n = Math.min(eters, rest);
      const g = { tid: tid(), recept: r.id, porties: n, dag: v.dag, moment: v.moment, van: kook.tid, ...(keuze ? { keuze } : {}), redenen: [] };
      neem(g);
      kopie.menu.gerechten.push({ ...g, id: g.tid });
      uit.push(g);
      rest -= n;
    }
  };

  // 1. Wat al gekookt in de koelkast ligt eerst opeten (de vriezer blijft staan).
  const inKoelkast = new Map();
  for (const p of bewaardePorties(kopie)) {
    if (p.plek !== "koelkast" || !momentenVan(data.recepten[p.recept], data).length) continue;
    inKoelkast.set(p.recept, (inKoelkast.get(p.recept) || 0) + p.aantal);
  }
  for (const [recept, aantal] of inKoelkast) {
    let rest = aantal - (uitVoorraadGepland.get(recept) || 0);
    const past = momentenVan(data.recepten[recept], data);
    for (const vak of vakken) {
      if (rest < 0.5) break;
      if (!past.includes(vak.moment) || !vrij(vak.dag, vak.moment) || opDag.has(`${vak.dag}|${basisId(data, recept)}`)) continue;
      const n = Math.min(eters, Math.round(rest));
      const g = { tid: tid(), recept, porties: n, dag: vak.dag, moment: vak.moment, uit: "voorraad", redenen: ["Ligt al klaar in de koelkast"] };
      neem(g);
      kopie.menu.gerechten.push({ ...g, id: g.tid });
      uit.push(g);
      rest -= n;
    }
  }

  // 1b. Wat al op je kooklijst staat (zonder dag) krijgt eerst een vak, wat het eerst gekookt moet
  // het eerst: anders plant het voorstel er nog eens zoveel eten bij.
  const alIn = new Set(vast.map((v) => v.menuId).filter(Boolean));
  const lijst = kookLijst(data).filter((g) => !alIn.has(g.id))
    .map((g) => ({ g, uiterlijk: kookUiterlijk(g, data)?.dag || ZONDER_DATUM }))
    .sort((a, b) => a.uiterlijk.localeCompare(b.uiterlijk));
  for (const { g } of lijst) {
    const r = data.recepten[g.recept];
    const past = momentenVan(r, data);
    const vak = vakken.find((v) => past.includes(v.moment) && vrij(v.dag, v.moment) && !(g.vanaf > v.dag)
      && !opDag.has(`${v.dag}|${basisId(data, r.id)}`));
    if (!vak) continue;
    const kook = { tid: tid(), menuId: g.id, recept: g.recept, porties: g.porties, eten: Math.min(eters, g.porties),
      dag: vak.dag, moment: vak.moment, ...(g.keuze ? { keuze: g.keuze } : {}), redenen: ["Staat al op je kooklijst"] };
    neem(kook);
    uit.push(kook);
    if (r.porties && !zonderKoken(r, data)) zetResten(kook, r, g.keuze);
  }

  // 2. Per vak het beste gerecht kiezen, en de rest ervan verdelen.
  const onderdeel = new Set(data.categorieen.filter((c) => c.onderdeel).map((c) => c.id));
  const kandidaten = Object.values(data.recepten).filter((r) => !r.variant_van && !onderdeel.has(r.categorie) && r.porties);
  const laatst = laatstGegeten(data);
  const metVoorraad = data.voorraad.ingredienten.length > 0;
  const ruis = ronde ? 15 : 3; // bij "opnieuw voorstellen" mag het meer verschillen
  const soorten = new Map(); // ingrediënten per recept, voor de aanbiedingen
  for (const vak of vakken) {
    if (!vrij(vak.dag, vak.moment)) continue;
    const week = dezeWeek(kopie);
    let beste = null;
    for (const r of kandidaten) {
      if (gebruikt.has(r.id) || uitgesloten.has(r.id) || !momentenVan(r, data).includes(vak.moment)) continue;
      const s = gerechtScore(r, kopie, { week, laatst, dag: vak.dag, metVoorraad, cache: soorten });
      const score = s.score + (dagwaarde(`${r.id}|${ronde}|${vak.dag}|${vak.moment}`) % 1000) / 1000 * ruis;
      if (!beste || score > beste.score) beste = { r, ...s, score };
    }
    if (!beste) continue;
    const { r } = beste;
    const porties = r.porties * Math.max(1, Math.ceil(eters / r.porties));
    // "Naar voorraad" en "vrij kiezen": geen vaste keuze, die volgt wat er in huis is (kiesKeuze).
    const keuze = r.keuzes?.naar_voorraad || r.keuzes?.vrij_kiezen ? null : r.keuzes?.opties?.[0]?.id;
    const kook = { tid: tid(), recept: r.id, porties, eten: Math.min(eters, porties), dag: vak.dag, moment: vak.moment,
      ...(keuze ? { keuze } : {}), redenen: redenenVoor(r, beste.l, beste.dek, metVoorraad, vak.dag, beste.actie) };
    neem(kook);
    kopie.menu.gerechten.push({ ...kook, id: kook.tid });
    kookInKopie(kopie, kook);
    uit.push(kook);
    zetResten(kook, r, keuze);
  }
  return uit.sort((a, b) => a.dag.localeCompare(b.dag) || MOMENT_RANG[a.moment] - MOMENT_RANG[b.moment]);
}

// ---- Recept-ideeën ----
// Wat dreigt weg te gaan: de voorraad na het plan (de geplande gerechten in volgorde gekookt, met
// hele verpakkingen gekocht, zoals in het weekplan) die vóór `tot` over de datum gaat
// (bruikbaarTot: vóór een vakantie telt de laatste dag thuis). Niet: wat zonder hoeveelheid "in huis"
// is (kruiden, olie), de vriezer, en zout en water (verwaarloosbaar, altijd_in_huis); net als "Gauw
// op" ook wat je tussendoor eet (een "hooguit"-hoeveelheid). Met `extra` (een weekplan-voorstel) erbij gekookt
// is dit "Dit plan laat liggen". [{slug (soort), ing, partijen, datum (vroegste), open, rest (alleen
// wat het plan zelf kocht)}], vroegste eerst.
const IDEE_DAGEN = 7; // zonder `tot`: de komende week
export function dreigtWeg(data, { extra = [], tot = null } = {}) {
  const kopie = planKopie(data);
  kopie.menu.gerechten.push(...extra);
  for (const g of teKoken(kopie).sort((a, b) => kookDag(a).localeCompare(kookDag(b)))) kookInKopie(kopie, g);
  const v = vakantieVan(data);
  const grens = tot || plusDagen(vandaag(), IDEE_DAGEN - 1);
  const per = new Map();
  for (const p of kopie.voorraad.ingredienten) {
    if (p.hoeveelheid == null || p.hoeveelheid <= 1e-9 || p.plek === "vriezer") continue;
    const s = soortVan(data, p.ingredient);
    const ing = ingVan(data, s);
    if (!ing || ing.verwaarloosbaar || ing.altijd_in_huis) continue;
    const datum = bruikbaarTot(p, data, v);
    if (!datum || datum > grens) continue;
    const x = per.get(s) || { slug: s, ing, partijen: [], datum };
    x.partijen.push(p);
    if (datum < x.datum) x.datum = datum;
    per.set(s, x);
  }
  return [...per.values()]
    .map((x) => ({ ...x, open: x.partijen.some((p) => p.geopend), rest: x.partijen.every((p) => p.plan) }))
    .sort((a, b) => a.datum.localeCompare(b.datum) || a.ing.naam.localeCompare(b.ing.naam, "nl"));
}

// Wat je recepten samen gebruiken: per recept (en per keuze-optie) de soorten; per soort de
// recepten, maaltijden en keukens waarin het voorkomt. Eén keer per stand van recepten en
// ingrediënten.
const indexCache = new WeakMap();
function receptIndex(data) {
  const oud = indexCache.get(data.recepten);
  if (oud && oud.ingredienten === data.ingredienten) return oud;
  const sets = [], perSoort = new Map();
  for (const r of Object.values(data.recepten)) {
    const opties = r.keuzes && !r.keuzes.vrij_kiezen ? r.keuzes.opties.map((o) => o.id) : [undefined];
    const momenten = momentenVan(r, data), keukens = r.tags?.keuken || [];
    for (const keuze of opties) {
      const soorten = new Set([...benodigd([{ recept: r.id, ...(keuze ? { keuze } : {}) }], data).values()]
        .filter((x) => x.ing && !x.ing.verwaarloosbaar && !x.ing.altijd_in_huis).map((x) => x.slug));
      const nr = sets.length;
      sets.push({ r, soorten });
      for (const s of soorten) {
        const y = perSoort.get(s) || { sets: new Set(), momenten: new Set(), keukens: new Set() };
        y.sets.add(nr);
        momenten.forEach((m) => y.momenten.add(m));
        keukens.forEach((k) => y.keukens.add(k));
        perSoort.set(s, y);
      }
    }
  }
  const x = { ingredienten: data.ingredienten, sets, perSoort };
  indexCache.set(data.recepten, x);
  return x;
}

// Ideeën: groepjes van 2 tot 4 dingen die weg dreigen te gaan (de IDEE_MAX vroegste) die samen in
// één gerecht meer opmaken, en die je nog in geen recept samen hebt. Zinnig (algemene regels uit je
// eigen recepten, niets per ingrediënt ingesteld):
// - geen recept (of keuze) heeft ze al allemaal: dan is dat recept het antwoord;
// - er is een maaltijd waar ze allemaal bij passen (volgens de recepten waar ze in zitten; iets in
//   geen enkel recept telt hier niet mee): geen aardbeien van het ontbijt bij kip van het avondeten;
// - hooguit één basis (rol koolhydraat), en minstens één echt gerecht-ingrediënt (niet alleen
//   kruiden, smaakmakers, vet).
// Label: "samen" = elk tweetal zit al samen in een recept; "keuken" = ze komen allemaal voor in
// één keuken (tags.keuken); anders "avontuurlijk". Volgorde: label, dan meer dingen, dan wat het
// eerst op moet. Hooguit IDEE_AANTAL, hooguit één avontuurlijk, en twee ideeën delen hooguit één ding.
// [{items, label, keuken?, momenten, erbij: {basis, eiwit, groente, smaak: [namen]}, lijkt: [{r, n}]}]
const IDEE_MAX = 12, IDEE_AANTAL = 3;
// Een gerecht draagt op groente, fruit, eiwit of een basis; kaas, kruiden en sauzen alleen maken er geen.
const DRAGER_ROL = new Set(["groente", "fruit", "eiwitbron", "peulvrucht", "koolhydraat"]);
const ROL_VAK = { koolhydraat: "basis", eiwitbron: "eiwit", peulvrucht: "eiwit", zuivel: "eiwit", groente: "groente",
  smaakmaker: "smaak", kruid: "smaak" };
export function receptIdeeen(data, weg = dreigtWeg(data)) {
  const { sets, perSoort } = receptIndex(data);
  const kand = weg.slice(0, IDEE_MAX);
  const samen = (a, b) => { const x = perSoort.get(a)?.sets, y = perSoort.get(b)?.sets; return !!x && !!y && [...x].some((n) => y.has(n)); };
  const gevonden = [];
  const toets = (groep) => {
    const slugs = groep.map((x) => x.slug);
    if (sets.some(({ soorten }) => slugs.every((s) => soorten.has(s)))) return;
    const rollen = groep.map((x) => x.ing.rol);
    if (rollen.filter((r) => r === "koolhydraat").length > 1 || !rollen.some((r) => DRAGER_ROL.has(r))) return;
    let momenten = null;
    for (const s of slugs) {
      const m = perSoort.get(s)?.momenten;
      if (!m?.size) continue;
      momenten = momenten ? new Set([...momenten].filter((x) => m.has(x))) : new Set(m);
    }
    if (momenten && !momenten.size) return;
    let label = "avontuurlijk", keuken = null;
    if (slugs.every((a, i) => slugs.slice(i + 1).every((b) => samen(a, b)))) label = "samen";
    else {
      let k = null;
      for (const s of slugs) {
        const y = perSoort.get(s)?.keukens || new Set();
        k = k ? new Set([...k].filter((x) => y.has(x))) : new Set(y);
      }
      if (k.size) { label = "keuken"; keuken = [...k][0]; }
    }
    gevonden.push({ items: groep, label, keuken, momenten: momenten ? MOMENTEN.map(([m]) => m).filter((m) => momenten.has(m)) : [] });
  };
  const zoek = (start, groep) => {
    if (groep.length >= 2) toets(groep);
    if (groep.length === 4) return;
    for (let i = start; i < kand.length; i++) zoek(i + 1, [...groep, kand[i]]);
  };
  zoek(0, []);
  const RANG = { samen: 0, keuken: 1, avontuurlijk: 2 };
  const haast = (g) => g.items.reduce((s, x) => s + Math.max(0, IDEE_DAGEN - dagenTot(x.datum)), 0);
  gevonden.sort((a, b) => RANG[a.label] - RANG[b.label] || b.items.length - a.items.length || haast(b) - haast(a));
  const uit = [];
  for (const g of gevonden) {
    if (uit.length >= IDEE_AANTAL) break;
    if (g.label === "avontuurlijk" && uit.some((x) => x.label === "avontuurlijk")) continue;
    if (uit.some((x) => x.items.filter((i) => g.items.includes(i)).length > 1)) continue;
    uit.push(g);
  }
  return uit.map((g) => ({ ...g, erbij: erbijInHuis(data, g, samen), lijkt: lijktOp(data, g, sets) }));
}

// Wat er verder in huis is om er een maaltijd van te maken, per vak dat het groepje nog mist (basis,
// eiwit, groente; smaak altijd): eerst wat in je recepten met deze dingen samen gaat. Namen, hooguit 3.
function erbijInHuis(data, g, samen) {
  const groep = new Set(g.items.map((x) => x.slug));
  const heeft = new Set(g.items.map((x) => ROL_VAK[x.ing.rol]));
  const per = { basis: [], eiwit: [], groente: [], smaak: [] };
  const gezien = new Set();
  for (const p of data.voorraad.ingredienten) {
    const s = soortVan(data, p.ingredient);
    const ing = ingVan(data, s);
    const vak = ROL_VAK[ing?.rol];
    if (!vak || groep.has(s) || gezien.has(s) || ing.verwaarloosbaar || ing.altijd_in_huis || (heeft.has(vak) && vak !== "smaak")) continue;
    gezien.add(s);
    per[vak].push({ naam: ing.naam, n: g.items.filter((x) => samen(x.slug, s)).length });
  }
  return Object.fromEntries(Object.entries(per).map(([vak, xs]) =>
    [vak, xs.sort((a, b) => b.n - a.n || a.naam.localeCompare(b.naam, "nl")).slice(0, 3).map((x) => x.naam)]));
}

// Je recepten die het meest van het groepje gebruiken (minstens 1): [{r, n}], hooguit 3.
function lijktOp(data, g, sets) {
  const beste = new Map();
  for (const { r, soorten } of sets) {
    const basis = data.recepten[r.variant_van] || r;
    const n = g.items.filter((x) => soorten.has(x.slug)).length;
    if (n && !(beste.get(basis.id)?.n >= n)) beste.set(basis.id, { r: basis, n });
  }
  return [...beste.values()].sort((a, b) => b.n - a.n || a.r.titel.localeCompare(b.r.titel, "nl")).slice(0, 3);
}
