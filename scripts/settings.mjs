import { MODULE_ID } from "./constants.mjs";

export const DEFAULTS = Object.freeze({
  cameraCenterEnabled: true, cameraVisibilityRule: "notHidden", cameraDuration: 550,
  damageTargetFilter: "nonSelf", gmEndTurnMode: "allTurns",
  enabled: true, cutInEnabled: true, cutInDuration: 2200, bannerEnabled: true, bannerPosition: "top-left", showBannerAtZero: true,
  endTurnControlEnabled: true, canvasVfxEnabled: true, vignetteEnabled: true,
  soundEnabled: true, soundVolume: 0.45
});
export const WORLD_KEYS = ["cameraCenterEnabled", "cameraVisibilityRule", "cameraDuration", "damageTargetFilter", "gmEndTurnMode"];
export const CLIENT_KEYS = Object.keys(DEFAULTS).filter(key => !WORLD_KEYS.includes(key));
export const CHOICES = {
  bannerPosition: ["top-left", "bottom-left"],
  cameraVisibilityRule: ["notHidden", "visionStrict", "always"],
  damageTargetFilter: ["nonSelf", "hostileOnly"],
  gmEndTurnMode: ["allTurns", "npcTurnsOnly", "hidden"]
};
export function choiceKey(value) {
  const labels = { "top-left": "topLeft", "bottom-left": "bottomLeft" };
  return "LIMBUS.Choice." + (labels[value] ?? value);
}
export function getConfig() {
  const config = {};
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    try { config[key] = game.settings.get(MODULE_ID, key); }
    catch { config[key] = fallback; }
    if (typeof config[key] !== typeof fallback) config[key] = fallback;
    if (CHOICES[key] && !CHOICES[key].includes(config[key])) config[key] = fallback;
  }
  config.cameraDuration = Math.max(200, Math.min(1500, Number(config.cameraDuration) || 550));
  config.soundVolume = Math.max(0, Math.min(1, Number(config.soundVolume) || 0));
  config.cutInDuration = Math.max(800, Math.min(5000, config.cutInDuration || 2200));
  return config;
}
export function registerSettings(StudioClass, onEndTurnHotkey) {
  game.settings.registerMenu(MODULE_ID, "studioMenu", {
    name: "LIMBUS.Studio.Title", label: "LIMBUS.Studio.Open", hint: "LIMBUS.Studio.Hint",
    icon: "fa-solid fa-crosshairs", type: StudioClass, restricted: false
  });
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    const choices = CHOICES[key] && Object.fromEntries(CHOICES[key].map(value => [value, choiceKey(value)]));
    game.settings.register(MODULE_ID, key, {
      name: `LIMBUS.Setting.${key}.Name`, hint: `LIMBUS.Setting.${key}.Hint`,
      scope: WORLD_KEYS.includes(key) ? "world" : "client", config: true,
      type: typeof fallback === "boolean" ? Boolean : typeof fallback === "number" ? Number : String,
      ...(["enabled", "cutInEnabled", "bannerPosition"].includes(key) ? { onChange: () => game.limbusCombat?.refresh() } : {}),
      default: fallback, ...(choices ? { choices } : {}),
      ...(key === "cutInDuration" ? { range: { min: 800, max: 5000, step: 100 } } : {}),
      ...(key === "cameraDuration" ? { range: { min: 200, max: 1500, step: 50 } } : {}),
      ...(key === "soundVolume" ? { range: { min: 0, max: 1, step: 0.05 } } : {})
    });
  }
  game.keybindings.register(MODULE_ID, "endMyTurn", {
    name: "LIMBUS.Key.EndTurn", hint: "LIMBUS.Key.EndTurnHint", editable: [],
    onDown: () => { onEndTurnHotkey(); return true; },
    restricted: false, precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL
  });
}
