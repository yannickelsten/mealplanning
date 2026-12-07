import { wijzig } from "../store.js";
import { afgeleideTags } from "../voeding.js";
import { MOMENTEN, MOMENT_NAAM, actieKort, afvinken, bewaardPerGerecht, bewaardePorties, dagwaarde, dezeWeek,
  etersPerMaaltijd, gauwOp, gerechtScore, heeftAanbiedingen, isWeg, kiesKeuze, kookDag, kookUiterlijk, kookVerdeling, laatstGegeten, momentNu,
  momentVan, opTegen, planDagen, portieStatus, restErbij, restenVan, restVoorstel, uiterlijkTekst, vakantieVan, zonderKoken } from "../planning.js";
import { dagenTot, datumNl, esc, geleden, houdbaar, melding, nieuwId, nl, plusDagen, vandaag, weekdag } from "../util.js";
import { alsGepland, gegeten, gekookt } from "./gekookt.js";
import { koppelPorties, portieActie, portiesHtml } from "./porties.js";
import { huidigVoorstel, koppelVoorstel, planDialoog, ruwVoorstel, stelVoorIn, voorstelBalk, voorstelTegel } from "./weekplan.js";
import { kiesGerecht, wanneer } from "./kiezen.js";
import { ideeVenster } from "./ideeen.js";
import { ikoon } from "../iconen.js";
import { bordje, bordjeSvg } from "../bordje.js";

// Keuzes blijven bewaard zolang de pagina open is.
const f = { sortering: "aanbevolen", categorie: "alle", vegetarisch: false, aantal: 9, week: null, alleMomenten: false };
const STAP = 9;
// Op een smal scherm staan de dagen onder elkaar (een week); breder staan ze naast elkaar,
// dan passen er 4 op de pagina. Over de grens heen (venster smaller/breder): opnieuw tekenen.
const SMAL = matchMedia("(max-width: 899px)");
const opDezePagina = () => /^#?\/?$|^#\/menu/.test(location.hash);
SMAL.addEventListener("change", () => { if (opDezePagina()) window.dispatchEvent(new Event("tekenen")); });

const fout = (err) => melding(err.message);
const portieWoord = (r, n) => (r.porties ? (n === 1 ? "portie" : "porties") : "keer");
// Dagen die je in het venster bij een gerecht kunt kiezen: twee weken vanaf `begin`.
const tweeWeken = (begin) => Array.from({ length: 14 }, (_, n) => plusDagen(begin, n));

// Iets in vak (dag, moment) zetten, gekozen in het kiesvenster of via "Wanneer?" (ook vanaf een
// receptpagina). soort "r" = koken, "v" = een bewaarde portie opeten, "k" = rest van kookbeurt `id`,
// "m" = een gerecht van de kooklijst (menu-id `id`) krijgt dit vak, "elders" = hier eet je niet.
// Kook je meer porties dan je in één keer eet, dan opent meteen het venster met de resten alvast
// voorgesteld. Zonder dag ("Deze week, nog geen dag") gaat een recept op de kooklijst.
// `extra`: {porties, keuze} (bv. van de receptpagina).
export function zetOpMenu(data, { soort, id, dag, moment, extra = {} }, herteken) {
  // Kook je meer dan je in één keer eet: het venster met de resten (alvast voorgesteld).
  const metResten = (d, mid) => {
    const g = d.menu.gerechten.find((x) => x.id === mid);
    const r = g && d.recepten[g.recept];
    if (g?.dag && r?.porties && !zonderKoken(r, d) && g.porties > etersPerMaaltijd(d) && !restenVan(d.menu.gerechten, g.id).length) {
      gerechtDialoog(g, d, tweeWeken(vandaag()), herteken, { voorstel: true });
    }
  };
  if (soort === "m") {
    const titel = data.recepten[data.menu.gerechten.find((g) => g.id === id)?.recept]?.titel || "Het gerecht";
    return wijzig("menu", (doc) => {
      const x = doc.gerechten.find((g) => g.id === id);
      if (x && !x.dag) Object.assign(x, { dag, moment });
    }).then((d) => {
      melding(`${titel}: ${weekdag(dag)} ${MOMENT_NAAM[moment].toLowerCase()}`);
      herteken(d);
      metResten(d, id);
    }, fout);
  }
  if (soort === "elders") {
    return wijzig("menu", (doc) => { doc.gerechten.push({ id: nieuwId(), dag, moment, elders: true }); }).then(herteken, fout);
  }
  if (soort === "k") {
    // Een rest van een kookbeurt; zo nodig kook je meer porties.
    let uitkomst = null;
    const titel = data.recepten[data.menu.gerechten.find((g) => g.id === id)?.recept]?.titel || "Het gerecht";
    return wijzig("menu", (doc) => { uitkomst = restErbij(doc, id, dag, moment, etersPerMaaltijd(data)); }).then((d) => {
      melding(uitkomst?.meer ? `Rest gepland; ${titel}: je kookt nu ${uitkomst.porties} porties` : `Rest van ${titel} gepland`);
      herteken(d);
    }, fout);
  }
  const r = data.recepten[id];
  if (!r) return;
  const porties = soort === "v" ? 1 : extra.porties || r.porties || 1;
  const nieuw = { id: nieuwId(), recept: id, porties, ...(dag ? { dag, moment } : {}), ...(soort === "v" ? { uit: "voorraad" } : {}),
    ...(extra.keuze ? { keuze: extra.keuze } : {}) };
  return wijzig("menu", (doc) => { doc.gerechten.push(nieuw); }).then((d) => {
    melding(dag ? `${r.titel} staat op het menu: ${weekdag(dag)} ${MOMENT_NAAM[moment].toLowerCase()}` : `${r.titel} staat op je kooklijst`);
    herteken(d);
    if (soort === "r") metResten(d, nieuw.id);
  }, fout);
}

// "+ Op het menu" (suggestie, receptpagina): eerst "Wanneer?", dan op het menu.
export function inplannen(data, recept, herteken, extra = {}) {
  wanneer(data, recept, ({ dag, moment }) => zetOpMenu(data, { soort: "r", id: recept.id, dag, moment, extra }, herteken));
}

// Korte uitleg onder een gerecht in het rooster, met iconen: 🍲 4 · 1 nu, 2 later, 1 ❄.
// {html: met iconen, tekst: hetzelfde in woorden (title en het venster), let_op}.
function tegelMeta(g, data, gerechten) {
  const r = data.recepten[g.recept];
  // Wat je kiest bij "vrij kiezen" (boterhammen) zeg je pas bij het eten: dan geen naam vooraf.
  const keuze = !g.uit && !r.keuzes?.vrij_kiezen && r.keuzes?.opties?.find((o) => o.id === kiesKeuze(r, data, g.keuze))?.naam;
  const html = [], tekst = [];
  const zet = (ik, kort, lang) => { html.push(`${ik ? ikoon(ik) : ""}${esc(kort)}`); tekst.push(lang); };
  let let_op = "";
  if (g.uit === "voorraad") {
    const plekken = data.voorraad.porties.filter((p) => p.recept === g.recept).map((p) => p.plek);
    const plek = plekken.includes("koelkast") ? "koelkast" : plekken.length ? "vriezer" : null;
    zet(plek === "vriezer" ? "snowflake" : "refrigerator", `uit ${plek || "voorraad"}${g.porties !== 1 ? ` · ${g.porties}` : ""}`,
      plek ? `uit de ${plek}` : "uit de voorraad");
    const nogBewaard = !!plek;
    if (!nogBewaard) let_op = "er ligt niets meer bewaard";
  } else if (g.van) {
    const kook = gerechten.find((x) => x.id === g.van);
    zet("corner-down-right", `rest${kook?.dag ? ` ${datumNl(kook.dag).split(" ")[0]}` : ""}${g.porties !== 1 ? ` · ${g.porties}` : ""}`,
      kook?.dag ? `rest van ${weekdag(kook.dag)}` : "rest");
    if (!kook) let_op = "de kookbeurt staat niet meer op het menu";
    else if (!kook.dag || (g.dag && g.dag <= kook.dag)) let_op = "staat niet ná het koken";
  } else if (zonderKoken(r, data)) {
    if (g.porties !== 1) zet("utensils", `${g.porties}`, `${g.porties} porties`);
  } else {
    const v = kookVerdeling(g, gerechten);
    const verdeling = v.resten || v.vriezer
      ? [`${v.nu} nu`, v.resten && `${v.resten} later`, v.vriezer && `${v.vriezer} vriezer`].filter(Boolean).join(", ") : "";
    zet("cooking-pot", `${g.porties}${r.porties ? "" : "×"}${verdeling ? ` · ${verdeling}` : ""}`,
      `${g.porties} ${portieWoord(r, g.porties)} koken${verdeling ? `: ${verdeling}` : ""}`);
    // Van de kooklijst (nog geen dag): uiterlijk wanneer koken.
    if (!g.dag && !g.gegeten) {
      const u = uiterlijkTekst(kookUiterlijk(g, data), plusDagen(kookDag(g), planDagen(data) - 1), g.vanaf);
      zet("clock", u.kort, u.lang);
    }
  }
  if (keuze) { html.unshift(esc(keuze)); tekst.unshift(keuze); }
  if (g.dag && g.dag < vandaag()) { html.push(esc(datumNl(g.dag))); tekst.push(`gepland voor ${datumNl(g.dag)}`); }
  return { html: html.join(" · "), tekst: tekst.join(" · "), let_op };
}

// Eén gerecht in het weekrooster. De naam gaat naar het recept; ✎ opent het venster (dag,
// porties, resten, weghalen); ✓ = gekookt of gegeten. Afgevinkt: grijs, zonder ✓.
function tegel(g, data, gerechten) {
  const r = data.recepten[g.recept];
  const soort = g.uit === "voorraad" ? "voorraad" : g.van ? "rest" : "kook";
  const zk = soort === "kook" && zonderKoken(r, data); // boterhammen: ✓ = gegeten, meteen
  const m = g.gegeten ? { html: `${ikoon("check")}${soort === "kook" && !zk ? "gekookt" : "gegeten"}`, tekst: "" } : tegelMeta(g, data, gerechten);
  const klaar = g.gegeten ? "" : soort === "voorraad" || zk ? "Gegeten" : soort === "kook" ? "Gekookt…" : "";
  const gemist = !g.gegeten && g.dag && g.dag < vandaag(); // stond op een voorbije dag
  return `<div class="wr-gerecht ${soort}${g.gegeten ? " gegeten" : ""}${gemist ? " gemist" : ""}" data-id="${esc(g.id)}">
    <a class="wr-titel" href="#/recept/${esc(r.id)}">${esc(r.titel)}</a>
    <div class="wr-onder">
      <small class="wr-meta"${m.tekst ? ` title="${esc(m.tekst)}"` : ""}>${m.html}</small>
      <span class="wr-knoppen">
        ${klaar ? `<button type="button" class="ikoonknop" data-klaar title="${klaar}" aria-label="${klaar}">${ikoon("check")}</button>` : ""}
        <button type="button" class="ikoonknop stil" data-open title="Dag, porties, resten…" aria-label="${esc(r.titel)} aanpassen">${ikoon("pencil")}</button>
      </span>
    </div>
    ${m.let_op ? `<small class="wr-letop">${ikoon("triangle-alert")} ${esc(m.let_op)}</small>` : ""}
  </div>`;
}

// "Elders": in dit vak eet je niet thuis; de planner vult het niet in.
const eldersTegel = (g) => `<div class="wr-gerecht elders" data-elders="${esc(g.id)}">
    <span class="wr-titel">${ikoon("ban")} Elders</span>
    <button type="button" class="ikoonknop stil" data-weg-elders title="Weghalen" aria-label="Elders weghalen">${ikoon("x")}</button>
  </div>`;

// Venster bij een gerecht op het menu: dag, moment, keuze, porties, resten, en weghalen.
// `voorstel`: net toegevoegd; de resten worden dan alvast voorgesteld (nog niet opgeslagen).
function gerechtDialoog(g, data, kiesDagen, herteken, { voorstel = false } = {}) {
  const r = data.recepten[g.recept];
  const gerechten = data.menu.gerechten;
  const opties = r.keuzes?.vrij_kiezen ? [] : r.keuzes?.opties || []; // vrij kiezen: pas bij het eten
  const uitVoorraad = g.uit === "voorraad";
  const zk = !uitVoorraad && !g.van && zonderKoken(r, data); // boterhammen: geen koken, geen resten
  const kook = !uitVoorraad && !g.van && !zk;
  // Keuze die vanzelf volgt wat in huis is: bovenaan de lijst, zolang je niets anders kiest.
  const vanzelf = r.keuzes?.naar_voorraad
    ? `<option value="" ${g.keuze ? "" : "selected"}>Wat in huis is (nu: ${esc(opties.find((o) => o.id === kiesKeuze(r, data))?.naam || "")})</option>` : "";
  const resten = kook ? restenVan(gerechten, g.id) : [];
  const v = kook ? kookVerdeling(g, gerechten) : null;
  const dagen = g.dag && !kiesDagen.includes(g.dag) ? [g.dag, ...kiesDagen] : kiesDagen;
  const moment = momentVan(g, data);

  // Resten: rijen [dag, moment, porties]. Het menu zonder de eigen resten, om vrije vakken te zoeken.
  const metResten = kook && r.porties && !g.gegeten;
  const eters = etersPerMaaltijd(data);
  const zonderResten = { ...data, menu: { gerechten: gerechten.filter((x) => x.van !== g.id) } };
  const nuEten = voorstel ? Math.min(eters, g.porties) : v?.nu;
  let rijen = resten.map((x) => ({ id: x.id, dag: x.dag || "", moment: momentVan(x, data), porties: x.porties }));
  if (voorstel && g.dag) {
    let over = g.porties - nuEten;
    rijen = restVoorstel(zonderResten, g, Math.ceil(over / eters)).map((vak) => {
      const p = Math.min(eters, over);
      over -= p;
      return { ...vak, porties: p };
    });
  }
  const dagOpties = (gekozen) => [...new Set([...(gekozen ? [gekozen] : []), ...dagen])].sort()
    .map((d) => `<option value="${d}" ${d === gekozen ? "selected" : ""}>${esc(datumNl(d).replace(/ \S+$/, ""))}</option>`).join(""); // "za 21"
  const rijHtml = (x) => `<div class="restrij" data-rij="${esc(x.id || "")}">
      <select name="r_dag" aria-label="Dag">${dagOpties(x.dag)}</select>
      <select name="r_moment" aria-label="Moment">${MOMENTEN.map(([m, naam]) => `<option value="${m}" ${m === x.moment ? "selected" : ""}>${naam}</option>`).join("")}</select>
      <input type="number" name="r_porties" min="1" step="1" value="${x.porties}" aria-label="Porties">
      <button type="button" class="mini" data-rij-weg title="Rest weghalen" aria-label="Rest weghalen">×</button>
    </div>`;

  const dlg = document.createElement("dialog");
  dlg.className = "dialoog";
  dlg.innerHTML = `<form novalidate>
    <h2 class="dl-kop">${esc(r.titel)}</h2>
    <p class="dl-titel"><small>${esc(tegelMeta(g, data, gerechten).tekst)}</small> · <a class="met-ik" href="#/recept/${esc(r.id)}">${ikoon("book-open")}recept</a></p>
    <div class="twee">
      <label class="veld"><span>Dag</span><select name="dag"><option value="">nog niet ingepland</option>${dagen.map((d) =>
        `<option value="${d}" ${d === g.dag ? "selected" : ""}>${esc(datumNl(d))}</option>`).join("")}</select></label>
      <label class="veld"><span>Moment</span><select name="moment">${MOMENTEN.map(([m, naam]) =>
        `<option value="${m}" ${m === moment ? "selected" : ""}>${naam}</option>`).join("")}</select></label>
    </div>
    ${opties.length && !uitVoorraad ? `<label class="veld"><span>${esc(r.keuzes.titel || "Keuze")}</span><select name="keuze">${vanzelf}${opties.map((o) =>
      `<option value="${esc(o.id)}" ${o.id === (vanzelf ? g.keuze : g.keuze || opties[0].id) ? "selected" : ""}>${esc(o.naam)}</option>`).join("")}</select></label>` : ""}
    ${kook ? `<div class="twee">
        <label class="veld"><span>${r.porties ? "Porties koken" : "Keer maken"}</span><input type="number" name="porties" min="1" step="1" value="${g.porties}"></label>
        ${r.porties ? `<label class="veld" data-nu-eten ${g.dag ? "" : "hidden"}><span>Daarvan nu eten</span><input type="number" name="eten" min="0" step="1" value="${nuEten}"></label>` : ""}
      </div>
      ${metResten ? `<div class="dl-resten"><span class="dl-sub">Resten <small>(later eten)</small></span>
        ${voorstel ? `<p class="hint">Kies waar de resten komen en sla op.</p>` : ""}
        <div class="dl-rijen">${rijen.map(rijHtml).join("")}</div>
        <button type="button" class="knop klein" data-rij-erbij>+ rest</button>
      </div>` : ""}
      <p class="hint dl-plan"></p>`
      : `<label class="veld"><span>Porties</span><input type="number" name="porties" min="1" step="1" value="${g.porties}"></label>`}
    ${g.van ? `<p class="hint">Dit is de rest van een kookbeurt; je kookt het dus niet opnieuw.</p>` : ""}
    <p class="fout" hidden></p>
    <div class="knoppen">
      <button class="knop primair" type="submit">Opslaan</button>
      ${(kook || uitVoorraad || zk) && !g.gegeten ? `<button class="knop" type="button" data-klaar>${ikoon("check")}${uitVoorraad || zk ? "Gegeten" : "Gekookt…"}</button>` : ""}
      <button class="knop" type="button" data-annuleer>Annuleren</button>
    </div>
    <div class="knoppen bijzaak">
      ${g.dag && !g.gegeten ? `<button class="knop klein" type="button" data-elders title="Dit vak wordt 'Elders'; wat ervan afhing wordt opnieuw voorgesteld">${ikoon("ban")}Ik eet hier niet</button>` : ""}
      <button class="knop klein gevaar" type="button" data-weg>${ikoon("trash-2")}Van het menu</button>
    </div>
  </form>`;
  document.body.append(dlg);
  const form = dlg.querySelector("form");
  const getal = (naam, min) => Math.max(min, Math.round(Number(form[naam]?.value) || 0));
  const planEl = dlg.querySelector(".dl-plan");
  const rijenEl = dlg.querySelector(".dl-rijen");
  const leesRijen = () => [...dlg.querySelectorAll("[data-rij]")].map((el) => ({
    id: el.dataset.rij || null, dag: el.querySelector("[name=r_dag]").value, moment: el.querySelector("[name=r_moment]").value,
    porties: Math.max(1, Math.round(Number(el.querySelector("[name=r_porties]").value) || 1)) }));
  const som = (xs) => xs.reduce((s, x) => s + x.porties, 0);
  // "1 nu · 3 later · 0 naar de vriezer"
  const toonPlan = () => {
    if (!planEl || !metResten) return;
    const n = getal("porties", 1);
    const later = som(leesRijen());
    const nu = Math.min(form.eten ? getal("eten", 0) : n - later, n);
    const vriezer = Math.max(0, n - nu - later);
    planEl.textContent = nu + later > n ? `Je kookt ${n} ${portieWoord(r, n)}: te weinig voor ${nu} nu en ${later} later.`
      : [`${nu} nu`, `${later} later`, `${vriezer} naar de vriezer`].join(" · ");
  };
  toonPlan();
  form.addEventListener("input", toonPlan);
  form.addEventListener("change", toonPlan);
  // Zonder dag (op de kooklijst) kies je pas bij het koken wat je meteen eet.
  const nuEtenEl = dlg.querySelector("[data-nu-eten]");
  form.dag.addEventListener("change", () => { if (nuEtenEl) nuEtenEl.hidden = !form.dag.value; });
  if (metResten) {
    rijenEl.addEventListener("click", (e) => {
      if (!e.target.closest("[data-rij-weg]")) return;
      e.target.closest("[data-rij]").remove();
      toonPlan();
    });
    // + rest: het volgende vrije vak (zelfde regel als het weekplan), anders de dag na de laatste rest.
    dlg.querySelector("[data-rij-erbij]").addEventListener("click", () => {
      const huidige = leesRijen();
      const dag = form.dag.value;
      const vak = dag && restVoorstel(zonderResten, { ...g, dag }, 1, huidige.map((x) => `${x.dag}|${x.moment}`))[0];
      const laatste = huidige.map((x) => x.dag).sort().at(-1) || dag || dagen[0];
      const over = getal("porties", 1) - (form.eten ? getal("eten", 0) : 0) - som(huidige);
      rijenEl.insertAdjacentHTML("beforeend", rijHtml({ ...(vak || { dag: plusDagen(laatste, 1), moment: form.moment.value }),
        porties: over > 0 ? Math.min(eters, over) : eters }));
      toonPlan();
    });
    // Schuift het koken op, dan schuiven de resten mee.
    let vorigeDag = form.dag.value;
    form.dag.addEventListener("change", () => {
      const nieuw = form.dag.value;
      if (vorigeDag && nieuw) {
        const verschil = dagenTot(nieuw) - dagenTot(vorigeDag);
        for (const sel of rijenEl.querySelectorAll("[name=r_dag]")) {
          const d = plusDagen(sel.value, verschil);
          sel.innerHTML = dagOpties(d);
          sel.value = d;
        }
      }
      vorigeDag = nieuw;
    });
  }
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelector("[data-annuleer]").addEventListener("click", () => dlg.close());
  const pas = (fn) => wijzig("menu", (doc) => {
    const x = doc.gerechten.find((y) => y.id === g.id);
    if (x) fn(x, doc);
  }).then((d) => { dlg.close(); herteken(d); }, fout);

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const dag = form.dag.value || null;
    const porties = getal("porties", 1);
    const eten = form.eten ? Math.min(getal("eten", 0), porties) : null;
    const rijenNu = metResten ? leesRijen() : [];
    // Resten komen ná het koken: een latere dag, of later op dezelfde dag.
    const rang = (m) => MOMENTEN.findIndex(([x]) => x === m);
    const foutEl = dlg.querySelector(".fout");
    const probleem = rijenNu.length && !dag ? "Kies eerst een dag voor het koken."
      : rijenNu.some((x) => x.dag < dag || (x.dag === dag && rang(x.moment) <= rang(form.moment.value))) ? "Een rest moet ná het koken komen."
      : som(rijenNu) > porties ? `Er staan meer porties als rest (${som(rijenNu)}) dan je kookt (${porties}).` : "";
    if (probleem) { foutEl.textContent = probleem; foutEl.hidden = false; return; }
    pas((x, doc) => {
      if (metResten) {
        // De rijen zijn de resten: bestaande bijwerken, weggehaalde weg, nieuwe erbij.
        const houden = new Set(rijenNu.map((y) => y.id).filter(Boolean));
        doc.gerechten = doc.gerechten.filter((y) => y.van !== x.id || houden.has(y.id));
        for (const rij of rijenNu) {
          let y = rij.id && doc.gerechten.find((z) => z.id === rij.id);
          if (!y) doc.gerechten.push(y = { id: nieuwId(), recept: x.recept, van: x.id });
          Object.assign(y, { porties: rij.porties, dag: rij.dag, moment: rij.moment });
        }
      }
      const eigenResten = kook ? restenVan(doc.gerechten, x.id) : [];
      // Zonder restenblok (basisrecept): schuift het koken op, dan schuiven de resten mee.
      if (!metResten && x.dag && dag && dag !== x.dag) {
        const verschil = dagenTot(dag) - dagenTot(x.dag);
        for (const y of eigenResten) if (y.dag) y.dag = plusDagen(y.dag, verschil);
      }
      if (dag) x.dag = dag; else delete x.dag;
      x.moment = form.moment.value;
      if (form.keuze) {
        if (form.keuze.value) x.keuze = form.keuze.value; else delete x.keuze; // leeg = wat in huis is
        for (const y of eigenResten) { if (x.keuze) y.keuze = x.keuze; else delete y.keuze; }
      }
      x.porties = porties;
      // 'eten' alleen bewaren als er iets naar de vriezer gaat; anders volgt het uit de resten.
      const restSom = eigenResten.reduce((s, y) => s + y.porties, 0);
      if (dag && eten != null && eten + restSom < porties) x.eten = eten; else delete x.eten;
    });
  });
  dlg.querySelector("[data-weg]").addEventListener("click", () => pas((x, doc) => {
    // Een kookbeurt weghalen haalt ook de resten ervan weg.
    doc.gerechten = doc.gerechten.filter((y) => y.id !== g.id && !(kook && y.van === g.id));
  }));
  // "Ik eet hier niet": het vak wordt Elders. Bij een kookbeurt gaan de resten mee weg, en voor
  // die vrijgekomen vakken komt meteen een voorstel (zelfde knoppen als bij het weekplan).
  dlg.querySelector("[data-elders]")?.addEventListener("click", () => {
    const vrij = (kook ? resten : []).filter((y) => y.dag && y.dag >= vandaag()).map((y) => ({ dag: y.dag, moment: momentVan(y, data) }));
    wijzig("menu", (doc) => {
      doc.gerechten = doc.gerechten.filter((y) => y.id !== g.id && !(kook && y.van === g.id));
      doc.gerechten.push({ id: nieuwId(), dag: g.dag, moment, elders: true });
    }).then((d) => {
      dlg.close();
      const voorstel = stelVoorIn(d, vrij);
      melding(voorstel ? "Elders gezet; voor de vrijgekomen vakken staat een voorstel klaar" : "Elders gezet");
      herteken(d);
    }, fout);
  });
  dlg.querySelector("[data-klaar]")?.addEventListener("click", () => { dlg.close(); klaarMet(g, data, herteken); });
  dlg.showModal();
}

// "Gekookt" (een kookbeurt) of "Gegeten" (een portie uit de koelkast/vriezer). Stond het op een
// voorbije dag, dan is dat de datum (je vult het later in).
function klaarMet(g, data, herteken) {
  const r = data.recepten[g.recept];
  const datum = g.dag && g.dag < vandaag() ? g.dag : vandaag();
  // Boterhammen e.d.: meteen gegeten, met "Ongedaan maken".
  if (g.uit !== "voorraad" && !g.van && zonderKoken(r, data)) {
    return gegeten(data, { recept: r, porties: g.porties, keuze: g.keuze, datum, menuId: g.id })
      .then((x) => { if (x) { melding(`${r.titel}: gegeten`, x.terug); herteken(x.data); } }, fout);
  }
  if (g.uit !== "voorraad") {
    return gekookt({ data, recept: r, porties: g.porties, keuze: kiesKeuze(r, data, g.keuze), menuId: g.id, datum, klaar: herteken });
  }
  // Uit de voorraad: de portie die het eerst op moet.
  const p = bewaardePorties(data).find((x) => x.recept === g.recept);
  if (!p) {
    if (confirm(`Er ligt geen ${r.titel} meer in de koelkast of vriezer. Van het menu halen?`)) {
      wijzig("menu", (doc) => { doc.gerechten = doc.gerechten.filter((y) => y.id !== g.id); }).then(herteken, fout);
    }
    return;
  }
  // Gegeten (zoveel porties als gepland; één portie zonder vragen): blijft grijs op het menu staan.
  portieActie(data, p, "eten", () => wijzig("menu", (doc) => afvinken(doc, g.id, datum, momentNu(r, data))).then(herteken, fout), { n: g.porties, datum });
}

// "3 d", "2 wk", "4 mnd": hoe lang geleden, kort.
function kortGeleden(iso) {
  const n = -dagenTot(iso);
  return n <= 0 ? "vandaag" : n < 14 ? `${n} d` : n < 61 ? `${Math.round(n / 7)} wk` : `${Math.round(n / 30)} mnd`;
}

// Suggestie: titel, en waarom in kleine labels met een icoon (de hele zin staat in de tooltip).
function suggestieKaart(i, opMenu, metVoorraad, data) {
  const { r, dek } = i;
  const label = (ik, tekst, uitleg, klasse = "") => `<span class="rk-label${klasse ? ` ${klasse}` : ""}" title="${esc(uitleg)}">${ikoon(ik)}${esc(tekst)}</span>`;
  const labels = [];
  if (f.sortering === "favorieten") labels.push(label("heart", `${i.laatst.aantal}×`, `${i.laatst.aantal}× gegeten, laatst ${geleden(i.laatst.datum)}`));
  else labels.push(i.laatst ? label("clock", kortGeleden(i.laatst.datum), `Laatst gegeten ${geleden(i.laatst.datum)}`)
    : label("sparkles", "nieuw", "Nog niet gegeten"));
  if (i.bewaard) {
    const { koelkast, vriezer } = i.bewaard;
    labels.push(label("refrigerator", `${koelkast + vriezer} klaar`, `Al ${[koelkast && `${koelkast} in de koelkast`, vriezer && `${vriezer} in de vriezer`].filter(Boolean).join(" en ")}`));
  }
  if (metVoorraad && dek.totaal) {
    const n = dek.ontbreekt.length;
    labels.push(!n ? label("check", "in huis", "Alles in huis", "goed")
      : label("shopping-cart", `${n} kopen`, `Nog kopen: ${dek.ontbreekt.join(", ").toLowerCase()}`));
  }
  if (dek.gauw.length) {
    labels.push(label("triangle-alert", dek.gauw[0].naam.toLowerCase().replace(/\s*\(.*?\)/g, "") + (dek.gauw.length > 1 ? ` +${dek.gauw.length - 1}` : ""),
      `Gebruikt wat gauw op moet: ${dek.gauw.map((g) => `${g.naam.toLowerCase()} (${g.open ? "open, " : ""}${houdbaar(g.datum)})`).join(", ")}`, "waarsch"));
  }
  // Aanbiedingen: het grootste voordeel, de rest in de tooltip.
  const kort = i.actieKort || [];
  if (kort.length) labels.push(label("badge-percent", `−${kort[0].procent}%`, kort.map((x) => `${x.naam} −${x.procent}% (${x.uitleg})`).join("\n"), "actie"));
  if (i.ov.meest && i.ov.meest[1] >= 2) labels.push(label("refresh-cw", `${i.ov.meest[1]}× ${i.ov.meest[0]}`, `Deze week al ${i.ov.meest[1]}× ${i.ov.meest[0]}`, "zacht"));
  const al = opMenu.has(r.id);
  return `<div class="receptkaart suggestie met-bordje">
    ${bordjeSvg(bordje(r, data), 46)}
    <a class="rk-titel" href="#/recept/${esc(r.id)}">${esc(r.titel)}</a>
    ${r.ondertitel ? `<span class="rk-onder">${esc(r.ondertitel)}</span>` : ""}
    <span class="rk-labels">${labels.join("")}</span>
    <button class="knop klein" data-plan="${esc(r.id)}" ${al ? "disabled" : ""}>${al ? `${ikoon("check")}Gepland` : `${ikoon("calendar-plus")}Inplannen`}</button>
  </div>`;
}


// "Klaar om te eten": per plek één regel met wat er klaarstaat; tikken = gegeten, verplaatsen of weg.
function klaarRegels(data) {
  const per = new Map(); // "plek|recept" → {plek, recept, aantal, oud}
  for (const p of bewaardePorties(data)) {
    if (!data.recepten[p.recept]) continue;
    const k = `${p.plek}|${p.recept}`;
    const x = per.get(k) || { plek: p.plek, recept: p.recept, aantal: 0, oud: false };
    x.aantal += p.aantal;
    x.oud ||= portieStatus(p).oud;
    per.set(k, x);
  }
  return ["koelkast", "vriezer"].map((plek) => {
    const xs = [...per.values()].filter((x) => x.plek === plek);
    return xs.length ? `<div class="klaar-rij"><span class="klaar-plek ${plek}" title="${plek === "koelkast" ? "Koelkast" : "Vriezer"}">${ikoon(plek === "koelkast" ? "refrigerator" : "snowflake")}</span>
      ${xs.map((x) => `<button type="button" class="chip${x.oud ? " oud" : ""}" data-klaar="${esc(x.recept)}" data-plek="${plek}"
        title="${x.oud ? "Ligt er al een tijdje: eerst opeten" : "Gegeten, verplaatsen of weggooien"}">${esc(data.recepten[x.recept].titel)} <span class="chip-n">${nl(x.aantal, 1)}</span></button>`).join("")}</div>` : "";
  }).join("");
}

// De bewaarde porties van één recept op één plek, in een venster met de gewone knoppen.
function klaarVenster(data, recept, plek, herteken) {
  const dlg = document.createElement("dialog");
  dlg.className = "dialoog";
  dlg.innerHTML = `<div><h2 class="dl-kop">${esc(data.recepten[recept].titel)}</h2>
    ${portiesHtml(data, { plek, recept })}
    <div class="knoppen"><button class="knop" type="button" data-annuleer>Sluiten</button></div></div>`;
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelector("[data-annuleer]").addEventListener("click", () => dlg.close());
  koppelPorties(dlg, data, (d) => { dlg.close(); herteken(d); });
  dlg.showModal();
}

// "Ik ben weg": eerste dag weg en hoeveel dagen (terug = de dag daarna thuis). Bewaard als
// instellingen.vakantie {vertrek, terug}; Weghalen haalt het weg. Met "Ongedaan maken".
function vakantieDialoog(data, herteken) {
  const v = data.instellingen.vakantie;
  const dlg = document.createElement("dialog");
  dlg.className = "dialoog";
  dlg.innerHTML = `<form novalidate>
    <h2 class="dl-kop">Ik ben weg</h2>
    <p class="hint">De week ervoor helpt de app opmaken wat de reis niet overleeft, en komt alleen op de
      boodschappenlijst wat je dan nog nodig hebt (of wat lang goed blijft). Op de dagen dat je weg bent, plant hij niets.</p>
    <div class="twee">
      <label class="veld"><span>Eerste dag weg</span><input type="date" name="vertrek" value="${esc(v?.vertrek || "")}"></label>
      <label class="veld"><span>Hoeveel dagen</span><input type="number" name="dagen" min="1" max="120" step="1"
        value="${v ? dagenTot(v.terug) - dagenTot(v.vertrek) : 7}"></label>
    </div>
    <p class="hint" data-terug></p>
    <p class="fout" hidden></p>
    <div class="knoppen"><button class="knop primair" type="submit">Opslaan</button>
      ${v ? `<button class="knop" type="button" data-weghalen>Weghalen</button>` : ""}
      <button class="knop" type="button" data-annuleer>Annuleren</button></div>
  </form>`;
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  const form = dlg.querySelector("form");
  const geldig = () => /^\d{4}-\d{2}-\d{2}$/.test(form.vertrek.value) && Number(form.dagen.value) >= 1;
  const terug = () => plusDagen(form.vertrek.value, Math.round(Number(form.dagen.value)));
  const toon = () => { dlg.querySelector("[data-terug]").textContent = geldig() ? `Weer thuis op ${datumNl(terug())}.` : ""; };
  toon();
  form.addEventListener("input", toon);
  const bewaar = (nieuw, tekst) => {
    dlg.close();
    wijzig("instellingen", (doc) => { if (nieuw) doc.vakantie = nieuw; else delete doc.vakantie; }).then((d) => {
      melding(tekst, () => wijzig("instellingen", (doc) => { if (v) doc.vakantie = v; else delete doc.vakantie; }));
      herteken(d);
    }, (err) => melding(err.message));
  };
  dlg.querySelector("[data-annuleer]").addEventListener("click", () => dlg.close());
  dlg.querySelector("[data-weghalen]")?.addEventListener("click", () => bewaar(null, "Vakantie weggehaald"));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!geldig()) {
      const f = form.querySelector(".fout");
      f.textContent = "Vul de eerste dag weg en het aantal dagen in.";
      f.hidden = false;
      return;
    }
    bewaar({ vertrek: form.vertrek.value, terug: terug() }, `Weg van ${datumNl(form.vertrek.value)} tot ${datumNl(plusDagen(terug(), -1))}`);
  });
  dlg.showModal();
}

// De regel boven het rooster als er een vakantie is: wanneer, hoe lang nog thuis, en in de aanloop
// een link naar wat nog op moet (Voorraad). Na terugkomst: naar "Meestal in huis".
function vakantieRegel(reis) {
  if (!reis) return "";
  const n = dagenTot(reis.vertrek);
  const tekst = reis.thuis
    ? `Welkom terug. Bij <a href="#/boodschappen">Boodschappen</a> staat wat je meestal in huis hebt.`
    : `Weg ${esc(datumNl(reis.vertrek))} – ${esc(datumNl(plusDagen(reis.terug, -1)))}${reis.voor
      ? ` · ${n === 1 ? "vandaag je laatste dag thuis" : `nog ${n} dagen thuis`}` : " · weer thuis " + esc(datumNl(reis.terug))}${reis.aanloop
      ? ` · <a href="#/voorraad">wat moet nog op of de vriezer in?</a>` : ""}`;
  return `<p class="reisregel">${ikoon("plane")}<span>${tekst}</span></p>`;
}

export function menu(main, data, sortering) {
  if (sortering) f.sortering = sortering === "voorraad" ? "voorraad" : f.sortering;
  const herteken = (d) => menu(main, d);
  const nu = vandaag();
  // De komende dagen vanaf vandaag (met ‹ › verder kijken). Wat op een dag gepland
  // stond die al voorbij is, staat bij "Nog te koken".
  if (f.week && f.week <= nu) f.week = null;
  const begin = f.week || nu;
  const zichtbaar = SMAL.matches ? 7 : 4;
  const weekDagen = Array.from({ length: zichtbaar }, (_, n) => plusDagen(begin, n));
  const kiesDagen = tweeWeken(begin);

  // Weekrooster
  const gerechten = data.menu.gerechten.filter((g) => data.recepten[g.recept]);
  const elders = data.menu.gerechten.filter((g) => g.elders);
  const opMenu = new Set(gerechten.filter((g) => !g.gegeten).map((g) => g.recept));
  // "Nog te koken": wat op een voorbije dag stond (eerst, om af te vinken), dan de kooklijst
  // (zonder dag), wat het eerst gekookt moet bovenaan.
  const voorbijGepland = gerechten.filter((g) => !g.gegeten && g.dag && g.dag < nu);
  const zonderDag = gerechten.filter((g) => !g.gegeten && !g.dag)
    .map((g) => ({ g, u: !g.van && g.uit !== "voorraad" ? kookUiterlijk(g, data)?.dag || "9" : "99" }))
    .sort((a, b) => a.u.localeCompare(b.u)).map((x) => x.g);
  const inTePlannen = [...voorbijGepland, ...zonderDag];
  // Een ruw voorstel staat in de balk, niet in de vakken.
  const voorstel = huidigVoorstel();
  const inRooster = voorstel && !ruwVoorstel() ? voorstel.items : [];
  const reis = vakantieVan(data);
  // Alleen de maaltijden die je plant (keuze in het weekplan-venster, anders lunch en avondeten),
  // plus elk moment waar in deze dagen iets staat. De rest met één klik erbij.
  const gepland = data.instellingen.planner?.momenten || ["lunch", "diner"];
  const inBeeld = (m) => weekDagen.some((d) => gerechten.some((g) => g.dag === d && momentVan(g, data) === m)
    || elders.some((g) => g.dag === d && g.moment === m) || inRooster.some((i) => i.dag === d && i.moment === m));
  const momenten = MOMENTEN.filter(([m]) => f.alleMomenten || gepland.includes(m) || inBeeld(m));
  const verborgen = MOMENTEN.filter(([m]) => !momenten.some(([x]) => x === m));
  const rooster = `<div class="weekrooster" style="--dagen: ${zichtbaar}; --rijen: ${momenten.length + 1}">
    <div class="wr-labels" aria-hidden="true"><div></div>${momenten.map(([, naam]) => `<div class="wr-label">${naam}</div>`).join("")}</div>
    ${weekDagen.map((d) => { const afwezig = isWeg(data, d, reis); return `<section class="wr-dag${d === nu ? " vandaag" : ""}${afwezig ? " weg" : ""}">
      <h3 class="wr-dagkop">${esc(weekdag(d))} <small>${esc(datumNl(d).replace(/^\S+ /, ""))}${d === nu ? " · vandaag" : ""}${afwezig ? ` · ${ikoon("plane")}weg` : ""}</small></h3>
      ${momenten.map(([m, naam]) => {
        const hier = gerechten.filter((g) => g.dag === d && momentVan(g, data) === m);
        const weg = elders.filter((g) => g.dag === d && g.moment === m);
        const vs = inRooster.filter((i) => i.dag === d && i.moment === m);
        const leeg = !hier.length && !vs.length && !weg.length;
        return `<div class="wr-cel${leeg ? " leeg" : ""}">
          <span class="wr-celkop">${naam}</span>
          ${weg.map(eldersTegel).join("")}
          ${hier.map((g) => tegel(g, data, gerechten)).join("")}
          ${vs.map((i) => voorstelTegel(i, data)).join("")}
          ${weg.length || (afwezig && leeg) ? "" : `<button type="button" class="wr-plus${leeg ? "" : " klein"}" data-dag="${d}" data-moment="${m}"
            aria-label="${esc(naam)} op ${esc(datumNl(d))}: gerecht kiezen" title="Gerecht kiezen">${ikoon("plus")}</button>`}
        </div>`;
      }).join("")}
    </section>`; }).join("")}
  </div>`;

  // Suggesties: dezelfde score als het kiesvenster en het weekplan (gerechtScore).
  const onderdeel = new Set(data.categorieen.filter((c) => c.onderdeel).map((c) => c.id));
  const kandidaten = Object.values(data.recepten).filter((r) => !r.variant_van && !onderdeel.has(r.categorie));
  const cats = data.categorieen.filter((c) => kandidaten.some((r) => r.categorie === c.id));
  const bewaard = bewaardPerGerecht(data);
  const metVoorraad = data.voorraad.ingredienten.length > 0;
  const gauw = gauwOp(data);
  const ctx = { week: dezeWeek(data), laatst: laatstGegeten(data), metVoorraad, cache: new Map() };
  let items = kandidaten
    .filter((r) => f.categorie === "alle" || r.categorie === f.categorie)
    .map((r) => {
      const s = gerechtScore(r, data, ctx);
      return { r, ...s, laatst: s.l, bewaard: bewaard[r.id], veg: afgeleideTags(r, data).vegetarisch };
    })
    .filter((i) => !f.vegetarisch || i.veg)
    .map((i) => ({ ...i, actieKort: actieKort(i.actie, data) }));
  const metActies = heeftAanbiedingen(data);
  if (f.sortering === "aanbieding" && !metActies) f.sortering = "aanbevolen";
  const dagen = (i) => (i.laatst ? -dagenTot(i.laatst.datum) : 60);
  const schud = (a, b) => dagwaarde(a.r.id) - dagwaarde(b.r.id);
  // Wat al klaar in de koelkast/vriezer ligt hoef je niet te koken: achteraan.
  const alKlaar = (a, b) => !!a.bewaard - !!b.bewaard;
  if (f.sortering === "voorraad") {
    // Wat je nu kunt maken eerst (het minst te kopen), dan wat gauw op moet.
    items.sort((a, b) => alKlaar(a, b) || a.dek.ontbreekt.length - b.dek.ontbreekt.length
      || b.dek.gauw.length - a.dek.gauw.length || b.score - a.score || schud(a, b));
  } else if (f.sortering === "aanbieding") {
    // Wat deze week (tot 6 dagen vooruit) in de aanbieding is bij AH of Jumbo.
    items = items.filter((i) => i.actie.length);
    items.sort((a, b) => alKlaar(a, b) || b.actie.length - a.actie.length || b.score - a.score || schud(a, b));
  } else if (f.sortering === "favorieten") {
    // Wat je vaker hebt gegeten, en al even niet: "kook nog eens".
    items = items.filter((i) => i.laatst?.aantal >= 2 && dagen(i) >= 7);
    items.sort((a, b) => b.laatst.aantal - a.laatst.aantal || dagen(b) - dagen(a) || schud(a, b));
  } else {
    items.sort((a, b) => alKlaar(a, b) || b.score - a.score || schud(a, b));
  }

  const klaar = klaarRegels(data);
  main.innerHTML = `
    <h1 class="paginatitel">Wat eten we?</h1>
    ${klaar ? `<section class="klaar"><h2 class="kop2">Klaar om te eten</h2>${klaar}</section>` : ""}

    <section class="blokje">
      <div class="kopregel weekkop"><h2 class="kop2">${begin === nu ? `De komende ${zichtbaar} dagen` : `${esc(datumNl(begin))} – ${esc(datumNl(weekDagen.at(-1)))}`}</h2>
        <span class="weeknav">
          ${begin > nu ? `<button class="ikoonknop" data-week="-${zichtbaar}" title="Eerder" aria-label="Eerder">${ikoon("chevron-left")}</button>
            <button class="knop klein" data-week="0">Vandaag</button>` : ""}
          <button class="ikoonknop" data-week="${zichtbaar}" title="Later" aria-label="Later">${ikoon("chevron-right")}</button>
          <button class="ikoonknop${reis ? " gekozen" : ""}" data-vakantie title="Ik ben weg (vakantie)" aria-label="Ik ben weg">${ikoon("plane")}</button>
          ${voorstel ? "" : `<button class="knop klein primair" data-voorstel
            title="Vult de lege vakken: wat je lang niet at, wat in huis is en gauw op moet, met afwisseling">${ikoon("sparkles")}Weekplan voorstellen</button>`}
        </span></div>
      ${vakantieRegel(reis)}
      ${voorstel ? voorstelBalk(data, weekDagen.at(-1)) : ""}
      ${inTePlannen.length ? `<div class="wr-los"><h3 class="wr-loskop">Nog te koken
        ${voorbijGepland.length ? `<button type="button" class="knop klein" data-alsgepland
          title="Alles wat op een voorbije dag stond vastleggen op die dag, zoals gepland (koken, resten, voorraad). Wat niet doorging: ✎ per gerecht.">${ikoon("check")}Gegeten zoals gepland</button>` : ""}</h3>
        <div class="wr-lostegels">${inTePlannen.map((g) => tegel(g, data, gerechten)).join("")}</div></div>` : ""}
      ${rooster}
      ${verborgen.length || f.alleMomenten ? `<p class="na-rooster"><button type="button" class="linkknop" data-momenten>${f.alleMomenten
        ? "Minder maaltijden tonen" : `+ ${verborgen.map(([, n]) => n.toLowerCase()).join(" en ")}`}</button></p>` : ""}
    </section>

    <section class="blokje">
      <h2 class="kop2">Suggesties</h2>
      <div class="filters">
        <div class="chipgroep">
          <button class="chip${f.sortering === "aanbevolen" ? " aan" : ""}" data-sort="aanbevolen" title="Lang niet gegeten, afwisseling, wat gauw op moet, wat in huis is">${ikoon("sparkles")}Aanbevolen</button>
          <button class="chip${f.sortering === "voorraad" ? " aan" : ""}" data-sort="voorraad" title="Met wat ik in huis heb">${ikoon("package")}In huis</button>
          <button class="chip${f.sortering === "favorieten" ? " aan" : ""}" data-sort="favorieten" title="Vaak gegeten, al even niet">${ikoon("heart")}Favorieten</button>
          ${metActies ? `<button class="chip${f.sortering === "aanbieding" ? " aan" : ""}" data-sort="aanbieding" title="Met ingrediënten in de aanbieding">${ikoon("badge-percent")}Aanbieding</button>` : ""}
          <span class="filter-rechts">
            <select class="filterkeuze" data-categorie aria-label="Categorie"><option value="alle">Alle categorieën</option>${cats.map((c) =>
              `<option value="${esc(c.id)}" ${f.categorie === c.id ? "selected" : ""}>${esc(c.naam)}</option>`).join("")}</select>
            <button class="chip${f.vegetarisch ? " aan" : ""}" data-veg title="Alleen vegetarisch">${ikoon("leaf")}Vega</button>
          </span>
        </div>
      </div>
      ${f.sortering === "voorraad" && !metVoorraad
        ? `<p class="waarschuwing los">Je voorraad is nog leeg: zet bij <a href="#/voorraad">Voorraad</a> wat je in huis hebt.</p>` : ""}
      ${gauw.length ? `<p class="gauwregel">${ikoon("triangle-alert")}<span title="${esc(gauw.map((x) => `${x.ing?.naam || x.p.ingredient} (${x.p.geopend ? "open, " : ""}${x.datum !== opTegen(x.p, data) ? `vóór vertrek, ${datumNl(x.datum)}` : houdbaar(x.datum)})`).join("\n"))}">Gauw op:
        ${esc(gauw.slice(0, 4).map((x) => (x.ing?.naam || x.p.ingredient).toLowerCase().replace(/\s*\(.*?\)/g, "")).join(", "))}${gauw.length > 4 ? ` +${gauw.length - 4}` : ""}</span>
        ${f.sortering !== "voorraad" ? `<button class="chip" data-gauw>Recepten hiermee</button>` : ""}
        <button class="chip" data-idee title="Wat weg dreigt te gaan en nog in geen recept samen zit: een idee om met Claude uit te werken">${ikoon("lightbulb")}Recept-idee</button></p>` : ""}
      ${items.length ? `<div class="raster">${items.slice(0, f.aantal).map((i) => suggestieKaart(i, opMenu, metVoorraad, data)).join("")}</div>
        ${items.length > f.aantal ? `<p><button class="chip leeg" data-meer>Meer</button></p>` : ""}`
        : `<p class="leeg-tekst">${f.sortering === "favorieten"
          ? "Nog geen favorieten: wat je vaker eet, komt hier vanzelf."
          : f.sortering === "aanbieding" ? "Deze week niets in de aanbieding voor je recepten."
          : "Geen recepten met deze keuzes."}</p>`}
    </section>`;

  // Klaar om te eten
  main.querySelectorAll(".klaar-rij [data-klaar]").forEach((b) => b.addEventListener("click", () => klaarVenster(data, b.dataset.klaar, b.dataset.plek, herteken)));

  // Weekrooster
  main.querySelectorAll("[data-week]").forEach((b) => b.addEventListener("click", () => {
    const d = Number(b.dataset.week);
    f.week = d ? plusDagen(begin, d) : null;
    herteken(data);
  }));
  main.querySelector("[data-idee]")?.addEventListener("click", () => ideeVenster(data));
  main.querySelector("[data-vakantie]")?.addEventListener("click", () => vakantieDialoog(data, herteken));
  main.querySelector("[data-momenten]")?.addEventListener("click", () => { f.alleMomenten = !f.alleMomenten; herteken(data); });
  main.querySelectorAll(".wr-plus").forEach((b) => b.addEventListener("click", () => {
    const { dag, moment } = b.dataset;
    kiesGerecht(data, dag, moment, ({ soort, id }) => zetOpMenu(data, { soort, id, dag, moment }, herteken));
  }));
  main.querySelectorAll("[data-weg-elders]").forEach((b) => b.addEventListener("click", () => {
    const id = b.closest("[data-elders]").dataset.elders;
    wijzig("menu", (doc) => { doc.gerechten = doc.gerechten.filter((g) => g.id !== id); }).then(herteken, fout);
  }));
  main.querySelectorAll(".wr-gerecht[data-id]").forEach((el) => {
    const g = gerechten.find((x) => x.id === el.dataset.id);
    if (!g) return;
    el.querySelector("[data-open]").addEventListener("click", () => gerechtDialoog(g, data, kiesDagen, herteken));
    el.querySelector("[data-klaar]")?.addEventListener("click", () => klaarMet(g, data, herteken));
  });
  main.querySelector("[data-alsgepland]")?.addEventListener("click", (e) => {
    e.currentTarget.disabled = true;
    alsGepland(data, voorbijGepland).then(({ data: d, terug, aantal }) => {
      melding(`${aantal} ${aantal === 1 ? "maaltijd" : "maaltijden"} vastgelegd zoals gepland`, terug);
      herteken(d);
    }, fout);
  });
  main.querySelector("[data-voorstel]")?.addEventListener("click", () => planDialoog(data, (opties) => {
    f.week = opties.begin > nu ? opties.begin : null;
    herteken(data);
  }));
  koppelVoorstel(main, data, herteken);

  // Suggesties
  main.querySelector(".filters").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.sort) f.sortering = b.dataset.sort;
    else if (b.dataset.cat) f.categorie = b.dataset.cat;
    else if ("veg" in b.dataset) f.vegetarisch = !f.vegetarisch;
    f.aantal = STAP;
    // #/menu/voorraad zou de sortering bij opnieuw tekenen terugzetten
    if (location.hash.startsWith("#/menu")) history.replaceState(null, "", "#/");
    herteken(data);
  });
  main.querySelector("[data-categorie]").addEventListener("change", (e) => {
    f.categorie = e.target.value;
    f.aantal = STAP;
    herteken(data);
  });
  main.querySelector("[data-meer]")?.addEventListener("click", () => { f.aantal += STAP; herteken(data); });
  main.querySelector("[data-gauw]")?.addEventListener("click", () => {
    f.sortering = "voorraad";
    f.aantal = STAP;
    herteken(data);
  });
  main.querySelectorAll("[data-plan]").forEach((b) => b.addEventListener("click", () => inplannen(data, data.recepten[b.dataset.plan], herteken)));
}
