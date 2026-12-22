import { MODULE_ID, SOCKET_NAME, getTurnKey, isPrimaryGM } from "./constants.mjs";

export function extractActorHealth(actor) {
  const block = actor?.system?.attributes?.hp ?? actor?.system?.hp ?? actor?.system?.health;
  if (!block) return null;
  const hp = Number(block.value);
  const temp = Number(block.temp ?? 0);
  if (!Number.isFinite(hp)) return null;
  return { hp, temp: Number.isFinite(temp) ? Math.max(0, temp) : 0 };
}
export function computeDamageDelta(prev, next, options = {}) {
  if (!prev || !next || options?.isRest || options?.dnd5e?.isRest || options?.limbusIgnore) return 0;
  if (next.hp > prev.hp) return 0;
  const hpLoss = Math.max(0, prev.hp - next.hp);
  const tempLoss = Math.max(0, prev.temp - next.temp);
  const total = Math.round(hpLoss + tempLoss);
  return total > 0 ? total : 0;
}
export function isSameCombatantTarget({ targetTokenId, targetActorId, isTokenActor, activeTokenId, activeActorId }) {
  if (targetTokenId && activeTokenId) return targetTokenId === activeTokenId;
  if (!isTokenActor && !targetTokenId && targetActorId && activeActorId) return targetActorId === activeActorId;
  return false;
}
export function shouldCountDamageEvent(ctx) {
  const delta = computeDamageDelta(ctx.prev, ctx.next, ctx.options);
  if (delta <= 0) return { counted: false, delta: 0, reason: "no-damage-or-heal" };
  if (isSameCombatantTarget(ctx)) return { counted: false, delta: 0, reason: "self-damage-taken" };
  const attacker = ctx.causalAttacker;
  if (attacker) {
    const same = attacker.tokenId && ctx.activeTokenId
      ? attacker.tokenId === ctx.activeTokenId
      : Boolean(attacker.actorId && attacker.actorId === ctx.activeActorId);
    if ((attacker.tokenId || attacker.actorId) && !same && !attacker.isSameOwnerOrSummon)
      return { counted: false, delta: 0, reason: "third-party-attacker" };
  }
  if (ctx.targetFilter === "hostileOnly" && ctx.targetDisposition != null &&
      ctx.activeDisposition != null && ctx.targetDisposition === ctx.activeDisposition)
    return { counted: false, delta: 0, reason: "same-disposition" };
  return { counted: true, delta, reason: "ok" };
}
function actorKey(actor) { return actor?.uuid || actor?.id; }
function ownerIds(actor) {
  if (!actor) return [];
  return [...(globalThis.game?.users ?? [])].filter(user =>
    !user.isGM && actor.testUserPermission?.(user, "OWNER")).map(user => user.id);
}

export function isEnemyKillEvent({ prev, next, counted, targetDisposition, activeDisposition }) {
  return Boolean(counted && prev && next && prev.hp > 0 && next.hp <= 0 &&
    (targetDisposition == null || activeDisposition == null || targetDisposition !== activeDisposition));
}

export class TurnDamageTracker {
  constructor(onDamage = () => {}) {
    this.onDamage = onDamage;
    this.actorHealthCache = new Map();
    this.preUpdateSnapshots = new Map();
    this.recentCausalEvents = [];
    this.turnTotals = new Map();
    this.lastRenderedByTurn = new Map();
    this.flagWrite = Promise.resolve();
  }
  seedActor(actor) {
    const key = actorKey(actor), health = extractActorHealth(actor);
    if (key && health) this.actorHealthCache.set(key, health);
  }
  seedHealthCache() {
    for (const token of globalThis.canvas?.tokens?.placeables ?? []) this.seedActor(token.actor);
    for (const actor of globalThis.game?.actors ?? []) this.seedActor(actor);
    for (const combatant of globalThis.game?.combat?.combatants ?? []) this.seedActor(combatant.actor);
  }
  recordPreUpdate(actor) {
    const key = actorKey(actor);
    if (key) this.preUpdateSnapshots.set(key, { prev: extractActorHealth(actor), timestamp: Date.now() });
  }
  recordCausalContext({ attackerTokenId, attackerActorId, targetUuids = [], userId } = {}) {
    if (!attackerTokenId && !attackerActorId) return;
    const now = Date.now();
    this.recentCausalEvents = this.recentCausalEvents.filter(item => now - item.timestamp < 5000);
    this.recentCausalEvents.push({
      tokenId: attackerTokenId, actorId: attackerActorId,
      targetUuids: [...targetUuids].filter(Boolean), userId, turnKey: getTurnKey(globalThis.game?.combat), timestamp: now
    });
  }
  causalFor(actor, tokenId, active) {
    const now = Date.now();
    this.recentCausalEvents = this.recentCausalEvents.filter(item =>
      now - item.timestamp < 5000 && item.turnKey === getTurnKey(globalThis.game?.combat));
    const key = actorKey(actor);
    const candidates = this.recentCausalEvents.filter(item => {
      if (item.targetUuids.includes(key) || item.targetUuids.includes(actor?.id) ||
          (tokenId && item.targetUuids.includes(tokenId))) return true;
      if (item.targetUuids.length !== 0) return false;
      const isTargetSpeaker = (tokenId && item.tokenId === tokenId) ||
        (!tokenId && actor?.id && item.actorId === actor.id);
      return !isTargetSpeaker;
    });
    const event = candidates.at(-1);
    if (!event) return null;
    const activeOwners = ownerIds(active.actor);
    const attackerActor = globalThis.game?.actors?.get(event.actorId);
    const attackerOwners = ownerIds(attackerActor);
    return { ...event, isSameOwnerOrSummon:
      activeOwners.length > 0 && attackerOwners.some(id => activeOwners.includes(id)) };
  }
  isAuthority(combat) {
    const activeGMs = [...(globalThis.game?.users ?? [])].some(user => user.active && user.isGM);
    if (activeGMs) return isPrimaryGM();
    const owners = [...(globalThis.game?.users ?? [])].filter(user => user.active && !user.isGM &&
      (combat?.combatant?.players?.some(player => player.id === user.id) ||
       combat?.combatant?.actor?.testUserPermission?.(user, "OWNER"))).map(user => user.id).sort();
    return globalThis.game?.user?.id === owners[0];
  }
  async handleActorUpdate(actor, changed, options = {}) {
    const key = actorKey(actor), next = extractActorHealth(actor);
    if (!key || !next) return;
    const snapshot = this.preUpdateSnapshots.get(key);
    const cached = this.actorHealthCache.get(key);
    this.actorHealthCache.set(key, next);
    this.preUpdateSnapshots.delete(key);
    const combat = globalThis.game?.combat, turnKey = getTurnKey(combat);
    if (!turnKey || !this.isAuthority(combat)) return;
    const prev = snapshot && Date.now() - snapshot.timestamp < 2000 ? snapshot.prev : cached;
    const active = combat.combatant;
    const tokenDoc = actor.token ?? null;
    const tokenId = tokenDoc?.id ?? null;
    const activeTokenDoc = tokenDoc ?? actor.getActiveTokens?.(false, true)?.[0]?.document ??
      globalThis.canvas?.tokens?.placeables?.find(token => token.actor?.id === actor.id)?.document ?? null;
    const result = shouldCountDamageEvent({
      prev, next, options,
      targetTokenId: tokenId, targetActorId: actor.id, isTokenActor: Boolean(tokenDoc),
      targetDisposition: activeTokenDoc?.disposition,
      activeTokenId: active.tokenId, activeActorId: active.actorId,
      activeDisposition: active.token?.disposition, activeOwnerUserIds: ownerIds(active.actor),
      causalAttacker: this.causalFor(actor, tokenId, active),
      targetFilter: globalThis.game?.settings?.get(MODULE_ID, "damageTargetFilter") ?? "nonSelf"
    });
    if (!result.counted) return;
    const killed = isEnemyKillEvent({
      prev, next, counted: result.counted,
      targetDisposition: activeTokenDoc?.disposition,
      activeDisposition: active.token?.disposition
    });
    const state = this.turnTotals.get(turnKey) ?? { total: 0, hitSeq: 0 };
    const total = state.total + result.delta, hitSeq = state.hitSeq + 1;
    this.turnTotals.set(turnKey, { total, hitSeq });
    this.onDamage({ turnKey, total, delta: result.delta, hitSeq, killed });
    if (globalThis.game?.user?.isGM && getTurnKey(combat) === turnKey) {
      try {
        this.flagWrite = this.flagWrite.catch(() => {}).then(() =>
          combat.setFlag(MODULE_ID, "turnDamage", { turnKey, total, hitSeq }));
        await this.flagWrite;
      }
      catch (error) { console.warn(MODULE_ID, "Could not persist turn damage", error); }
    }
    globalThis.game?.socket?.emit(SOCKET_NAME, { type: "damageSync", combatId: combat.id, turnKey, total, delta: result.delta, hitSeq, killed });
  }
  syncTurnFromCombat(combat) {
    const turnKey = getTurnKey(combat);
    if (!turnKey) return { total: 0, hitSeq: 0 };
    const flag = combat.getFlag?.(MODULE_ID, "turnDamage");
    const state = flag?.turnKey === turnKey
      ? { total: Math.max(0, Number(flag.total) || 0), hitSeq: Math.max(0, Number(flag.hitSeq) || 0) }
      : (this.turnTotals.get(turnKey) ?? { total: 0, hitSeq: 0 });
    this.turnTotals.set(turnKey, state);
    if (flag?.turnKey !== turnKey && isPrimaryGM())
      this.flagWrite = this.flagWrite.catch(() => {}).then(() =>
        combat.setFlag(MODULE_ID, "turnDamage", { turnKey, total: state.total, hitSeq: state.hitSeq }))
        .catch(error => console.warn(MODULE_ID, "Could not reset turn damage", error));
    return state;
  }
  adoptSync(payload) {
    const previous = this.turnTotals.get(payload.turnKey) ?? { total: 0, hitSeq: 0 };
    if (payload.hitSeq <= previous.hitSeq) return false;
    this.turnTotals.set(payload.turnKey, { total: payload.total, hitSeq: payload.hitSeq });
    this.onDamage(payload);
    return true;
  }
}
