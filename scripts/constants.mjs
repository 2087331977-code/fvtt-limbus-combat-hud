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
