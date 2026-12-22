import { canViewCombatToken } from "./canvas-vfx.mjs";
import { MODULE_ID, normalizeCutInConfig, getTurnKey, isCombatActiveOnScene, tierFor, reducedMotion } from "./constants.mjs";
const ASSET = "modules/" + MODULE_ID + "/assets/svg/";
function image(name, className) {
  const element = document.createElement("img");
  element.src = ASSET + name + ".svg";
  element.alt = ""; element.setAttribute("aria-hidden", "true");
  element.className = className;
  return element;
}
export function canShowEndTurn(combat, config) {
  if (!config.enabled || !config.endTurnControlEnabled || !combat?.started || !combat.combatant) return false;
  const active = combat.combatant;
  if (game.user?.isGM) {
    if (config.gmEndTurnMode === "hidden") return false;
    if (config.gmEndTurnMode === "npcTurnsOnly") return !active.hasPlayerOwner;
    return true;
  }
  return Boolean(active.isOwner || active.actor?.isOwner ||
    active.players?.some(user => user.id === game.user?.id));
}
export class LimbusCombatHUD {
  constructor({ onEndTurn, soundFx, getConfig }) {
    this.onEndTurn = onEndTurn; this.soundFx = soundFx; this.getConfig = getConfig;
    this.pendingTurnKey = null; this.previewEndTurn = false; this.previewBanner = false; this.total = 0;
    this.resizeObserver = null; this.busyTimeout = null;
    this.updateOffsets = this.updateOffsets.bind(this);
    this.build();
  }
  build() {
    document.getElementById("fvtt-limbus-combat-root")?.remove();
    this.root = document.createElement("div");
    this.root.id = "fvtt-limbus-combat-root";
    this.banner = document.createElement("section");
    this.banner.className = "limbus-damage-banner";
    this.banner.setAttribute("aria-label", game.i18n.localize("LIMBUS.Hud.DamageAria"));
    this.root.innerHTML = `<svg class="limbus-svg-defs" aria-hidden="true">
      <defs><filter id="limbus-gold-texture" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency=".32" numOctaves="2" result="grain"/>
        <feDisplacementMap in="SourceGraphic" in2="grain" scale="1.5" xChannelSelector="R" yChannelSelector="G" result="paint"/>
        <feColorMatrix in="grain" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  2.1 0 0 0 .02"/>
        <feComposite in="paint" operator="in"/>
      </filter></defs>
    </svg>`;
    this.banner.innerHTML = `<div class="limbus-ribbon-sheen" aria-hidden="true"></div>
      <div class="limbus-ribbon-sparks" aria-hidden="true"></div>
      <div class="limbus-ribbon-content">
        <span class="limbus-total-label">TOTAL</span>
        <div class="limbus-digits"></div>
      </div>`;
    this.banner.prepend(image("limbus-fluid-ribbon", "limbus-ribbon-svg"));
    this.digits = this.banner.querySelector(".limbus-digits");
    this.sparks = this.banner.querySelector(".limbus-ribbon-sparks");
    this.countRaf = null;
    this.effects = new Map();
    this.vignette = document.createElement("div");
    this.vignette.className = "limbus-vignette";
    this.vignette.setAttribute("aria-hidden", "true");
    this.endWrap = document.createElement("div");
    this.endWrap.className = "limbus-endturn-wrap";
    this.button = document.createElement("button");
    this.button.type = "button"; this.button.className = "limbus-endturn-btn";
    this.button.append(image("limbus-endturn-crest", "limbus-endturn-crest"));
    const label = document.createElement("span");
    label.textContent = game.i18n.localize("LIMBUS.Hud.EndTurn");
    this.button.append(label);
    this.button.addEventListener("click", () => this.clickEndTurn());
    this.endWrap.append(this.button);
    this.cutIn = document.createElement("div");
    this.cutIn.className = "limbus-cutin";
    this.cutIn.hidden = true;
    this.cutIn.innerHTML = CUTIN_FRAME;
    this.cutInImg = this.cutIn.querySelector(".limbus-cutin-img");
    this.root.append(this.cutIn, this.banner, this.vignette, this.endWrap);
    document.body.append(this.root);
    this.resizeObserver = globalThis.ResizeObserver ? new ResizeObserver(this.updateOffsets) : null;
    for (const selector of ["#ui-left", "#controls", "#navigation", "#ui-right", "#sidebar"]) {
      const element = document.querySelector(selector);
      if (element) this.resizeObserver?.observe(element);
    }
    window.addEventListener("resize", this.updateOffsets);
    this.updateOffsets();
    this.setTotal(0, false);
    this.refresh();
  }
  updateOffsets() {
    const width = window.innerWidth, height = window.innerHeight;
    const visible = element => element && getComputedStyle(element).display !== "none" &&
      element.getBoundingClientRect().width > 0;
    const left = ["#ui-left", "#controls"].map(selector => document.querySelector(selector))
      .filter(visible).map(element => element.getBoundingClientRect().right);
    const navigation = document.querySelector("#navigation");
    const navBottom = visible(navigation) && navigation.getBoundingClientRect().top < height * 0.35
      ? navigation.getBoundingClientRect().bottom + 12 : 18;
    const right = ["#sidebar", "#ui-right"].map(selector => document.querySelector(selector))
      .filter(visible).map(element => element.getBoundingClientRect())
      .filter(rect => rect.right > width - 30 && rect.left < width - 30)
      .map(rect => width - rect.left);
    this.root.style.setProperty("--limbus-left-offset", Math.min(width - 120, left.length ? Math.max(...left) + 14 : 120) + "px");
    this.root.style.setProperty("--limbus-top-offset", Math.min(height - 110, Math.max(18, navBottom)) + "px");
    this.root.style.setProperty("--limbus-right-offset", Math.max(0, ...right) + "px");
  }
  restartEffect(element, name, duration) {
    window.clearTimeout(this.effects.get(name));
    element.classList.remove(name);
    void element.offsetWidth;
    element.classList.add(name);
    this.effects.set(name, window.setTimeout(() => {
      element.classList.remove(name);
      this.effects.delete(name);
    }, duration));
  }
  playTurnEnter() {
    if (!this.banner.hidden && !reducedMotion()) this.restartEffect(this.banner, "is-entering", 580);
  }
  spawnSparks(tier) {
    this.sparks.replaceChildren();
    for (let i = 0; i < 4 + tier; i++) {
      const spark = document.createElement("i");
      const x = 12 + Math.random() * 65;
      spark.style.left = x + "%";
      spark.style.top = (7 + x * 0.9) + "%";
      spark.style.setProperty("--sx", (12 + Math.random() * 44) + "px");
      spark.style.setProperty("--sy", (-18 - Math.random() * 40) + "px");
      spark.style.animationDelay = Math.random() * 80 + "ms";
      this.sparks.append(spark);
    }
    window.clearTimeout(this.sparkTimeout);
    this.sparkTimeout = window.setTimeout(() => this.sparks.replaceChildren(), 650);
  }
  renderDigits(numeric) {
    const digits = String(numeric).replace(/[^0-9]/g, "");
    if (this.digits.textContent === digits) return;
    this.digits.style.setProperty("--digit-fit", Math.min(1, 2.48 / digits.length));
    this.digits.replaceChildren(...[...digits].map(digit => {
      const slot = document.createElement("span");
      slot.className = "limbus-digit";
      slot.textContent = digit;
      return slot;
    }));
  }
  setTotal(total, impact = true, combat = game.combat) {
    window.cancelAnimationFrame(this.countRaf);
    this.countRaf = null;
    const numeric = Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(Number(total) || 0)));
    const before = this.total;
    this.total = numeric;
    this.banner.dataset.tier = String(tierFor(numeric));
    this.refresh(combat);
    if (!impact || numeric <= before || reducedMotion() || this.banner.hidden) {
      this.banner.classList.remove("is-impact");
      this.sparks.replaceChildren();
      this.renderDigits(numeric);
      return;
    }
    const start = performance.now();
    const tick = now => {
      const t = Math.max(0, Math.min(1, (now - start) / 240));
      this.renderDigits(Math.round(before + (numeric - before) * (1 - Math.pow(1 - t, 3))));
      this.countRaf = t < 1 ? window.requestAnimationFrame(tick) : null;
    };
    this.countRaf = window.requestAnimationFrame(tick);
    this.banner.classList.remove("is-entering");
    this.restartEffect(this.banner, "is-impact", 420);
    this.spawnSparks(tierFor(numeric));
  }
  showCutIn(rawConfig, { preview = false } = {}) {
    const cfg = normalizeCutInConfig(rawConfig);
    if (!cfg.img) return false;
    const modConfig = this.getConfig();
    if (!preview && (!cfg.enabled || !modConfig.enabled || !modConfig.cutInEnabled)) return false;
    this.hideCutIn();
    this.cutInPreview = preview;
    applyCutIn(this.cutIn, this.cutInImg, cfg);
    this.cutIn.hidden = false;
    this.root.classList.add("has-cutin");
    void this.cutIn.offsetWidth;
    this.cutIn.classList.add("is-entering");
    const duration = preview ? Math.max(1800, modConfig.cutInDuration) : modConfig.cutInDuration;
    this.cutInHoldTimer = window.setTimeout(() => {
      if (reducedMotion()) return this.hideCutIn();
      this.cutIn.classList.add("is-leaving");
      this.cutInExitTimer = window.setTimeout(() => this.hideCutIn(), 280);
    }, duration);
    return true;
  }
  hideCutIn() {
    window.clearTimeout(this.cutInHoldTimer);
    window.clearTimeout(this.cutInExitTimer);
    this.cutIn.classList.remove("is-entering", "is-leaving");
    this.root.classList.remove("has-cutin");
    this.cutIn.hidden = true;
    this.cutInPreview = false;
  }
  refresh(combat = game.combat) {
    const config = this.getConfig();
    const pos = config.bannerPosition === "bottom-left" ? "bottom-left" : "top-left";
    this.banner.dataset.position = pos;
    const inCombat = isCombatActiveOnScene(combat);
    if (!this.cutIn.hidden && !this.cutInPreview &&
        (!config.enabled || !config.cutInEnabled || !inCombat || !canViewCombatToken(combat, config)))
      this.hideCutIn();
    this.banner.hidden = !config.enabled || !config.bannerEnabled || (!inCombat && !this.previewBanner) ||
      (this.total === 0 && !config.showBannerAtZero);
    if (this.banner.hidden) {
      if (this.countRaf !== null) {
        window.cancelAnimationFrame(this.countRaf);
        this.countRaf = null;
        this.renderDigits(this.total);
      }
      for (const name of ["is-entering", "is-impact"]) {
        this.banner.classList.remove(name);
        window.clearTimeout(this.effects.get(name));
        this.effects.delete(name);
      }
      window.clearTimeout(this.sparkTimeout);
      this.sparkTimeout = null;
      this.sparks.replaceChildren();
    }
    this.endWrap.hidden = !(this.previewEndTurn || canShowEndTurn(combat, config));
  }
  triggerTurnVignette() {
    if (!this.getConfig().vignetteEnabled || reducedMotion()) return;
    this.restartEffect(this.vignette, "is-active", 700);
  }
  setPreviewEndTurn(enabled) { this.previewEndTurn = Boolean(enabled); this.refresh(); }
  onTurnKeyChanged(combat = game.combat) {
    this.pendingTurnKey = null;
    this.button.dataset.busy = "false";
    window.clearTimeout(this.busyTimeout);
    this.refresh(combat);
  }
  async clickEndTurn() {
    const turnKey = getTurnKey(game.combat);
    if (!turnKey || this.button.dataset.busy === "true" || this.pendingTurnKey === turnKey) return;
    if (!canShowEndTurn(game.combat, this.getConfig())) return;
    this.pendingTurnKey = turnKey; this.button.dataset.busy = "true";
    const config = this.getConfig();
    if (config.soundEnabled) this.soundFx.playEndTurn(config.soundVolume);
    try { await this.onEndTurn(turnKey); }
    catch (error) { console.warn(MODULE_ID, "End turn failed", error); }
    this.busyTimeout = window.setTimeout(() => {
      if (this.pendingTurnKey === turnKey) this.onTurnKeyChanged();
    }, 3000);
  }
  destroy() {
    this.hideCutIn();
    this.resizeObserver?.disconnect();
    window.removeEventListener("resize", this.updateOffsets);
    window.clearTimeout(this.busyTimeout);
    window.cancelAnimationFrame(this.countRaf);
    window.clearTimeout(this.sparkTimeout);
    for (const timer of this.effects.values()) window.clearTimeout(timer);
    this.effects.clear();
    this.root?.remove();
  }
}

// Static markup only. The editor renders this same frame as an unescaped partial.
export const CUTIN_FRAME = `
  <div class="limbus-cutin-viewport">
    <div class="limbus-cutin-motion"><img class="limbus-cutin-img" alt="" draggable="false"></div>
    <div class="limbus-cutin-flash"></div>
  </div>
  <svg class="limbus-cutin-frame" viewBox="0 0 460 215" preserveAspectRatio="none" aria-hidden="true">
    <path class="limbus-cutin-rim" fill="var(--cutin-accent, #e85a1c)"
      d="M316 0H335L368 54 365 53 384 79 389 91 391 89 418 136 417 128 458 204
         428 198 432 201 356 189 348 190 291 180 283 181 199 168 202 170
         99 155 93 157 36 148 34 151 0 146V129L436 184Z
         M52 154l31 4-18 1z M402 104l9 12 3 9z M375 195l42 6-18 1z"/>
    <path fill="#050507" d="M319 0H331L360 48 359 43 391 99 394 100 408 124 405 124
         449 195 432 192 445 198 337 181 331 183 233 168 229 169 133 155
         129 156 48 144 42 146 0 141V130L72 139 61 135 156 150 160 148
         300 168 297 165 380 178 372 175 431 185 399 131 399 136 367 80
         363 78 343 39 344 46Z"/>
  </svg>`;

export function applyCutIn(frame, img, cfg) {
  frame.style.setProperty("--cutin-accent", cfg.borderColor);
  frame.style.setProperty("--cutin-x", cfg.offsetX + "%");
  frame.style.setProperty("--cutin-y", cfg.offsetY + "%");
  frame.style.setProperty("--cutin-scale", cfg.scale);
  frame.style.setProperty("--cutin-flip", cfg.flipX ? -1 : 1);
  if (!cfg.img) img.removeAttribute("src");
  else if (img.getAttribute("src") !== cfg.img) img.src = cfg.img;
}
