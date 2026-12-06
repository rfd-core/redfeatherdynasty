/**
 * Oracle of Tehuti — Metu Neter 70-Card Daily Reader Engine
 * Red Feather Dynasty (rfd-core/redfeatherdynasty)
 * Aligns user's birth date with the 11 Paut Neteru Significators (Spheres 0-10)
 * and draws a deterministic daily 2-card Combined Metutu spread from /oracle-deck.json.
 */
(function () {
  const STORAGE_KEY = "rfd_oracle_birthdate";
  const DECK_URLS = ["/oracle-deck.json", "./oracle-deck.json"];
  let deckData = null;

  function safeReadStorage(key) {
    try {
      return window.localStorage ? window.localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  function safeWriteStorage(key, value) {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // Ignore storage blocks in private/sandboxed browsing contexts
    }
  }

  // Deterministic 32-bit FNV-1a hash for reproducible daily card draws
  function hashSeed(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  // Reduce YYYY-MM-DD birth date to Paut Neteru Sphere (0 = Amen [11], 1-10 = Ausar..Geb)
  function calculateNatalSphere(birthDateStr) {
    const digits = String(birthDateStr || "").replace(/\D/g, "");
    if (digits.length !== 8) return 4; // Default to Sphere 4 (Maat) if malformed
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      sum += parseInt(digits[i], 10);
    }
    while (sum > 11) {
      sum = String(sum)
        .split("")
        .reduce(function (acc, d) {
          return acc + parseInt(d, 10);
        }, 0);
    }
    return sum === 11 ? 0 : sum;
  }

  function getTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function classifySuit(suitStr) {
    const s = String(suitStr || "");
    if (s.indexOf("Success") !== -1) return "Success";
    if (s.indexOf("Failure") !== -1) return "Failure";
    return "Timing";
  }

  async function loadDeck() {
    if (deckData) return deckData;
    let lastError = null;
    for (let i = 0; i < DECK_URLS.length; i++) {
      const url = DECK_URLS[i];
      try {
        const res = await fetch(url, {
          cache: "no-cache",
          headers: { Accept: "application/json" }
        });
        if (!res.ok) {
          lastError = new Error("HTTP " + res.status + " loading " + url);
          continue;
        }
        const parsed = await res.json();
        if (
          !parsed ||
          !Array.isArray(parsed.significators_paut_neteru) ||
          !Array.isArray(parsed.metutu_70) ||
          parsed.metutu_70.length === 0
        ) {
          lastError = new Error("Invalid Metu Neter deck structure from " + url);
          continue;
        }
        deckData = parsed;
        return deckData;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error("Unable to load /oracle-deck.json");
  }

  function computeDailyReading(deck, birthDateStr, targetDateStr) {
    const activeDate = targetDateStr || getTodayISO();
    const natalSphere = calculateNatalSphere(birthDateStr);
    const significator =
      deck.significators_paut_neteru.find(function (s) {
        return s.sphere === natalSphere;
      }) || deck.significators_paut_neteru[0];

    const totalCards = deck.metutu_70.length; // 70
    const idx1 = hashSeed(birthDateStr + "|" + activeDate + "|METUT_1") % totalCards;
    let idx2 = hashSeed(birthDateStr + "|" + activeDate + "|METUT_2") % totalCards;
    if (idx2 === idx1) {
      idx2 = (idx1 + 7) % totalCards;
    }

    const metut1 = deck.metutu_70[idx1];
    const metut2 = deck.metutu_70[idx2];
    const comboKey = classifySuit(metut1.suit) + " + " + classifySuit(metut2.suit);
    const rules = deck.combination_rules || {};
    const synthesis =
      rules[comboKey] ||
      "Align both active Metutu with your Natal Significator Hekau before acting.";

    const sphereResonance =
      metut1.sphere === natalSphere || metut2.sphere === natalSphere
        ? "Direct Natal Resonance: Today's draw activates your primary " +
          significator.neter +
          " (Sphere " +
          natalSphere +
          ") faculty."
        : "Cross-Sphere Calibration: Channel " +
          metut1.neter +
          " (Sphere " +
          metut1.sphere +
          ") and " +
          metut2.neter +
          " (Sphere " +
          metut2.sphere +
          ") through your " +
          significator.neter +
          " baseline.";

    return {
      date: activeDate,
      birthDate: birthDateStr,
      natalSphere: natalSphere,
      significator: significator,
      metut1: metut1,
      metut2: metut2,
      comboKey: comboKey,
      synthesis: synthesis,
      sphereResonance: sphereResonance
    };
  }

  function el(tag, cssText, text) {
    const node = document.createElement(tag);
    if (cssText) node.setAttribute("style", cssText);
    if (typeof text === "string") node.textContent = text;
    return node;
  }

  function buildLabeledParagraph(label, value, color) {
    const p = el("p", "font-size:0.85rem; color:" + color + "; margin:0.4rem 0;");
    const strong = document.createElement("strong");
    strong.textContent = label + " ";
    p.appendChild(strong);
    p.appendChild(document.createTextNode(String(value || "")));
    return p;
  }

  function renderStatusMessage(container, message, color) {
    container.textContent = "";
    container.appendChild(
      el("p", "color:" + color + "; margin-top:0.85rem; font-size:0.9rem; text-align:center;", message)
    );
  }

  function renderReading(container, reading) {
    const significator = reading.significator;
    const metut1 = reading.metut1;
    const metut2 = reading.metut2;

    container.textContent = "";

    const grid = el(
      "div",
      "margin-top:1.25rem; display:grid; gap:1rem; grid-template-columns:repeat(auto-fit, minmax(250px, 1fr)); text-align:left;"
    );
    grid.className = "oracle-results-grid";

    const cardStyle =
      "border:1px solid rgba(212,175,55,0.45); background:rgba(13,6,20,0.92); padding:1.1rem; border-radius:8px;";
    const kickerStyle =
      "font-size:0.72rem; letter-spacing:0.12em; color:#d4af37; text-transform:uppercase;";
    const headingStyle = "margin:0.35rem 0; color:#fff; font-size:1.1rem;";
    const suitStyle = "font-size:0.75rem; color:#e5c158; margin-bottom:0.4rem;";

    // Card I: Natal Significator
    const card1 = el("div", cardStyle);
    card1.appendChild(
      el("div", kickerStyle, "I. Natal Significator · Sphere " + significator.sphere)
    );
    card1.appendChild(
      el("h4", headingStyle, significator.neter + " — " + significator.title)
    );
    card1.appendChild(buildLabeledParagraph("Faculty:", significator.faculty, "#d8cde6"));
    card1.appendChild(
      el("p", "font-size:0.85rem; color:#cfc3df; margin:0.4rem 0;", significator.natal_baseline)
    );
    card1.appendChild(
      el(
        "blockquote",
        "margin:0.6rem 0 0; padding-left:0.65rem; border-left:2px solid #d4af37; font-style:italic; color:#f3d98b; font-size:0.84rem;",
        '"' + significator.hekau + '"'
      )
    );
    grid.appendChild(card1);

    // Card II: Primary Daily Metut
    const card2 = el("div", cardStyle);
    card2.appendChild(el("div", kickerStyle, "II. Primary Daily Metut · " + metut1.code));
    card2.appendChild(el("h4", headingStyle, metut1.name + " (" + metut1.neter + ")"));
    card2.appendChild(el("div", suitStyle, "Suit: " + metut1.suit));
    card2.appendChild(buildLabeledParagraph("Condition:", metut1.condition, "#cfc3df"));
    card2.appendChild(buildLabeledParagraph("Directive:", metut1.directive, "#f3d98b"));
    grid.appendChild(card2);

    // Card III: Modifying Metut
    const card3 = el("div", cardStyle);
    card3.appendChild(el("div", kickerStyle, "III. Modifying Metut · " + metut2.code));
    card3.appendChild(el("h4", headingStyle, metut2.name + " (" + metut2.neter + ")"));
    card3.appendChild(el("div", suitStyle, "Suit: " + metut2.suit));
    card3.appendChild(buildLabeledParagraph("Condition:", metut2.condition, "#cfc3df"));
    card3.appendChild(buildLabeledParagraph("Directive:", metut2.directive, "#f3d98b"));
    grid.appendChild(card3);

    container.appendChild(grid);

    // Card IV: Combined Metutu Synthesis
    const synthCard = el(
      "div",
      "margin-top:1rem; border:1px solid rgba(212,175,55,0.65); background:linear-gradient(135deg, rgba(34,15,53,0.95), rgba(13,6,20,0.98)); padding:1.1rem; border-radius:8px; text-align:left;"
    );
    synthCard.appendChild(
      el(
        "div",
        "font-size:0.75rem; letter-spacing:0.12em; color:#d4af37; text-transform:uppercase;",
        "IV. Combined Metutu Synthesis · " + reading.date + " (" + reading.comboKey + ")"
      )
    );
    const synthP = el("p", "margin:0.45rem 0; color:#fff; font-size:0.92rem;");
    const synthStrong = document.createElement("strong");
    synthStrong.textContent = reading.synthesis;
    synthP.appendChild(synthStrong);
    synthCard.appendChild(synthP);
    synthCard.appendChild(
      el("p", "margin:0.35rem 0 0; color:#d8cde6; font-size:0.84rem;", reading.sphereResonance)
    );
    container.appendChild(synthCard);

    // Sync Vault Wing I sphere grid highlight if present on /vault
    const sphereCells = document.querySelectorAll(".sphere-cell[data-sphere]");
    if (sphereCells.length > 0) {
      sphereCells.forEach(function (cell) {
        cell.classList.toggle(
          "active-sphere",
          Number(cell.getAttribute("data-sphere")) === significator.sphere
        );
      });
    }
  }

  function initOracleOfTehuti() {
    const birthInput = document.getElementById("oracleBirthdate");
    const drawBtn = document.getElementById("oracleDrawBtn");
    const outputEl = document.getElementById("oracleReadingOutput");
    if (!birthInput || !drawBtn || !outputEl) return;
    if (drawBtn.dataset && drawBtn.dataset.oracleBound === "1") return;
    if (drawBtn.dataset) drawBtn.dataset.oracleBound = "1";

    const savedBirthdate = safeReadStorage(STORAGE_KEY);
    if (savedBirthdate && !birthInput.value) {
      birthInput.value = savedBirthdate;
    }

    async function executeDraw() {
      const birthVal = String(birthInput.value || "").trim();
      if (!birthVal) {
        renderStatusMessage(
          outputEl,
          "Enter your birth date to anchor your Natal Paut Neteru Significator.",
          "#f3d98b"
        );
        birthInput.focus();
        return;
      }

      const originalLabel = drawBtn.textContent;
      drawBtn.disabled = true;
      drawBtn.textContent = "Aligning Metu Neter...";
      renderStatusMessage(outputEl, "Calibrating Natal Paut Neteru Sphere & 70-card Metutu spread...", "#d8cde6");

      try {
        safeWriteStorage(STORAGE_KEY, birthVal);
        const deck = await loadDeck();
        const reading = computeDailyReading(deck, birthVal);
        renderReading(outputEl, reading);
      } catch (err) {
        const msg = err && err.message ? err.message : "Unable to load oracle deck.";
        renderStatusMessage(outputEl, "Oracle alignment error: " + msg, "#ff8a8a");
      } finally {
        drawBtn.disabled = false;
        drawBtn.textContent = originalLabel;
      }
    }

    drawBtn.addEventListener("click", function () {
      void executeDraw();
    });

    birthInput.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void executeDraw();
      }
    });

    if (savedBirthdate) {
      void executeDraw();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initOracleOfTehuti);
  } else {
    initOracleOfTehuti();
  }

  window.OracleOfTehuti = {
    init: initOracleOfTehuti,
    loadDeck: loadDeck,
    calculateNatalSphere: calculateNatalSphere,
    computeDailyReading: computeDailyReading
  };
})();
