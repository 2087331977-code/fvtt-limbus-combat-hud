import { MODULE_ID, SOCKET_NAME, normalizeCutInConfig, resolveActorCutIn, isSpellCastMessage, getTurnKey, isCombatActiveOnScene, isPrimaryGM, tierFor } from "./constants.mjs";
import { registerSettings, getConfig } from "./settings.mjs";
import { LimbusSoundFX } from "./sound-fx.mjs";
import { TurnDamageTracker } from "./damage-tracker.mjs";
import { CombatCanvasVFX, canViewCombatToken, centerCameraOnCombatant, resolveCombatToken } from "./canvas-vfx.mjs";
import { LimbusCombatHUD, canShowEndTurn } from "./hud-overlay.mjs";
import { LimbusStudioApp } from "./studio-app.mjs";

import { LimbusCutInConfigApp } from "./cutin-config-app.mjs";

const CUTIN_COALESCE_MS = 600;
let lastCutInAt = 0;
const triggeredCutInTurns = new Set();
function isActorMatchingActive(combat, actorId, tokenId) {
  const active = combat?.combatant;
  if (!active) return false;
  if (tokenId && active.tokenId) return tokenId === active.tokenId;
  return Boolean(actorId && actorId === active.actorId);
}

function maybeTriggerTurnCutIn(combat, { broadcast = true, overrideCutIn = null, reason = "first" } = {}) {
  const turnKey = getTurnKey(combat);
  if (!turnKey) return false;
  if (reason !== "kill" && triggeredCutInTurns.has(turnKey)) return false;
  const now = Date.now();
  if (now - lastCutInAt < CUTIN_COALESCE_MS) return false;
  const cutIn = overrideCutIn ? normalizeCutInConfig(overrideCutIn) :
    resolveActorCutIn(combat.combatant.actor, combat.combatant.actorId);
  if (!cutIn?.enabled || !cutIn.img) return false;
  triggeredCutInTurns.add(turnKey);
  if (triggeredCutInTurns.size > 64) triggeredCutInTurns.delete(triggeredCutInTurns.values().next().value);
  lastCutInAt = now;
  if (canViewCombatToken(combat, getConfig())) hud.showCutIn(cutIn);
  if (broadcast) game.socket.emit(SOCKET_NAME, { type: "cutInTrigger", combatId: combat.id, turnKey, reason, cutIn });
  return true;
}

function onMidiCutIn(workflow) {
  if ((workflow?.hitTargets?.size > 0 || workflow?.item?.type === "spell") &&
      isActorMatchingActive(game.combat, workflow.actor?.id, workflow.token?.id ?? workflow.tokenId))
    maybeTriggerTurnCutIn(game.combat);
}
function onSpellUse(activity) {
  const item = activity?.item ?? activity;
  if (item?.type === "spell" && isActorMatchingActive(game.combat, item.actor?.id, item.actor?.token?.id))
    maybeTriggerTurnCutIn(game.combat);
}
function openCutInConfig(actor = globalThis.canvas?.tokens?.controlled?.[0]?.actor ?? game.user.character) {
  if (!actor?.isOwner) return ui.notifications.warn(game.i18n.localize("LIMBUS.CutIn.NoActor"));
  return new LimbusCutInConfigApp({ actor }).render({ force: true });
}
Hooks.on("getHeaderControlsApplicationV2", (app, controls) => {
  const actor = app?.document;
  if (actor?.documentName !== "Actor" || !actor.isOwner || controls.some(c => c.action === "limbusCutIn")) return;
  controls.push({ icon: "fa-solid fa-image", label: "LIMBUS.CutIn.SheetButton",
    action: "limbusCutIn", onClick: () => openCutInConfig(actor) });
});
Hooks.on("getActorSheetHeaderButtons", (app, buttons) => {
  const actor = app?.actor;
  if (!actor?.isOwner || buttons.some(b => b.class === "limbus-cutin-btn")) return;
  buttons.unshift({ label: game.i18n.localize("LIMBUS.CutIn.SheetButton"), class: "limbus-cutin-btn",
    icon: "fa-solid fa-image", onclick: () => openCutInConfig(actor) });
});

let soundFx, tracker, vfx, hud, lastTurnKey = null, previewTotal = null;
const advancing = new Set();
function refresh() {
  if (!hud) return;
  hud.refresh();
  vfx?.syncCombat(game.combat, getConfig());
}
function updateBanner({ turnKey, total, delta = 0, hitSeq = 0, killed = false }) {
  if (!hud || turnKey !== getTurnKey(game.combat)) return;
  if ((tracker.lastRenderedByTurn.get(turnKey) ?? -1) >= hitSeq) return;
  tracker.lastRenderedByTurn.set(turnKey, hitSeq);
  if (delta > 0) maybeTriggerTurnCutIn(game.combat, { broadcast: isPrimaryGM(), reason: killed ? "kill" : "first" });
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
  if (!turnKey || turnKey !== lastTurnKey) {
    hud.hideCutIn();
    lastCutInAt = 0;
  }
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
  if (payload.type === "cutInTrigger") {
    if (payload.turnKey === getTurnKey(game.combat))
      maybeTriggerTurnCutIn(game.combat, { broadcast: false, overrideCutIn: payload.cutIn,
        reason: payload.reason === "kill" ? "kill" : "first" });
  } else if (payload.type === "turnStart") {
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
const api = { openCutInConfig, previewCutIn: draft => hud?.showCutIn(draft, { preview: true }),
  hideCutIn: () => hud?.hideCutIn(), triggerPreview, simulateDamage, resetPreview, endMyTurn: () => advanceTurn(getTurnKey(game.combat)),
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
    for (const key of triggeredCutInTurns) if (key.startsWith(combat.id + ":")) triggeredCutInTurns.delete(key);
    if (lastTurnKey && !lastTurnKey.startsWith(combat.id + ":") && game.combat?.id !== combat.id) return;
    clearPreviewFlags();
    hud.hideCutIn();
    lastCutInAt = 0;
    const remaining = game.combat?.id === combat.id ? null : game.combat;
    lastTurnKey = getTurnKey(remaining);
    hud.onTurnKeyChanged(remaining);
    hud.setTotal(0, false, remaining);
    vfx.syncCombat(remaining, getConfig());
  });
  Hooks.on("deleteCombatant", () => refresh());
  Hooks.on("createCombatant", () => refresh());
  Hooks.on("updateCombatant", (combatant, changed) => {
    refresh();
    if (changed?.defeated === true && isCombatActiveOnScene(game.combat)) {
      const active = game.combat.combatant;
      if (!combatant?.id || !active?.id || combatant.id === active.id) return;
      const td = combatant.token?.disposition, ad = active.token?.disposition;
      if (td == null || ad == null || td !== ad)
        maybeTriggerTurnCutIn(game.combat, { broadcast: isPrimaryGM(), reason: "kill" });
    }
  });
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
  Hooks.on("canvasTearDown", () => { hud.hideCutIn(); vfx.destroy(); });
  Hooks.on("updateToken", (token, changes) => {
    if (token.id === game.combat?.combatant?.tokenId && "hidden" in changes) hud.refresh();
  });
  Hooks.on("midi-qol.AttackRollComplete", onMidiCutIn);
  Hooks.on("midi-qol.RollComplete", onMidiCutIn);
  Hooks.on("dnd5e.postUseActivity", onSpellUse);
  Hooks.on("dnd5e.useItem", onSpellUse);
  Hooks.on("createChatMessage", message => {
    const rollType = message.flags?.dnd5e?.roll?.type;
    if ((isSpellCastMessage(message) || rollType === "damage") &&
        isActorMatchingActive(game.combat, message.speaker?.actor, message.speaker?.token))
      maybeTriggerTurnCutIn(game.combat, { broadcast: isPrimaryGM() });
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
