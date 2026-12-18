import { MODULE_ID, getTurnKey, tierFor, reducedMotion } from "./constants.mjs";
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
    this.banner.append(image("limbus-banner-frame", "limbus-banner-frame"), image("limbus-gear", "limbus-gear"));
    this.digits = document.createElement("div");
    this.digits.className = "limbus-digits";
    this.banner.append(this.digits, image("limbus-slash-burst", "limbus-slash-burst"));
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
    this.root.append(this.banner, this.vignette, this.endWrap);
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
  setTotal(total, impact = true) {
    const numeric = Math.max(0, Math.floor(Number(total) || 0));
    const before = this.total; this.total = numeric;
    this.banner.dataset.tier = String(tierFor(numeric));
    const digits = String(numeric).replace(/[^0-9]/g, "");
    this.digits.replaceChildren(...[...digits].map((digit, index) => {
      const slot = document.createElement("span");
      slot.className = "limbus-digit";
      slot.textContent = digit;
      if (impact && numeric > before && !reducedMotion()) {
        slot.style.animationDelay = index * 35 + "ms";
        let ticks = 0;
        const timer = window.setInterval(() => {
          slot.textContent = ticks++ < 4 ? String(Math.floor(Math.random() * 10)) : digit;
          if (ticks > 4) window.clearInterval(timer);
        }, 30);
      }
      return slot;
    }));
    if (impact && numeric > before && !reducedMotion()) {
      this.banner.classList.remove("is-impact");
      void this.banner.offsetWidth;
      this.banner.classList.add("is-impact");
      window.setTimeout(() => this.banner?.classList.remove("is-impact"), 400);
    }
    this.refresh();
  }
  refresh(combat = game.combat) {
    const config = this.getConfig();
    const inCombat = Boolean(getTurnKey(combat));
    this.banner.hidden = !config.enabled || !config.bannerEnabled || (!inCombat && !this.previewBanner) ||
      (this.total === 0 && !config.showBannerAtZero);
    this.endWrap.hidden = !(this.previewEndTurn || canShowEndTurn(combat, config));
  }
  triggerTurnVignette() {
    if (!this.getConfig().vignetteEnabled || reducedMotion()) return;
    this.vignette.classList.remove("is-active");
    void this.vignette.offsetWidth;
    this.vignette.classList.add("is-active");
    window.setTimeout(() => this.vignette?.classList.remove("is-active"), 700);
  }
  setPreviewEndTurn(enabled) { this.previewEndTurn = Boolean(enabled); this.refresh(); }
  onTurnKeyChanged() {
    this.pendingTurnKey = null;
    this.button.dataset.busy = "false";
    window.clearTimeout(this.busyTimeout);
    this.refresh();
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
    this.resizeObserver?.disconnect();
    window.removeEventListener("resize", this.updateOffsets);
    window.clearTimeout(this.busyTimeout);
    this.root?.remove();
  }
}
