import { afgeleideTags, groepVan, rekenIng, voeding } from "../voeding.js";
import { dagenTot, datumNl, esc, euro, geleden, hoeveelheid, melding, nl, vandaag, weekdag } from "../util.js";
import { MOMENT_NAAM, dekking, keuzeNamen, kiesKeuze, kookbeurtOpMenu, momentVan, optieInHuis, zelfGegeten, zonderKoken } from "../planning.js";
import { gegeten, gekookt } from "./gekookt.js";
import { inplannen } from "./menu.js";
import { ikoon } from "../iconen.js";
import { bordje, bordjeLegenda, bordjeSvg } from "../bordje.js";

// Gekozen porties en keuze per recept, zolang de pagina open is (ook gebruikt door de kookstand).
// Keuzes "naar voorraad": leeg tot je zelf kiest; dan volgt het wat in huis is. "Vrij kiezen"
// (beleg en groente): altijd leeg, wat erop zat zeg je bij het eten.
const staat = {};
export const receptStaat = (id, r) =>
  (staat[id] ||= { porties: r.porties || 1, keuze: r.keuzes?.naar_voorraad || r.keuzes?.vrij_kiezen ? null : r.keuzes?.opties?.[0]?.id });

// "Vrij kiezen" (boterhammen): alles wat erop kan, per groep; wat niet in huis is lichter. De
// cijfers erboven rekenen met wat de app verwacht dat je neemt (kiesKeuze).
function vrijKiezenHtml(r, data, keuze) {
  const opties = r.keuzes.opties;
  return `<div class="keuze"><span class="label">${esc(r.keuzes.titel || "Keuze")}
      <small title="Bij ✓ Gegeten tik je aan wat erop zat">kies je bij het eten</small></span>
    <div class="keuze-inhoud">
      ${[...new Set(opties.map(groepVan))].map((gr) => `<p class="vrij-groep">${gr ? `<b>${esc(gr)}</b> ` : ""}${opties.filter((o) => groepVan(o) === gr)
        .map((o) => { const thuis = optieInHuis(o, data).inHuis; return `<span class="tag${thuis ? "" : " uit"}" title="${esc(
          [(o.ingredienten || []).map((x) => hoeveelheid(x, 1) + (x.eenheid === "stuk" ? " stuk" : "")).filter(Boolean).join(" + "), thuis ? "in huis" : "niet in huis"].filter(Boolean).join(" · "))}">${esc(o.naam)}</span>`; }).join("")}</p>`).join("")}
      <p class="hint">Gerekend met ${esc(keuzeNamen(r, keuze).toLowerCase() || "alleen brood")}. Neem je twee dingen uit één groep, dan telt van elk de helft.</p>
    </div></div>`;
}

// Recent toegevoegd of aangepast (bv. door Claude)? "nieuw", "aangepast" of null.
// De eerste grote import uit Canva (14-15 nov 2026) telt niet als nieuw.
const EERSTE_IMPORT = "2026-11-15";
export function recentGewijzigd(r, dagen = 7) {
  const w = r.wijzigingen || [];
  const laatst = w.at(-1);
  if (!laatst || -dagenTot(laatst.datum) > dagen) return null;
  if (laatst.datum <= EERSTE_IMPORT && /^Geïmporteerd uit Canva/.test(laatst.wat)) return null;
  return w.length === 1 ? "nieuw" : "aangepast";
}

function regelHtml(regel, data, factor, attrs = "") {
  const ing = data.ingredienten[regel.ingredient];
  const naam = esc(regel.naam || ing?.naam || regel.recept || "");
  let naamHtml = naam;
  if (regel.recept && data.recepten[regel.recept]) {
    naamHtml = `<a href="#/recept/${esc(regel.recept)}">${naam}</a>`;
  } else if (ing) {
    const rek = rekenIng(data.ingredienten, regel.ingredient); // algemene soort: waarden van het standaardmerk
    const twijfel = rek.controleren || (rek.per_100g == null && !rek.verwaarloosbaar);
    naamHtml = `<a class="ing-link" href="#/ingredient/${esc(regel.ingredient)}">${naam}</a>`
      + (twijfel ? ` <span class="twijfel" title="Voedingswaarde ontbreekt of moet gecontroleerd worden">?</span>` : "");
  }
  return `<li${attrs}><span class="hv">${esc(hoeveelheid(regel, factor))}</span><span class="nm">${naamHtml}</span></li>`;
}

function cijfer(label, waarde) {
  return `<span class="cijfer"><b>${waarde}</b> <small>${label}</small></span>`;
}

export function recept(main, data, id) {
  const r = data.recepten[id];
  if (!r) {
    main.innerHTML = `<p class="leeg-tekst">Recept niet gevonden. <a href="#/recepten">Terug naar recepten</a></p>`;
    return;
  }
  const opties = r.keuzes?.opties || [];
  const s = receptStaat(id, r);
  const keuze = kiesKeuze(r, data, s.keuze); // wat je koos, of wat bij de voorraad past
  const zk = zonderKoken(r, data);
  const recent = recentGewijzigd(r);
  const basis = r.porties || 1;
  const factor = s.porties / basis;
  const t = voeding(r, data, keuze);
  const tags = afgeleideTags(r, data);
  const basisId = r.variant_van || r.id;
  const varianten = [data.recepten[basisId], ...Object.values(data.recepten)
    .filter((x) => x.variant_van === basisId)].filter(Boolean);
  const optie = opties.find((o) => o.id === keuze);
  const cat = data.categorieen.find((c) => c.id === r.categorie);
  const opMenu = data.menu.gerechten.some((g) => g.recept === id && !g.gegeten);
  const kookbeurt = kookbeurtOpMenu(data, id); // die wordt bij "Gekookt…" op het menu afgevinkt
  const keerGegeten = data.logboek.maaltijden.filter((m) => m.recept === id && zelfGegeten(m));
  const laatst = keerGegeten.map((m) => m.datum).sort().at(-1);
  const bewaard = data.voorraad.porties.filter((p) => p.recept === id);
  const eenheid = (n) => (r.porties ? (n === 1 ? "portie" : "porties") : "×");
  // Al gepland? Dan zeggen wanneer ("✓ do lunch").
  const gepland = data.menu.gerechten.filter((g) => g.recept === id && !g.gegeten && g.dag).sort((a, b) => a.dag.localeCompare(b.dag))[0];
  // Wat je ervan in huis hebt, voor dit aantal porties (alleen als je een voorraad bijhoudt).
  const dek = data.voorraad.ingredienten.length ? dekking(r, data, s.porties, keuze) : null;
  const delen = bordje(r, data, keuze);
  const inHuis = !dek || !dek.totaal ? ""
    : `<p class="in-huis">${dek.ontbreekt.length ? `<b>${ikoon("shopping-cart")}Nog kopen:</b> ${esc(dek.ontbreekt.slice(0, 4).join(", ").toLowerCase())}${
      dek.ontbreekt.length > 4 ? ` en nog ${dek.ontbreekt.length - 4}` : ""}` : `<span class="goed">${ikoon("check")}Alles in huis</span>`}${
      dek.gauw.length ? ` · <span class="rk-gauw">${ikoon("triangle-alert")}${esc(dek.gauw.map((x) => x.naam.toLowerCase()).join(", "))} gauw op</span>` : ""}</p>`;

  main.innerHTML = `
    <div class="actiebalk">
      <a class="terug" href="#/recepten">← Recepten</a>
      <span class="acties">
        ${zk ? "" : `<a class="knop klein primair" href="#/recept/${esc(id)}/koken" title="Kookstand: stap voor stap">${ikoon("chef-hat")}Koken</a>`}
        ${opMenu ? `<a class="knop klein" href="#/" title="Staat op het menu">${ikoon("calendar")}${gepland ? esc(`${weekdag(gepland.dag)} ${MOMENT_NAAM[momentVan(gepland, data)].toLowerCase()}`) : "Op je kooklijst"}</a>`
          : `<button class="knop klein" data-plan title="Deze week koken, of op een dag en maaltijd">${ikoon("calendar-plus")}Inplannen</button>`}
        ${zk ? `<button class="knop klein" data-gekookt title="Vandaag gegeten: in het logboek">${ikoon("check")}Gegeten</button>`
          : `<button class="knop klein" data-gekookt title="In het logboek, porties bewaren">${ikoon("check")}Gekookt</button>`}
        <a class="ikoonknop alleen-laptop" href="#/recept/${esc(id)}/bewerken" title="Bewerken" aria-label="Bewerken">${ikoon("pencil")}</a>
      </span>
    </div>
    <article class="kaart">
      <header class="kaart-kop">
        <div>
          ${recent ? `<span class="badge nieuw" title="${esc(r.wijzigingen.at(-1).wat)}">${recent}</span>` : ""}
          <h1 class="titel">${esc(r.titel)}</h1>
          ${r.ondertitel ? `<p class="ondertitel">${esc(r.ondertitel)}</p>` : ""}
        </div>
        ${delen ? `<div class="kop-bordje">${bordjeSvg(delen, 84, "groot")}${bordjeLegenda(delen)}</div>` : ""}
      </header>
      ${varianten.length > 1 ? `<nav class="tabs">${varianten.map((v) =>
        `<a class="tab${v.id === r.id ? " aan" : ""}" href="#/recept/${esc(v.id)}">${esc(v.id === basisId ? "Origineel" : v.ondertitel || v.titel)}</a>`).join("")}</nav>` : ""}
      <section class="cijfers">
        <div class="blok"><span class="label">Totaal gerecht</span>
          ${cijfer("kcal", nl(t.kcal * factor))}${cijfer("eiwit", `${nl(t.eiwit * factor)}g`)}</div>
        ${r.porties || r.opbrengst_g ? (() => {
          const d = r.porties ? basis : r.opbrengst_g / 100;
          const dec = r.porties ? 0 : 1;
          return `<div class="blok"><span class="label">${r.porties ? "Per portie" : `Per 100 g · opbrengst ±${nl(r.opbrengst_g * factor)} g`}</span>
          ${cijfer("kcal", nl(t.kcal / d))}${cijfer("eiwit", `${nl(t.eiwit / d, dec)}g`)}
          ${cijfer("vet", `${nl(t.vet / d, dec)}g`)}${cijfer("koolhydraten", `${nl(t.koolhydraten / d, dec)}g`)}</div>`;
        })() : ""}
        <div class="blok porties">
          <button class="stapper" data-d="-1" aria-label="Minder">−</button>
          <span class="aantal">${r.porties ? s.porties : `×${s.porties}`}</span>
          <button class="stapper" data-d="1" aria-label="Meer">+</button>
          <span class="label">${r.porties ? (s.porties === 1 ? "portie" : "porties") : "keer"}</span>
        </div>
      </section>
      ${t.onvolledig.size ? `<p class="waarschuwing">Voedingswaarde onvolledig: geen gegevens voor ${esc([...t.onvolledig].join(", "))}.</p>` : ""}
      ${r.keuzes?.vrij_kiezen ? vrijKiezenHtml(r, data, keuze) : opties.length ? `<div class="keuze"><span class="label">${esc(r.keuzes.titel || "Keuze")}${r.keuzes.naar_voorraad && !s.keuze
          ? ` <small title="Kiest vanzelf wat bij je voorraad past; tik een andere om die te bekijken">past bij wat in huis is</small>` : ""}</span>
        <nav class="tabs">${opties.map((o) => `<button class="tab${o.id === keuze ? " aan" : ""}" data-keuze="${esc(o.id)}">${esc(o.naam)}</button>`).join("")}</nav>
        ${optie ? `<div class="keuze-inhoud">${optie.keuken ? `<p class="keuken">${esc(optie.keuken)}</p>` : ""}
          <ul class="ingr">${optie.ingredienten.map((x) => regelHtml(x, data, factor)).join("")}</ul></div>` : ""}
      </div>` : ""}
      <section class="bereiding">
        <div class="kol-ingr">
          <h2 class="label">Ingrediënten</h2>
          ${inHuis}
          <ul class="ingr">${r.stappen.map((st, i) => (st.ingredienten || [])
            .map((x, j) => regelHtml(x, data, factor,
              ` data-stap="${i}"${j === 0 && i > 0 ? ` class="groepstart"` : ""}`)).join("")).join("")}</ul>
        </div>
        <div class="kol-stappen">
          <h2 class="label">Bereiding</h2>
          <ol class="stappenlijst">${r.stappen.map((st, i) =>
            `<li data-stap="${i}" tabindex="0">${esc(st.instructie)}</li>`).join("")}</ol>
        </div>
      </section>
    </article>
    <section class="meta">
      <div class="meta-rij"><span class="label">Categorie</span> ${esc(cat?.naam || r.categorie)}</div>
      <div class="meta-rij"><span class="label">Gegeten</span> ${laatst
        ? `${esc(geleden(laatst))} <small>(${esc(datumNl(laatst))}${keerGegeten.length > 1 ? `, ${keerGegeten.length}× in het logboek` : ""})</small>`
        : `<small>nog niet in het logboek</small>`}</div>
      ${bewaard.length ? `<div class="meta-rij"><span class="label">Bewaard</span> ${bewaard.map((p) =>
        `${p.aantal}${r.porties ? " " : ""}${eenheid(p.aantal)} in de ${p.plek} <small>(gekookt ${esc(datumNl(p.gekookt))})</small>`).join(", ")}
        · <a href="#/voorraad">voorraad</a></div>` : ""}
      ${tags.eiwit.length ? `<div class="meta-rij"><span class="label">Eiwit</span> ${tags.eiwit.map((x) => `<span class="tag">${esc(x)}</span>`).join("")}</div>` : ""}
      ${tags.groente.length ? `<div class="meta-rij"><span class="label">Groente</span> ${tags.groente.map((x) => `<span class="tag">${esc(x)}</span>`).join("")}</div>` : ""}
      ${[...(r.tags?.keuken || []), ...(r.tags?.vibe || []), ...(tags.vegetarisch ? ["vegetarisch"] : [])].length
        ? `<div class="meta-rij"><span class="label">Tags</span> ${[...(r.tags?.keuken || []), ...(r.tags?.vibe || []), ...(tags.vegetarisch ? ["vegetarisch"] : [])].map((x) => `<span class="tag">${esc(x)}</span>`).join("")}</div>` : ""}
      <div class="meta-rij"><span class="label">Kosten</span> ${r.porties ? `${euro(t.kosten / basis)} per portie` : euro(t.kosten)}
        ${t.zonder_prijs.size ? `<small title="${esc([...t.zonder_prijs].join(", "))}">(excl. ${t.zonder_prijs.size} ingrediënt${t.zonder_prijs.size === 1 ? "" : "en"} zonder prijs)</small>` : ""}</div>
      ${r.notities?.length ? `<div class="meta-blok"><span class="label">Notities</span><ul>${r.notities.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>` : ""}
      ${r.wijzigingen?.length ? `<div class="meta-blok"><span class="label">Wijzigingen</span><ul class="wijz">${[...r.wijzigingen].reverse().map((w) => `<li><time>${esc(w.datum)}</time> ${esc(w.wat)}</li>`).join("")}</ul></div>` : ""}
      ${r.bron?.canva ? `<div class="meta-rij"><a href="https://www.canva.com/design/${esc(r.bron.canva)}/view" target="_blank" rel="noopener">Origineel in Canva ↗</a></div>` : ""}
    </section>`;

  // Inplannen: "Wanneer?" (het eerste vrije moment staat al gekozen), dan op het menu.
  main.querySelector("[data-plan]")?.addEventListener("click", () =>
    inplannen(data, r, (d) => recept(main, d, id), { porties: s.porties, keuze: s.keuze }));
  main.querySelector("[data-gekookt]").addEventListener("click", () => {
    if (!zk) return gekookt({ data, recept: r, porties: s.porties, keuze, menuId: kookbeurt?.id, klaar: (d) => recept(main, d, id) });
    // Zonder koken: vandaag gegeten; stond het voor vandaag (of eerder) op het menu, dan gaat het daar af.
    const plan = kookbeurt?.dag && kookbeurt.dag <= vandaag() ? kookbeurt : null;
    gegeten(data, { recept: r, porties: s.porties, keuze: s.keuze || plan?.keuze, menuId: plan?.id })
      .then((x) => { if (x) { melding(`${r.titel}: gegeten`, x.terug); recept(main, x.data, id); } }, (err) => melding(err.message));
  });

  main.querySelectorAll(".stapper").forEach((b) => b.addEventListener("click", () => {
    s.porties = Math.max(1, s.porties + Number(b.dataset.d));
    recept(main, data, id);
  }));
  main.querySelectorAll("[data-keuze]").forEach((b) => b.addEventListener("click", () => {
    s.keuze = b.dataset.keuze;
    recept(main, data, id);
  }));

  // Stap aanwijzen licht de bijbehorende ingrediënten op; aanklikken zet hem vast
  // als "huidige stap" (handig tijdens het koken).
  const licht = (stap, klasse, aan) => main
    .querySelectorAll(`.bereiding [data-stap="${stap}"]`)
    .forEach((el) => el.classList.toggle(klasse, aan));
  main.querySelectorAll(".stappenlijst li").forEach((li) => {
    const n = li.dataset.stap;
    li.addEventListener("mouseenter", () => licht(n, "licht", true));
    li.addEventListener("mouseleave", () => licht(n, "licht", false));
    const kies = () => {
      const was = li.classList.contains("huidig");
      main.querySelectorAll(".bereiding .huidig").forEach((el) => el.classList.remove("huidig"));
      if (!was) licht(n, "huidig", true);
    };
    li.addEventListener("click", kies);
    li.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); kies(); } });
  });
}
