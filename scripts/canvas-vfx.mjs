import { reducedMotion } from "./constants.mjs";

export function resolveCombatToken(combat) {
  const combatant = combat?.combatant;
  if (!combatant) return { tokenDoc: null, token: null };
  const tokenDoc = combatant.token ?? canvas.scene?.tokens?.get(combatant.tokenId) ?? null;
  const token = tokenDoc?.object ?? canvas.tokens?.get(combatant.tokenId) ?? null;
  return { tokenDoc, token };
}
export function canViewCombatToken(combat, config) {
  const combatant = combat?.combatant, { tokenDoc, token } = resolveCombatToken(combat);
  if (!combatant || (!tokenDoc && !token)) return false;
  if (game.user?.isGM || config.cameraVisibilityRule === "always") return true;
  if (combatant.hidden || tokenDoc?.hidden) return false;
  if (config.cameraVisibilityRule === "visionStrict")
    return Boolean(token?.isVisible || combatant.isOwner || token?.actor?.isOwner);
  return true;
}
export async function centerCameraOnCombatant(combat, config) {
  if (!config.enabled || !config.cameraCenterEnabled || !canvas?.ready || !combat?.started || !combat.combatant) return false;
  if (combat.scene?.id && combat.scene.id !== canvas.scene?.id) return false;
  const { tokenDoc, token } = resolveCombatToken(combat);
  if (!combat.scene && !token) return false;
  if (!canViewCombatToken(combat, config)) return false;
  const x = token?.center?.x ?? (Number(tokenDoc?.x) + Number(tokenDoc?.width) * (canvas.grid?.sizeX ?? canvas.grid?.size ?? 100) / 2);
  const y = token?.center?.y ?? (Number(tokenDoc?.y) + Number(tokenDoc?.height) * (canvas.grid?.sizeY ?? canvas.grid?.size ?? 100) / 2);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  try { await canvas.animatePan({ x, y, duration: reducedMotion() ? 0 : config.cameraDuration }); return true; }
  catch { return false; }
}
function ring(graphics, radius, color, width, alpha = 1) {
  if (typeof graphics.circle === "function") graphics.circle(0, 0, radius).stroke({ color, width, alpha });
  else graphics.lineStyle(width, color, alpha).drawCircle(0, 0, radius);
}
function line(graphics, x1, y1, x2, y2, color, width) {
  if (typeof graphics.moveTo === "function" && typeof graphics.stroke === "function")
    graphics.moveTo(x1, y1).lineTo(x2, y2).stroke({ color, width });
  else graphics.lineStyle(width, color).moveTo(x1, y1).lineTo(x2, y2);
}
export class CombatCanvasVFX {
  constructor() {
    this.layer = null; this.reticle = null; this.pulse = null; this.activeTokenId = null;
    this.tick = this.tick.bind(this); this.pulseStart = 0; this.radius = 55;
  }
  attach() {
    if (!canvas?.ready || this.layer) return;
    const parent = canvas.interface ?? canvas.primary ?? canvas.tokens;
    if (!parent?.addChild || !globalThis.PIXI) return;
    this.layer = new PIXI.Container();
    this.layer.name = "limbusVfxLayer";
    this.layer.eventMode = "none";
    parent.addChild(this.layer);
    this.reticle = new PIXI.Container();
    this.pulse = new PIXI.Graphics();
    this.layer.addChild(this.reticle, this.pulse);
    canvas.app?.ticker?.add(this.tick);
  }
  drawReticle(radius) {
    if (!this.reticle) return;
    this.reticle.removeChildren().forEach(child => child.destroy());
    const gold = new PIXI.Graphics(), crimson = new PIXI.Graphics(), brackets = new PIXI.Graphics();
    ring(gold, radius, 0xd8a94f, 3);
    ring(crimson, radius * 0.77, 0xc92430, 3);
    for (let i = 0; i < 24; i++) {
      const angle = i * Math.PI / 12, outer = radius * (i % 3 === 0 ? 1.18 : 1.09);
      line(gold, Math.cos(angle) * radius, Math.sin(angle) * radius,
        Math.cos(angle) * outer, Math.sin(angle) * outer, 0xd8a94f, i % 3 === 0 ? 3 : 1);
    }
    const b = radius * 1.34;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      line(brackets, sx * (b - 14), sy * b, sx * b, sy * b, 0xc92430, 3);
      line(brackets, sx * b, sy * (b - 14), sx * b, sy * b, 0xc92430, 3);
    }
    this.reticle.addChild(gold, crimson, brackets);
    this.rotor = crimson;
  }
  syncCombat(combat, config) {
    this.attach();
    if (!this.layer) return;
    const { token } = resolveCombatToken(combat);
    const visible = config.enabled && config.canvasVfxEnabled && combat?.started && token && canViewCombatToken(combat, config);
    this.reticle.visible = Boolean(visible);
    this.activeTokenId = visible ? token.document?.id ?? combat.combatant.tokenId : null;
    if (!visible) return;
    const radius = Math.max(token.w || 0, token.h || 0, 70) * 0.72;
    if (Math.abs(radius - this.radius) > 1 || !this.reticle.children.length) {
      this.radius = radius; this.drawReticle(radius);
    }
    this.syncTokenPosition(token);
  }
  syncTokenPosition(token) {
    if (!token || !this.reticle || token.document?.id !== this.activeTokenId) return;
    this.reticle.position.set(token.center.x, token.center.y);
    this.pulse.position.set(token.center.x, token.center.y);
  }
  triggerTurnPulse(token) {
    if (!token || !this.layer || reducedMotion()) return;
    this.syncTokenPosition(token);
    this.pulseStart = performance.now();
  }
  tick() {
    if (!this.layer) return;
    if (this.rotor && !reducedMotion()) this.rotor.rotation += 0.004;
    this.pulse.clear();
    if (!this.pulseStart) return;
    const progress = (performance.now() - this.pulseStart) / 450;
    if (progress >= 1) { this.pulseStart = 0; return; }
    ring(this.pulse, this.radius * (0.8 + progress * 1.2), 0xc92430, 5 * (1 - progress), 1 - progress);
    ring(this.pulse, this.radius * (0.65 + progress), 0xd8a94f, 2, 1 - progress);
  }
  destroy() {
    if (this.layer) canvas?.app?.ticker?.remove(this.tick);
    this.layer?.parent?.removeChild(this.layer);
    this.layer?.destroy({ children: true });
    this.layer = this.reticle = this.pulse = null;
    this.activeTokenId = null; this.pulseStart = 0;
  }
}
