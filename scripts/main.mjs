import { MODULE_ID, SOCKET_NAME, getTurnKey, isPrimaryGM, tierFor } from "./constants.mjs";
import { registerSettings, getConfig } from "./settings.mjs";
import { LimbusSoundFX } from "./sound-fx.mjs";
import { TurnDamageTracker } from "./damage-tracker.mjs";
import { CombatCanvasVFX, centerCameraOnCombatant, resolveCombatToken } from "./canvas-vfx.mjs";
import { LimbusCombatHUD, canShowEndTurn } from "./hud-overlay.mjs";
import { LimbusStudioApp } from "./studio-app.mjs";

let soundFx, tracker, vfx, hud, lastTurnKey = null, previewTotal = null;
const advancing = new Set();
function refresh() {
  if (!hud) return;
  hud.refresh();
  vfx?.syncCombat(game.combat, getConfig());
}
function updateBanner({ turnKey, total, delta = 0, hitSeq = 0 }) {
  if (!hud || turnKey !== getTurnKey(game.combat)) return;
  if ((tracker.lastRenderedByTurn.get(turnKey) ?? -1) >= hitSeq) return;
  tracker.lastRenderedByTurn.set(turnKey, hitSeq);
  hud.setTotal(total, delta > 0);
  const config = getConfig();
  if (delta > 0 && config.enabled && config.soundEnabled) soundFx.playDamageHit(tierFor(total), config.soundVolume);
}
function clearPreviewFlags() {
  previewTotal = null;
  if (hud) {
    hud.previewBanner = false;
    hud.previewEndTurn = false;
  }
}
async function handleTurnStart(combat, broadcast = false) {
  clearPreviewFlags();
  const turnKey = getTurnKey(combat);
  if (!turnKey) {
    lastTurnKey = null; hud.onTurnKeyChanged(null); hud.setTotal(0, false, null);
    vfx.syncCombat(null, getConfig()); return;
  }
  if (turnKey === lastTurnKey) { refresh(); return; }
  lastTurnKey = turnKey;
  tracker.seedHealthCache();
  const state = tracker.syncTurnFromCombat(combat);
  tracker.lastRenderedByTurn.set(turnKey, state.hitSeq);
  hud.onTurnKeyChanged(combat);
  hud.setTotal(state.total, false, combat);
  const config = getConfig();
  if (config.enabled) {
    centerCameraOnCombatant(combat, config);
    hud.playTurnEnter();
    hud.triggerTurnVignette();
    if (config.soundEnabled) soundFx.playTurnStart(config.soundVolume);
    vfx.syncCombat(combat, config);
    const { token } = resolveCombatToken(combat);
    if (vfx.reticle?.visible) vfx.triggerTurnPulse(token);
  }
  if (broadcast && isPrimaryGM()) game.socket.emit(SOCKET_NAME, { type: "turnStart", combatId: combat.id, turnKey });
}
function userMayAdvance(user, combat) {
  if (!user?.active || !combat?.combatant) return false;
  if (user.isGM) return true;
  const active = combat.combatant;
  return Boolean(active.players?.some(player => player.id === user.id) ||
    active.testUserPermission?.(user, "OWNER") ||
    active.actor?.testUserPermission?.(user, "OWNER"));
}
async function advanceTurn(turnKey) {
  const combat = game.combat;
  if (!combat || getTurnKey(combat) !== turnKey || advancing.has(turnKey)) return;
  if (!canShowEndTurn(combat, getConfig())) return;
  if (game.user?.isGM) {
    advancing.add(turnKey);
    try { await combat.nextTurn(); }
    finally { advancing.delete(turnKey); }
    return;
  }
  const gmOnline = [...game.users].some(user => user.active && user.isGM);
  if (gmOnline) {
    game.socket.emit(SOCKET_NAME, { type: "requestEndTurn", combatId: combat.id, turnKey, userId: game.user.id });
  } else {
    advancing.add(turnKey);
    try { await combat.nextTurn(); }
    finally { advancing.delete(turnKey); }
  }
}
function causalFromMidi(workflow) {
  if (!workflow) return;
  const attacker = workflow.actor ?? workflow.token?.actor ?? workflow.attacker;
  const targets = [...(workflow.targets ?? [])].map(item => item?.actor?.uuid ?? item?.uuid ?? item?.id);
  tracker.recordCausalContext({
    attackerTokenId: workflow.token?.id ?? workflow.tokenId ?? workflow.tokenUuid?.split(".").at(-1),
    attackerActorId: attacker?.id ?? workflow.actorId,
    targetUuids: targets,
    userId: workflow.userId
  });
}
function socketMessage(payload) {
  if (!payload || payload.combatId !== game.combat?.id) return;
  if (payload.type === "turnStart") {
    if (payload.turnKey === getTurnKey(game.combat)) handleTurnStart(game.combat);
  } else if (payload.type === "damageSync") {
    if (payload.turnKey === getTurnKey(game.combat) && tracker.adoptSync(payload))
      refresh();
  } else if (payload.type === "requestEndTurn" && isPrimaryGM()) {
    const combat = game.combat, turnKey = getTurnKey(combat), user = game.users.get(payload.userId);
    if (turnKey !== payload.turnKey || !userMayAdvance(user, combat) || advancing.has(turnKey)) return;
    advancing.add(turnKey);
    combat.nextTurn().catch(error => console.warn(MODULE_ID, "End turn request failed", error))
      .finally(() => advancing.delete(turnKey));
  }
}
function triggerPreview(kind) {
  if (!hud || !document.getElementById(LimbusStudioApp.DEFAULT_OPTIONS.id)) return;
  const config = getConfig();
  if (kind === "turn") {
    previewTotal = 0; hud.previewBanner = true; hud.setTotal(0, false);
    hud.playTurnEnter();
    hud.triggerTurnVignette();
    if (config.soundEnabled) soundFx.playTurnStart(config.soundVolume);
  } else if (kind === "end") hud.setPreviewEndTurn(!hud.previewEndTurn);
}
function simulateDamage(amount) {
  if (!hud || !document.getElementById(LimbusStudioApp.DEFAULT_OPTIONS.id)) return;
  previewTotal = Math.max(0, previewTotal ?? hud.total) + Math.max(0, Math.floor(Number(amount) || 0));
  hud.previewBanner = true; hud.setTotal(previewTotal, true);
  const config = getConfig();
  if (config.soundEnabled) soundFx.playDamageHit(tierFor(previewTotal), config.soundVolume);
}
function resetPreview() {
  if (!hud) return;
  clearPreviewFlags();
  hud.setTotal(tracker?.turnTotals.get(getTurnKey(game.combat))?.total ?? 0, false);
}
const api = { triggerPreview, simulateDamage, resetPreview, endMyTurn: () => advanceTurn(getTurnKey(game.combat)),
  openStudio: () => new LimbusStudioApp().render({ force: true }), getConfig, refresh };
Hooks.once("init", () => {
  registerSettings(LimbusStudioApp, api.endMyTurn);
  game.limbusCombat = api;
  game.modules.get(MODULE_ID).api = api;
});
Hooks.once("ready", () => {
  soundFx = new LimbusSoundFX();
  tracker = new TurnDamageTracker(updateBanner);
  vfx = new CombatCanvasVFX();
  hud = new LimbusCombatHUD({ onEndTurn: advanceTurn, soundFx, getConfig });
  tracker.seedHealthCache();
  game.socket.on(SOCKET_NAME, socketMessage);
  if (canvas?.ready) vfx.attach();
  if (game.combat?.started) handleTurnStart(game.combat);
  Hooks.on("combatStart", combat => { tracker.seedHealthCache(); handleTurnStart(combat, true); });
  Hooks.on("updateCombat", (combat, changed) => {
    const turnChanged = "active" in changed || "started" in changed || "round" in changed || "turn" in changed || "combatantId" in changed;
    if (turnChanged) handleTurnStart(combat, true);
    else refresh();
  });
  Hooks.on("combatTurnChange", combat => handleTurnStart(combat, true));
  Hooks.on("deleteCombat", combat => {
    if (lastTurnKey && !lastTurnKey.startsWith(combat.id + ":") && game.combat?.id !== combat.id) return;
    clearPreviewFlags();
    const remaining = game.combat?.id === combat.id ? null : game.combat;
    lastTurnKey = getTurnKey(remaining);
    hud.onTurnKeyChanged(remaining);
    hud.setTotal(0, false, remaining);
    vfx.syncCombat(remaining, getConfig());
  });
  Hooks.on("deleteCombatant", () => refresh());
  Hooks.on("createCombatant", () => refresh());
  Hooks.on("updateCombatant", () => refresh());
  Hooks.on("preUpdateActor", (actor, changes, options) => tracker.recordPreUpdate(actor, changes, options));
  Hooks.on("updateActor", (actor, changed, options) => tracker.handleActorUpdate(actor, changed, options));
  Hooks.on("createToken", tokenDoc => tracker.seedActor(tokenDoc.actor));
  Hooks.on("refreshToken", token => vfx.syncTokenPosition(token));
  Hooks.on("canvasReady", () => {
    tracker.seedHealthCache();
    hud.refresh(game.combat);
    vfx.attach(); vfx.syncCombat(game.combat, getConfig());
    if (game.combat?.started) centerCameraOnCombatant(game.combat, getConfig());
  });
  Hooks.on("canvasTearDown", () => vfx.destroy());
  Hooks.on("createChatMessage", message => {
    const rollType = message.flags?.dnd5e?.roll?.type;
    if (["save", "ability", "skill", "tool", "initiative", "death", "hitDie"].includes(rollType)) return;
    const dnd5e = message.flags?.dnd5e;
    const isItemUse = Boolean(dnd5e?.item || dnd5e?.activity);
    if (!message.rolls?.length && !message.flags?.["midi-qol"] && !isItemUse) return;
    tracker.recordCausalContext({
      attackerTokenId: message.speaker?.token, attackerActorId: message.speaker?.actor,
      targetUuids: [],
      userId: message.author?.id
    });
  });
  Hooks.on("midi-qol.preTargetDamageApplication", (token, data) => {
    const workflow = data?.workflow;
    tracker.recordCausalContext({
      attackerTokenId: workflow?.token?.id ?? workflow?.tokenId,
      attackerActorId: workflow?.actor?.id ?? workflow?.actorId,
      targetUuids: [token?.actor?.uuid, token?.actor?.id, token?.document?.id ?? token?.id],
      userId: workflow?.userId
    });
  });
  Hooks.on("midi-qol.RollComplete", causalFromMidi);
});
