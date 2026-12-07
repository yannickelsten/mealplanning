// "Stel een weekplan voor": vraagt hoe precies, voor hoeveel dagen, mensen en welke momenten,
// laat het voorstel zien en zet wat je aanvinkt op het menu.
// - Per dag: in het weekrooster (gestippeld), elk gerecht op een dag en moment.
// - Ruw: een lijst gerechten om deze week te koken, in de balk boven het rooster; op het menu
//   komen ze zonder dag (de kooklijst, "Nog te koken"). Zelfde plan eronder (stelPlanVoor): de
//   vakken bepalen alleen hoeveel en welke gerechten.
// Het voorstel staat alleen in het geheugen tot je het accepteert; de pagina mag intussen
// gewoon opnieuw getekend worden.
import { wijzig } from "../store.js";
import { MOMENTEN, boodschappenlijst, kookUiterlijk, stelPlanVoor, uiterlijkTekst } from "../planning.js";
import { dagenTot, datumNl, esc, melding, nieuwId, plusDagen, vandaag } from "../util.js";
import { ikoon } from "../iconen.js";
import { ideeVenster, laatLiggen } from "./ideeen.js";

let voorstel = null; // {opties, ronde, items, uitgesloten}
let aanroepen = 0;
export const huidigVoorstel = () => voorstel;

const fout = (err) => melding(err.message);
const STANDAARD = { dagen: 7, eters: 1, momenten: ["lunch", "diner"], ruw: true };

function maak(data, opties, { ronde = 0, vast = [], uitgesloten = new Set() } = {}) {
  const items = stelPlanVoor(data, { ...opties, ronde, vast, uitgesloten, sleutel: `v${++aanroepen}` })
    .map((i) => ({ aan: true, ...i }));
  voorstel = { opties, ronde, items, uitgesloten };
}

// Opnieuw voorstellen met deze items vast; alleen de vrije vakken worden (opnieuw) ingevuld.
const herplan = (data, vast, uitgesloten = voorstel.uitgesloten) =>
  maak(data, voorstel.opties, { ronde: voorstel.ronde, vast, uitgesloten });

const kookVan = (i) => (i.van ? voorstel.items.find((x) => x.tid === i.van) : null);
const actief = (i) => i.aan; // een rest van een afgewezen kookbeurt bestaat niet (zie nietHier)
const vak = (i) => `${i.dag}|${i.moment}`;
export const ruwVoorstel = () => !!voorstel?.opties.ruw;
// In een ruw voorstel: de nieuwe gerechten om te koken (wat al op je kooklijst stond niet).
const ruweGerechten = () => voorstel.items.filter((i) => !i.van && !i.uit && !i.menuId);
// Ruw ✓/✗: alleen dit gerecht (en zijn resten) aan of uit; de rest van het plan blijft staan.
function ruwAan(i, aan) {
  for (const x of voorstel.items) if (x === i || x.van === i.tid) x.aan = aan;
}

// ✗ = "hier eet ik niet": het vak blijft leeg. Bij een kookbeurt worden de vakken van zijn resten
// opnieuw ingevuld (vaak met hetzelfde gerecht, een maaltijd later); de oude resten blijven
// bewaard, zodat ✓ alles weer precies terugzet.
function nietHier(data, i) {
  i.aan = false;
  const resten = voorstel.items.filter((x) => x.van === i.tid);
  if (!resten.length) return;
  i.oudeResten = resten;
  herplan(data, voorstel.items.filter((x) => !resten.includes(x)));
}
function welHier(data, i) {
  i.aan = true;
  if (!i.oudeResten) return;
  // Wat intussen in die vakken voorgesteld is (en de resten daarvan) maakt weer plaats.
  const vakken = new Set(i.oudeResten.map(vak));
  const weg = new Set(voorstel.items.filter((x) => vakken.has(vak(x))).map((x) => x.tid));
  for (const x of voorstel.items) if (weg.has(x.van)) weg.add(x.tid);
  const terug = i.oudeResten;
  delete i.oudeResten;
  herplan(data, [...voorstel.items.filter((x) => !weg.has(x.tid)), ...terug]);
}

// Na "Ik eet hier niet" op het menu: een voorstel voor alleen de vakken die vrijkwamen.
export function stelVoorIn(data, vakken) {
  if (voorstel || !vakken.length) return false;
  const dagen = vakken.map((v) => v.dag).sort();
  const begin = dagen[0] < vandaag() ? vandaag() : dagen[0];
  const opties = { begin, dagen: dagenTot(dagen.at(-1)) - dagenTot(begin) + 1, eters: data.instellingen.planner?.eters || 1,
    momenten: [...new Set(vakken.map((v) => v.moment))], alleen: vakken.map(vak) };
  maak(data, opties);
  if (!voorstel.items.length) { voorstel = null; return false; }
  return true;
}

// Het venster met de keuzes. `klaar(opties)` tekent daarna opnieuw.
export function planDialoog(data, klaar) {
  const p = { ...STANDAARD, ...(data.instellingen.planner || {}) };
  const dlg = document.createElement("dialog");
  dlg.className = "dialoog";
  dlg.innerHTML = `<form novalidate>
    <h2 class="dl-kop">Weekplan voorstellen</h2>
    <p class="hint">Er komt pas iets op het menu als je het goedkeurt.</p>
    <fieldset class="keuzerij precies"><legend>Hoe precies?</legend>
      <label class="vink"><input type="radio" name="ruw" value="ja" ${p.ruw !== false ? "checked" : ""}>
        <span><b>Ruw</b>: welke gerechten je deze week kookt. Wanneer kies je zelf; de app zegt wat niet lang kan wachten.</span></label>
      <label class="vink"><input type="radio" name="ruw" value="nee" ${p.ruw === false ? "checked" : ""}>
        <span><b>Per dag</b>: elk gerecht op een dag en maaltijd, in de lege vakken van het rooster.</span></label>
    </fieldset>
    <div class="twee">
      <label class="veld"><span>Vanaf</span><input type="date" name="begin" value="${vandaag()}" min="${vandaag()}"></label>
      <label class="veld"><span>Aantal dagen</span><input type="number" name="dagen" min="1" max="14" step="1" value="${p.dagen}"></label>
    </div>
    <label class="veld"><span>Met hoeveel mensen eet je?</span><input type="number" name="eters" min="1" max="12" step="1" value="${p.eters}">
      <small>Porties per maaltijd; wat overblijft wordt een rest de dagen erna.</small></label>
    <fieldset class="keuzerij"><legend>Welke maaltijden invullen?</legend>
      ${MOMENTEN.map(([m, naam]) => `<label class="vink"><input type="checkbox" name="moment" value="${m}" ${p.momenten.includes(m) ? "checked" : ""}> ${naam}</label>`).join("")}
    </fieldset>
    <p class="fout" hidden></p>
    <div class="knoppen"><button class="knop primair" type="submit">Maak voorstel</button>
      <button class="knop" type="button" data-annuleer>Annuleren</button></div>
  </form>`;
  document.body.append(dlg);
  const form = dlg.querySelector("form");
  dlg.querySelector("[data-annuleer]").addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", () => dlg.remove());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const foutEl = form.querySelector(".fout");
    const momenten = [...form.querySelectorAll("[name=moment]:checked")].map((i) => i.value);
    const begin = /^\d{4}-\d{2}-\d{2}$/.test(form.begin.value) && form.begin.value >= vandaag() ? form.begin.value : vandaag();
    const dagen = Math.min(14, Math.max(1, Math.round(Number(form.dagen.value) || 7)));
    const eters = Math.min(12, Math.max(1, Math.round(Number(form.eters.value) || 1)));
    if (!momenten.length) {
      foutEl.textContent = "Kies minstens één maaltijd.";
      foutEl.hidden = false;
      return;
    }
    const ruw = form.querySelector("[name=ruw]:checked")?.value !== "nee";
    const opties = { begin, dagen, eters, momenten, ruw };
    maak(data, opties);
    dlg.close();
    klaar(opties);
    if (ruw ? !ruweGerechten().length : !voorstel.items.length) melding("Geen lege vakken of geen passende recepten gevonden");
    // Keuzes onthouden voor de volgende keer (zonder te wachten).
    const nieuw = { dagen, eters, momenten, ruw };
    if (JSON.stringify(nieuw) !== JSON.stringify(data.instellingen.planner || null)) {
      wijzig("instellingen", (doc) => { doc.planner = nieuw; }).catch(fout);
    }
  });
  dlg.showModal();
}

// Een voorgesteld gerecht in het rooster.
export function voorstelTegel(i, data) {
  const r = data.recepten[i.recept];
  if (!r) return "";
  // Kort met iconen; de redenen ("lang niet gegeten, alles in huis…") in de tooltip.
  let meta;
  if (i.uit) meta = `${ikoon("refrigerator")}${i.porties}`;
  else if (i.menuId) meta = `${ikoon("list-plus")}van je kooklijst`;
  else if (i.van) meta = `${ikoon("corner-down-right")}rest ${esc(datumNl(kookVan(i)?.dag || i.dag).split(" ")[0])}${i.porties !== 1 ? ` · ${i.porties}` : ""}`;
  else {
    const later = voorstel.items.filter((x) => x.van === i.tid && actief(x)).reduce((s, x) => s + x.porties, 0);
    const vriezer = i.porties - i.eten - later;
    meta = `${ikoon("cooking-pot")}${i.porties}${later || vriezer ? ` · ${[`${i.eten} nu`, later && `${later} later`, vriezer && `${vriezer} vriezer`].filter(Boolean).join(", ")}` : ""}`;
  }
  const aan = actief(i);
  const waarom = i.redenen?.length ? i.redenen.join("\n") : "";
  return `<div class="wr-gerecht voorstel${aan ? "" : " af"}" data-tid="${esc(i.tid)}">
    <span class="wr-voorsteltag">${aan ? "voorstel" : "hier eet ik niet"}</span>
    <a class="wr-titel" href="#/recept/${esc(r.id)}"${waarom ? ` title="${esc(waarom)}"` : ""}>${esc(r.titel)}</a>
    <div class="wr-onder">
      <small class="wr-meta"${waarom ? ` title="${esc(waarom)}"` : ""}>${meta}</small>
      <span class="wr-knoppen">
        <button type="button" class="ikoonknop${i.aan ? " gekozen" : ""}" data-ja aria-pressed="${i.aan}" title="Nemen" aria-label="Nemen">${ikoon("check")}</button>
        <button type="button" class="ikoonknop${i.aan ? "" : " gekozen nee"}" data-nee aria-pressed="${!i.aan}" title="Hier eet ik niet" aria-label="Hier eet ik niet">${ikoon("x")}</button>
        ${i.uit || i.menuId || !aan ? "" : `<button type="button" class="ikoonknop stil" data-ander title="Ander gerecht" aria-label="Ander gerecht">${ikoon("refresh-cw")}</button>`}
      </span>
    </div>
  </div>`;
}

// Een gerecht in een ruw voorstel: naam, porties en uiterlijk wanneer je het kookt.
function ruwTegel(i, data) {
  const r = data.recepten[i.recept];
  if (!r) return "";
  const aan = actief(i);
  const g = naarMenu(i, true);
  const u = uiterlijkTekst(kookUiterlijk(g, data), plusDagen(voorstel.opties.begin, voorstel.opties.dagen - 1), g.vanaf);
  const waarom = [...(i.redenen || []), u.lang].join("\n");
  return `<div class="wr-gerecht voorstel${aan ? "" : " af"}" data-tid="${esc(i.tid)}">
    <span class="wr-voorsteltag">${aan ? "voorstel" : "niet"}</span>
    <a class="wr-titel" href="#/recept/${esc(r.id)}" title="${esc(waarom)}">${esc(r.titel)}</a>
    <div class="wr-onder">
      <small class="wr-meta" title="${esc(waarom)}">${ikoon("cooking-pot")}${i.porties} · ${ikoon("clock")}${esc(u.kort)}</small>
      <span class="wr-knoppen">
        <button type="button" class="ikoonknop${aan ? " gekozen" : ""}" data-ja aria-pressed="${aan}" title="Nemen" aria-label="Nemen">${ikoon("check")}</button>
        <button type="button" class="ikoonknop${aan ? "" : " gekozen nee"}" data-nee aria-pressed="${!aan}" title="Niet nemen" aria-label="Niet nemen">${ikoon("x")}</button>
        ${aan ? `<button type="button" class="ikoonknop stil" data-ander title="Ander gerecht" aria-label="Ander gerecht">${ikoon("refresh-cw")}</button>` : ""}
      </span>
    </div>
  </div>`;
}

// Ruw: de balk met de lijst gerechten (wat het eerst gekookt moet bovenaan).
function ruweBalk(data) {
  const { opties } = voorstel;
  const lijst = ruweGerechten().map((i) => ({ i, u: kookUiterlijk(naarMenu(i, true), data)?.dag || "9" }))
    .sort((a, b) => a.u.localeCompare(b.u)).map((x) => x.i);
  const aan = lijst.filter(actief);
  const porties = aan.reduce((s, i) => s + i.porties, 0);
  const lijstMenu = boodschappenlijst({ ...data, menu: { gerechten: [...data.menu.gerechten, ...aan.map((i) => naarMenu(i, true))] } });
  const teKopen = lijstMenu.filter((x) => x.status === "kopen").length;
  const vanLijst = voorstel.items.filter((i) => i.menuId).length;
  const eind = plusDagen(opties.begin, opties.dagen - 1);
  return `<div class="voorstelbalk">
    <p title="Gestippeld = voorstel: er staat nog niets op het menu. Op het menu komen ze zonder dag, bij 'Nog te koken'. ✗ = niet nemen; ↻ = ander gerecht.">
      ${ikoon("sparkles")} <b>Om te koken tot ${esc(datumNl(eind))}</b>: ${aan.length} ${aan.length === 1 ? "gerecht" : "gerechten"}
      (${porties} ${porties === 1 ? "portie" : "porties"})${aan.length ? `, ${teKopen} ${teKopen === 1 ? "ding" : "dingen"} kopen` : ""}${vanLijst
        ? ` · plus ${vanLijst} van je kooklijst` : ""}</p>
    ${lijst.length ? `<div class="wr-lostegels">${lijst.map((i) => ruwTegel(i, data)).join("")}</div>` : `<p class="hint">Niets nieuws nodig: wat op je kooklijst staat, vult deze dagen al.</p>`}
    ${liggenRegel(data)}
    <div class="knoppen">
      <button class="knop primair" type="button" data-accepteer ${aan.length ? "" : "disabled"}>${ikoon("check")}Op het menu zetten</button>
      <button class="knop" type="button" data-opnieuw>${ikoon("refresh-cw")}Opnieuw</button>
      <button class="knop" type="button" data-stoppen>Annuleren</button>
    </div>
  </div>`;
}

// Wat het voorstel (zoals het nu aan staat) samen met het menu laat liggen tot zijn laatste dag, en
// een recept-idee daarvoor. Voor beide: het menu plus het voorstel, als gerechten op het menu. Wat
// van je kooklijst komt (menuId) staat al op het menu: niet nog eens.
const planExtra = () => (voorstel.opties.ruw ? ruweGerechten() : voorstel.items.filter((i) => !i.menuId))
  .filter(actief).map((i) => naarMenu(i, voorstel.opties.ruw));
const planEind = () => plusDagen(voorstel.opties.begin, voorstel.opties.dagen - 1);
function liggenRegel(data) {
  const namen = laatLiggen(data, planExtra(), planEind());
  return namen ? `<p class="liggen">${ikoon("triangle-alert")}<span title="Wat na dit plan nog in huis is en vóór ${esc(datumNl(planEind()))} over de datum gaat">Dit plan laat liggen: ${esc(namen)}</span>
    <button type="button" class="chip" data-idee-plan>${ikoon("lightbulb")}Recept-idee</button></p>` : "";
}

// De balk boven het rooster zolang er een voorstel is.
export function voorstelBalk(data, laatsteDag) {
  if (voorstel.opties.ruw) return ruweBalk(data);
  const { opties, items } = voorstel;
  const aan = items.filter(actief);
  const koken = aan.filter((i) => !i.van && !i.uit).length;
  const lijst = boodschappenlijst({ ...data, menu: { gerechten: [...data.menu.gerechten, ...aan.map(naarMenu)] } });
  const teKopen = lijst.filter((x) => x.status === "kopen").length;
  const verder = items.some((i) => i.dag > laatsteDag);
  const eind = plusDagen(opties.begin, opties.dagen - 1);
  return `<div class="voorstelbalk">
    <p title="Gestippeld = voorstel: er staat nog niets op het menu. ✗ = hier eet ik niet (resten die ervan afhingen worden opnieuw ingevuld); ↻ = ander gerecht.">
      ${ikoon("sparkles")} <b>Voorstel ${esc(datumNl(opties.begin))} – ${esc(datumNl(eind))}</b>: ${aan.length} van ${items.length} maaltijden,
      ${koken}× koken${aan.length ? `, ${teKopen} ${teKopen === 1 ? "ding" : "dingen"} kopen` : ""}${verder ? " · meer met ›" : ""}</p>
    ${liggenRegel(data)}
    <div class="knoppen">
      <button class="knop primair" type="button" data-accepteer ${aan.length ? "" : "disabled"}>${ikoon("check")}Op het menu zetten</button>
      <button class="knop" type="button" data-opnieuw>${ikoon("refresh-cw")}Opnieuw</button>
      <button class="knop" type="button" data-stoppen>Annuleren</button>
    </div>
  </div>`;
}

// Een voorstel als gerecht op het menu (tid wordt later een echte id). `ruw`: zonder dag, moment en
// 'eten' (een gerecht van de kooklijst; wat je niet meteen eet, gaat in de koelkast). Begint het
// voorstel na vandaag, dan krijgt het `vanaf`: nodig en uiterlijk tellen vanaf die dag.
function naarMenu(i, ruw = false) {
  const { tid, aan, redenen, oudeResten, menuId, ...g } = i;
  const begin = voorstel?.opties.begin;
  if (ruw) return { id: tid, recept: g.recept, porties: g.porties, ...(g.keuze ? { keuze: g.keuze } : {}),
    ...(begin > vandaag() ? { vanaf: begin } : {}) };
  return { id: tid, ...g };
}

async function accepteer(herteken) {
  if (voorstel.opties.ruw) return accepteerRuw(herteken);
  const aan = voorstel.items.filter(actief);
  // Een gerecht van de kooklijst (menuId) krijgt zijn dag op het menu zelf; de rest komt erbij.
  const ids = new Map(aan.map((i) => [i.tid, i.menuId || nieuwId()]));
  const nieuw = aan.filter((i) => !i.menuId).map((i) => {
    const g = naarMenu(i);
    g.id = ids.get(i.tid);
    if (g.van) g.van = ids.get(g.van);
    return g;
  });
  const nieuweIds = new Set(nieuw.map((g) => g.id));
  // 'eten' alleen bewaren als er een deel naar de vriezer gaat (anders volgt het uit de resten).
  const etenRegel = (g, i) => {
    const later = aan.filter((x) => x.van === i.tid).reduce((s, x) => s + x.porties, 0);
    if (i.eten != null && i.eten + later < g.porties) g.eten = i.eten; else delete g.eten;
  };
  for (const g of nieuw) {
    const i = aan.find((x) => ids.get(x.tid) === g.id);
    if (!g.van && !g.uit) etenRegel(g, i);
  }
  let vooraf = [];
  const d = await wijzig("menu", (doc) => {
    vooraf = [];
    const weg = new Set(); // van de kooklijst, maar intussen niet meer zonder dag: niets aan doen
    for (const i of aan.filter((x) => x.menuId)) {
      const x = doc.gerechten.find((y) => y.id === i.menuId);
      if (!x || x.dag || x.gegeten) { weg.add(i.menuId); continue; }
      vooraf.push(JSON.parse(JSON.stringify(x)));
      Object.assign(x, { dag: i.dag, moment: i.moment });
      etenRegel(x, i);
    }
    doc.gerechten.push(...nieuw.filter((g) => !weg.has(g.van)));
  });
  voorstel = null;
  const n = nieuw.length + vooraf.length;
  melding(`${n} ${n === 1 ? "maaltijd" : "maaltijden"} op het menu gezet`, () =>
    wijzig("menu", (doc) => {
      const terug = new Map(vooraf.map((g) => [g.id, g]));
      doc.gerechten = doc.gerechten.filter((g) => !nieuweIds.has(g.id)).map((g) => terug.get(g.id) || g);
    }));
  herteken(d);
}

// Ruw: de gekozen gerechten op het menu zonder dag (de kooklijst).
async function accepteerRuw(herteken) {
  const nieuw = ruweGerechten().filter(actief).map((i) => ({ ...naarMenu(i, true), id: nieuwId() }));
  const nieuweIds = new Set(nieuw.map((g) => g.id));
  const d = await wijzig("menu", (doc) => { doc.gerechten.push(...nieuw); });
  voorstel = null;
  melding(`${nieuw.length} ${nieuw.length === 1 ? "gerecht" : "gerechten"} op je kooklijst gezet`, () =>
    wijzig("menu", (doc) => { doc.gerechten = doc.gerechten.filter((g) => !nieuweIds.has(g.id)); }));
  herteken(d);
}

// Knoppen in het voorstel laten werken.
export function koppelVoorstel(main, data, herteken) {
  if (!voorstel) return;
  const opnieuw = () => herteken(data);
  main.querySelectorAll(".wr-gerecht.voorstel").forEach((el) => {
    const i = voorstel.items.find((x) => x.tid === el.dataset.tid);
    if (!i) return;
    const ruw = voorstel.opties.ruw;
    el.querySelector("[data-ja]")?.addEventListener("click", () => { if (!i.aan) (ruw ? ruwAan(i, true) : welHier(data, i)); opnieuw(); });
    el.querySelector("[data-nee]")?.addEventListener("click", () => { if (i.aan) (ruw ? ruwAan(i, false) : nietHier(data, i)); opnieuw(); });
    el.querySelector("[data-ander]")?.addEventListener("click", () => {
      // Alleen dit vak (en bij een kookbeurt ook de resten ervan) opnieuw invullen; de rest blijft.
      const kook = !i.van && !i.uit;
      const weg = new Set([i.tid, ...(kook ? voorstel.items.filter((x) => x.van === i.tid).map((x) => x.tid) : [])]);
      const uitgesloten = new Set(voorstel.uitgesloten);
      if (kook) uitgesloten.add(i.recept);
      herplan(data, voorstel.items.filter((x) => !weg.has(x.tid)), uitgesloten);
      opnieuw();
    });
  });
  main.querySelector("[data-idee-plan]")?.addEventListener("click", () => ideeVenster(data, { extra: planExtra(), tot: planEind() }));
  main.querySelector("[data-accepteer]")?.addEventListener("click", (e) => {
    e.target.disabled = true;
    accepteer(herteken).catch((err) => { e.target.disabled = false; fout(err); });
  });
  main.querySelector("[data-opnieuw]")?.addEventListener("click", () => {
    maak(data, voorstel.opties, { ronde: voorstel.ronde + 1 });
    opnieuw();
  });
  main.querySelector("[data-stoppen]")?.addEventListener("click", () => { voorstel = null; opnieuw(); });
}
