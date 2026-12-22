export const MODULE_ID = "fvtt-limbus-combat-hud";
export const SOCKET_NAME = "module.fvtt-limbus-combat-hud";
export const DAMAGE_TIERS = Object.freeze([{ min: 100, tier: 4 }, { min: 60, tier: 3 }, { min: 25, tier: 2 }, { min: 1, tier: 1 }, { min: 0, tier: 0 }]);
export const tierFor = total => DAMAGE_TIERS.find(entry => total >= entry.min).tier;
export function isCombatActiveOnScene(combat) {
  if (!(combat?.id && combat.started && combat.active !== false && combat.combatant &&
        Number(combat.round ?? 0) > 0)) return false;
  const sceneId = globalThis.canvas?.scene?.id;
  if (combat.scene?.id && sceneId && combat.scene.id !== sceneId) return false;
  return true;
}

export function getTurnKey(combat) {
  if (!isCombatActiveOnScene(combat)) return null;
  return `${combat.id}:${combat.round ?? 0}:${combat.turn ?? 0}:${combat.combatant?.id ?? "none"}`;
}
export function isPrimaryGM() {
  if (!game.user?.isGM) return false;
  const ids = [...game.users].filter(user => user.active && user.isGM).map(user => user.id).sort();
  return game.user.id === ids[0];
}
export const reducedMotion = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;


export const CUTIN_DEFAULTS = Object.freeze({
  enabled: true, img: "", offsetX: 0, offsetY: 0, scale: 1, flipX: false, borderColor: "#e85a1c"
});
export const CUTIN_PRESETS = Object.freeze([
  "#e85a1c", "#d96b27", "#e6b83a", "#6ba836", "#3578c9", "#2a4fa8", "#8a4bc4", "#d8a94f"
]);

export function normalizeCutInConfig(raw) {
  if (!raw || typeof raw !== "object") raw = {};
  function bounded(value, min, max, digits, fallback) {
    if (typeof value === "string" && value.trim()) value = Number(value);
    return Number.isFinite(value) ? Number(Math.max(min, Math.min(max, value)).toFixed(digits)) : fallback;
  }
  const color = typeof raw.borderColor === "string" ? raw.borderColor.trim() : "";
  return {
    enabled: raw.enabled === undefined ? true : Boolean(raw.enabled),
    img: typeof raw.img === "string" ? raw.img.trim() : "",
    offsetX: bounded(raw.offsetX, -100, 100, 1, 0),
    offsetY: bounded(raw.offsetY, -100, 100, 1, 0),
    scale: bounded(raw.scale, 0.4, 3, 2, 1),
    flipX: Boolean(raw.flipX),
    borderColor: /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : CUTIN_DEFAULTS.borderColor
  };
}

export function resolveActorCutIn(actor, fallbackActorId) {
  const read = doc => doc?.getFlag?.(MODULE_ID, "cutIn") ?? doc?.flags?.[MODULE_ID]?.cutIn;
  let raw = read(actor);
  const id = fallbackActorId ?? actor?.id;
  if (id && raw?.enabled !== false && !normalizeCutInConfig(raw).img)
    raw = read(globalThis.game?.actors?.get?.(id));
  const cfg = normalizeCutInConfig(raw);
  return cfg.enabled && cfg.img ? cfg : null;
}

export function isSpellCastMessage(message) {
  const flags = message?.flags, dnd5e = flags?.dnd5e;
  return dnd5e?.item?.type === "spell" || dnd5e?.roll?.type === "spell" ||
    dnd5e?.use?.item?.type === "spell" || flags?.["midi-qol"]?.itemType === "spell";
}
