import { MODULE_ID } from "./constants.mjs";
import { DEFAULTS, WORLD_KEYS, CLIENT_KEYS, CHOICES, choiceKey, getConfig } from "./settings.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
export class LimbusStudioApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "limbus-combat-studio", tag: "div",
    window: { title: "LIMBUS.Studio.Title", icon: "fa-solid fa-crosshairs", resizable: true },
    position: { width: 560, height: "auto" }
  };
  static PARTS = { main: { template: "modules/fvtt-limbus-combat-hud/templates/studio.hbs" } };
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const config = getConfig(), localize = key => game.i18n.localize(key);
    const field = key => {
      const fallback = DEFAULTS[key], value = config[key];
      return { key, name: localize("LIMBUS.Setting." + key + ".Name"),
        hint: localize("LIMBUS.Setting." + key + ".Hint"),
        checkbox: typeof fallback === "boolean", number: typeof fallback === "number",
        checked: Boolean(value), value,
        min: key === "cutInDuration" ? 800 : key === "cameraDuration" ? 200 : 0,
        max: key === "cutInDuration" ? 5000 : key === "cameraDuration" ? 1500 : 1,
        step: key === "cutInDuration" ? 100 : key === "cameraDuration" ? 50 : 0.05,
        choices: CHOICES[key]?.map(choice => ({
          value: choice, label: localize(choiceKey(choice)), selected: choice === value
        })) ?? null };
    };
    return { ...context, world: game.user?.isGM ? WORLD_KEYS.map(field) : [],
      client: CLIENT_KEYS.map(field), labels: {
        world: localize("LIMBUS.Studio.World"), client: localize("LIMBUS.Studio.Client"),
        previewTurn: localize("LIMBUS.Studio.PreviewTurn"),
        previewHit: localize("LIMBUS.Studio.PreviewHit"),
        previewEndTurn: localize("LIMBUS.Studio.PreviewEndTurn"),
        reset: localize("LIMBUS.Studio.Reset"), save: localize("LIMBUS.Studio.Save")
      } };
  }
  _onRender(context, options) {
    super._onRender(context, options);
    const root = this.element;
    root.querySelector("[data-action='cutin']")?.addEventListener("click", () => game.limbusCombat.openCutInConfig());
    root.querySelector("[data-action='save']")?.addEventListener("click", () => this.save());
    root.querySelector("[data-action='reset']")?.addEventListener("click", () => this.reset());
    root.querySelector("[data-action='preview-turn']")?.addEventListener("click", () => game.limbusCombat.triggerPreview("turn"));
    root.querySelectorAll("[data-preview-hit]").forEach(button =>
      button.addEventListener("click", () => game.limbusCombat.simulateDamage(Number(button.dataset.previewHit))));
    root.querySelector("[data-action='preview-end']")?.addEventListener("click", () => game.limbusCombat.triggerPreview("end"));
  }
  async save() {
    for (const element of this.element.querySelectorAll("[data-setting]")) {
      const key = element.dataset.setting, fallback = DEFAULTS[key];
      if (!(key in DEFAULTS) || (WORLD_KEYS.includes(key) && !game.user?.isGM)) continue;
      const value = typeof fallback === "boolean" ? element.checked :
        typeof fallback === "number" ? Number(element.value) : element.value;
      await game.settings.set(MODULE_ID, key, value);
    }
    game.limbusCombat.refresh();
    await this.render({ force: false });
  }
  _onClose(options) {
    super._onClose?.(options);
    game.limbusCombat?.resetPreview();
    game.limbusCombat?.hideCutIn?.();
  }
  async reset() {
    game.limbusCombat?.resetPreview();
    game.limbusCombat?.hideCutIn?.();
    for (const key of Object.keys(DEFAULTS)) {
      if (WORLD_KEYS.includes(key) && !game.user?.isGM) continue;
      await game.settings.set(MODULE_ID, key, DEFAULTS[key]);
    }
    game.limbusCombat.refresh();
    await this.render({ force: false });
  }
}
