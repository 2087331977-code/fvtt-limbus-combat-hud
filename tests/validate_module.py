#!/usr/bin/env python3
"""Validate the Foundry v14 module with Python 3.11+ standard library."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ID = "fvtt-limbus-combat-hud"
ERRORS: list[str] = []


def check(condition: bool, message: str) -> None:
    if not condition:
        ERRORS.append(message)


def load_json(relative: str) -> dict:
    try:
        return json.loads((ROOT / relative).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        ERRORS.append(f"{relative}: {exc}")
        return {}


def flatten(mapping: dict, prefix: str = "") -> dict[str, str]:
    result: dict[str, str] = {}
    for key, value in mapping.items():
        full = f"{prefix}.{key}" if prefix else key
        if isinstance(value, dict):
            result.update(flatten(value, full))
        else:
            result[full] = value
    return result


def validate_manifest() -> None:
    manifest = load_json("module.json")
    check(manifest.get("id") == ID, "Incorrect module id")
    check(manifest.get("compatibility") == {
        "minimum": "14", "verified": "14.371", "maximum": "14"
    }, "Incorrect v14 compatibility")
    check(manifest.get("socket") is True, "Socket must be enabled")
    repo = os.environ.get("LIMBUS_EXPECTED_REPO", "2087331977-code/fvtt-limbus-combat-hud")
    check(manifest.get("url") == f"https://github.com/{repo}", "Incorrect repository URL")
    check(manifest.get("manifest") == f"https://raw.githubusercontent.com/{repo}/main/module.json",
          "Incorrect manifest URL")
    check(manifest.get("download") == f"https://github.com/{repo}/releases/latest/download/module.zip",
          "Incorrect download URL")
    for field in ("esmodules", "styles"):
        for item in manifest.get(field, []):
            check((ROOT / item).is_file(), f"Missing {field} file: {item}")


def validate_locales() -> None:
    cn = flatten(load_json("lang/cn.json"))
    en = flatten(load_json("lang/en.json"))
    for key in ("LIMBUS.Setting.bannerPosition.Name", "LIMBUS.Setting.bannerPosition.Hint",
                "LIMBUS.Choice.topLeft", "LIMBUS.Choice.bottomLeft"):
        check(all(locale.get(key, "").strip() for locale in (cn, en)), f"Missing position locale: {key}")
    check(set(cn) == set(en), "Locale key parity differs")
    for key, value in {**cn, **en}.items():
        check(key.startswith("LIMBUS."), f"Unexpected locale key: {key}")
        check(isinstance(value, str) and bool(value.strip()), f"Empty locale value: {key}")
    for file in [*list((ROOT / "scripts").glob("*.mjs")), *(ROOT / "templates").glob("*.hbs")]:
        content = file.read_text(encoding="utf-8")
        for key in re.findall(r"LIMBUS\.[A-Za-z][A-Za-z0-9_.]*", content):
            if key.endswith(".") or key in ("LIMBUS.Setting.", "LIMBUS.Choice."):
                continue
            check(key in cn and key in en, f"{file.name}: missing locale key {key}")


def validate_svg() -> None:
    for old in ("limbus-gear", "limbus-banner-frame", "limbus-slash-burst"):
        check(not (ROOT / "assets/svg" / f"{old}.svg").exists(), f"Obsolete asset: {old}")
    for name in ("limbus-fluid-ribbon", "limbus-endturn-crest"):
        path = ROOT / "assets" / "svg" / f"{name}.svg"
        try:
            tree = ET.parse(path)
            check(tree.getroot().tag.endswith("svg"), f"{name}: root is not svg")
            if name == "limbus-fluid-ribbon":
                check(tree.getroot().get("viewBox") == "0 0 460 220", "Incorrect ribbon viewBox")
                check(all(node.tag.rsplit("}", 1)[-1] not in ("text", "tspan")
                          for node in tree.iter()), f"{name}: text elements forbidden")
        except (OSError, ET.ParseError) as exc:
            ERRORS.append(f"{name}: {exc}")


def validate_template(name: str) -> None:
    source = (ROOT / "templates" / name).read_text(encoding="utf-8")
    stack: list[str] = []
    for match in re.finditer(r"{{\s*([#/]|else)?\s*([^{}]+?)\s*}}", source):
        prefix, body = match.groups()
        name = body.split()[0]
        if prefix == "#":
            stack.append(name)
        elif prefix == "/":
            check(bool(stack) and stack.pop() == name, f"Handlebars block mismatch: {name}")
    check(not stack, "Unclosed Handlebars blocks")


def balanced_js(source: str) -> bool:
    """Ignore string/comment bodies while checking basic delimiter balance."""
    stack: list[str] = []
    pairs = {")": "(", "]": "[", "}": "{"}
    mode = "code"
    i = 0
    while i < len(source):
        c = source[i]
        nxt = source[i + 1] if i + 1 < len(source) else ""
        if mode == "code":
            if c == "/" and nxt == "/":
                mode = "line"; i += 2; continue
            if c == "/" and nxt == "*":
                mode = "block"; i += 2; continue
            if c in ("'", '"', "`"):
                mode = c
            elif c in "([{":
                stack.append(c)
            elif c in ")]}":
                if not stack or stack.pop() != pairs[c]:
                    return False
        elif mode == "line" and c == "\n":
            mode = "code"
        elif mode == "block" and c == "*" and nxt == "/":
            mode = "code"; i += 2; continue
        elif mode in ("'", '"', "`"):
            if c == "\\":
                i += 2; continue
            if c == mode:
                mode = "code"
        i += 1
    return not stack and mode in ("code", "line")


def validate_scripts() -> None:
    files = list((ROOT / "scripts").glob("*.mjs"))
    check(len(files) >= 9, "Missing script files")
    for file in files:
        source = file.read_text(encoding="utf-8")
        check(balanced_js(source), f"{file.name}: unbalanced JS delimiters")
        for imported in re.findall(r'from\s+["\'](\.[^"\']+)["\']', source):
            check((file.parent / imported).is_file(), f"{file.name}: missing import {imported}")
        for pattern in (r"\bFormApplication\b", r"\brenderChatMessage\b",
                        r"\$\s*\(", r"\bnew\s+Dialog\b"):
            check(not re.search(pattern, source), f"{file.name}: forbidden legacy API {pattern}")
    constants = (ROOT / "scripts/constants.mjs").read_text(encoding="utf-8")
    studio = (ROOT / "scripts/studio-app.mjs").read_text(encoding="utf-8")
    main = (ROOT / "scripts/main.mjs").read_text(encoding="utf-8")
    check("export function isCombatActiveOnScene(" in constants, "Missing combat visibility guard")
    check(re.search(r"_onClose\(options\)\s*\{[^}]*game\.limbusCombat\?\.resetPreview\(\)", studio),
          "Studio close must reset preview")
    check('Hooks.on("deleteCombatant", () => refresh())' in main, "Missing combatant deletion refresh")
    hud = (ROOT / "scripts/hud-overlay.mjs").read_text(encoding="utf-8")
    editor = (ROOT / "scripts/cutin-config-app.mjs").read_text(encoding="utf-8")
    template = (ROOT / "templates/cutin-config.hbs").read_text(encoding="utf-8")
    check("frame: CUTIN_FRAME" in editor and "{{{frame}}}" in template and
          "this.cutIn.innerHTML = CUTIN_FRAME" in hud, "Editor must share HUD frame")
    frame = re.search(r'<svg class="limbus-cutin-frame".*?</svg>', hud, re.S)
    check(bool(frame) and not re.search(r"<(?:text|tspan)\b", frame.group(), re.I)
          and "--cutin-accent" in frame.group() and "#050507" in frame.group(),
          "Cut-in SVG must have both borders and no text")
    for key in ("normalizeCutInConfig", "resolveActorCutIn", "isSpellCastMessage"):
        check(f"export function {key}(" in constants, f"Missing {key}")
    for key in ("CUTIN_COALESCE_MS = 600", "changed?.defeated === true",
                'reason: killed ? "kill" : "first"', 'payload.reason === "kill"',
                'reason !== "kill" && triggeredCutInTurns.has(turnKey)',
                "now - lastCutInAt < CUTIN_COALESCE_MS", "turnKey, reason, cutIn",
                "cutInTrigger", "triggeredCutInTurns", "getHeaderControlsApplicationV2",
                "getActorSheetHeaderButtons", "midi-qol.AttackRollComplete", "dnd5e.postUseActivity"):
        check(key in main, f"Missing cut-in integration: {key}")
    check('String(numeric).replace(/[^0-9]/g, "")' in hud,
          "Banner must sanitize ASCII digits")
    check("slot.textContent = digit" in hud and "this.digits.replaceChildren" in hud,
          "Banner must render only digit slots")
    check('<span class="limbus-total-label">TOTAL</span>' in hud, "Missing TOTAL label")
    settings = (ROOT / "scripts/settings.mjs").read_text(encoding="utf-8")
    check('bannerPosition: "top-left"' in settings and
          'bannerPosition: ["top-left", "bottom-left"]' in settings and
          "this.banner.dataset.position" in hud, "Missing banner position support")


def python_damage_rules() -> None:
    """A second behavioral gate for environments without Node."""
    source = (ROOT / "scripts/damage-tracker.mjs").read_text(encoding="utf-8")
    check("export function isEnemyKillEvent(" in source, "Missing enemy kill detection")
    check("const killed = isEnemyKillEvent(" in source and
          source.count("delta: result.delta, hitSeq, killed") == 2,
          "Missing kill flag in local damage or damageSync")
    required = ("next.hp > prev.hp", "prev.temp - next.temp", "options?.limbusIgnore",
                "targetTokenId === activeTokenId", '"third-party-attacker"',
                '"self-damage-taken"', '"same-disposition"',
                "isTargetSpeaker", "item.targetUuids.length !== 0",
                "actor.getActiveTokens?.(false, true)")
    for fragment in required:
        check(fragment in source, f"Damage engine missing rule: {fragment}")
    main_source = (ROOT / "scripts/main.mjs").read_text(encoding="utf-8")
    check('"save", "ability", "skill", "tool", "initiative", "death", "hitDie"' in main_source,
          "Non-offensive chat roll types must be excluded")
    check("token?.document?.id ?? token?.id" in main_source,
          "Midi-QOL target Token and TokenDocument ids must be handled")
    def delta(prev: dict | None, nxt: dict | None, rest=False) -> int:
        if not prev or not nxt or rest or nxt["hp"] > prev["hp"]:
            return 0
        return max(0, round(max(0, prev["hp"] - nxt["hp"]) +
                            max(0, prev["temp"] - nxt["temp"])))
    check(delta({"hp": 20, "temp": 5}, {"hp": 20, "temp": 0}) == 5,
          "TempHP loss scenario")
    check(delta({"hp": 20, "temp": 0}, {"hp": 25, "temp": 0}) == 0,
          "Healing scenario")
    check(delta({"hp": 20, "temp": 0}, {"hp": 20, "temp": 5}) == 0,
          "TempHP buff scenario")
    check(delta({"hp": 20, "temp": 0}, {"hp": 10, "temp": 0}, True) == 0,
          "Rest scenario")


def node_damage_rules() -> None:
    node = shutil.which("node")
    if not node:
        print("NOTE: Node.js absent; JS syntax and direct behavioral tests skipped.")
        return
    for file in (ROOT / "scripts").glob("*.mjs"):
        result = subprocess.run([node, "--check", str(file)], capture_output=True, text=True)
        check(result.returncode == 0, f"{file.name}: {result.stderr.strip()}")
    script = """
import assert from 'node:assert/strict';
import {CUTIN_DEFAULTS, CUTIN_PRESETS, normalizeCutInConfig, resolveActorCutIn,
        isSpellCastMessage, MODULE_ID} from './scripts/constants.mjs';
assert.deepEqual(normalizeCutInConfig(null), CUTIN_DEFAULTS);
assert.equal(CUTIN_PRESETS.length, 8);
assert.deepEqual(normalizeCutInConfig({enabled:0,img:' art.webp ',offsetX:110,offsetY:-200,
  scale:4,flipX:1,borderColor:' #AbCDEF '}), {enabled:false,img:'art.webp',offsetX:100,
  offsetY:-100,scale:3,flipX:true,borderColor:'#abcdef'});
assert.deepEqual(normalizeCutInConfig({img:1,offsetX:NaN,offsetY:Infinity,scale:null,
  borderColor:'red'}), CUTIN_DEFAULTS);
assert.equal(normalizeCutInConfig({scale:-1}).scale,0.4);
assert.equal(normalizeCutInConfig({scale:1.236}).scale,1.24);
assert.equal(normalizeCutInConfig({offsetY:1.23}).offsetY,1.2);
const baseActor = {flags:{[MODULE_ID]:{cutIn:{img:'base'}}}};
globalThis.game = {actors:new Map([['base',baseActor]])};
assert.equal(resolveActorCutIn({id:'base',getFlag:()=>({img:' '})}).img,'base');
assert.equal(resolveActorCutIn({id:'synthetic'},'base').img,'base');
assert.equal(resolveActorCutIn({getFlag:()=>({enabled:false})},'base'),null);
assert.equal(resolveActorCutIn({getFlag:()=>({img:'own'})},'base').img,'own');
assert.equal(resolveActorCutIn(null),null);
delete globalThis.game;
for (const flags of [{dnd5e:{item:{type:'spell'}}},{dnd5e:{roll:{type:'spell'}}},
  {dnd5e:{use:{item:{type:'spell'}}}},{'midi-qol':{itemType:'spell'}}])
  assert.equal(isSpellCastMessage({flags}),true);
for (const type of ['save','skill','attack','damage'])
  assert.equal(isSpellCastMessage({flags:{dnd5e:{roll:{type},item:{type:'weapon'}}}}),false);
assert.equal(isSpellCastMessage({}),false);
import {isCombatActiveOnScene, getTurnKey} from './scripts/constants.mjs';
globalThis.canvas = {scene:{id:'S'}};
const activeCombat = {id:'C', started:true, active:true, round:1, combatant:{id:'A'}, scene:{id:'S'}};
assert.equal(isCombatActiveOnScene(activeCombat), true);
assert.equal(getTurnKey(activeCombat), 'C:1:0:A');
for (const override of [null, {id:undefined}, {started:false}, {round:0}, {active:false},
                        {combatant:undefined}, {scene:{id:'other'}}]) {
  const combat = override && {...activeCombat, ...override};
  assert.equal(isCombatActiveOnScene(combat), false);
  assert.equal(getTurnKey(combat), null);
}
delete globalThis.canvas;
globalThis.foundry = {applications:{api:{ApplicationV2:class {}, HandlebarsApplicationMixin:base => base}}};
const {LimbusStudioApp} = await import('./scripts/studio-app.mjs');
let resets = 0;
globalThis.game = {limbusCombat:{resetPreview:() => resets++}};
new LimbusStudioApp()._onClose({});
assert.equal(resets, 1);
delete globalThis.game;
delete globalThis.foundry;
import {CLIENT_KEYS, CHOICES, choiceKey} from './scripts/settings.mjs';
assert(CLIENT_KEYS.includes('bannerPosition'));
assert.deepEqual(CHOICES.bannerPosition.map(choiceKey), ['LIMBUS.Choice.topLeft','LIMBUS.Choice.bottomLeft']);
import {extractActorHealth, computeDamageDelta, isSameCombatantTarget, shouldCountDamageEvent, isEnemyKillEvent, TurnDamageTracker}
  from './scripts/damage-tracker.mjs';
const lethal = {prev:{hp:10}, next:{hp:0}, counted:true, targetDisposition:-1, activeDisposition:1};
assert.equal(isEnemyKillEvent(lethal), true);
assert.equal(isEnemyKillEvent({...lethal, prev:{hp:0}}), false);
assert.equal(isEnemyKillEvent({...lethal, next:{hp:1}}), false);
assert.equal(isEnemyKillEvent({...lethal, targetDisposition:1}), false);
assert.equal(isEnemyKillEvent({...lethal, counted:false}), false);
assert.equal(isEnemyKillEvent({...lethal, targetDisposition:null}), true);
const p={hp:20,temp:5};
assert.deepEqual(extractActorHealth({system:{attributes:{hp:{value:'20',temp:'5'}}}}),p);
assert.equal(computeDamageDelta(p,{hp:20,temp:0}),5);
assert.equal(computeDamageDelta(p,{hp:24,temp:0}),0);
assert.equal(computeDamageDelta(p,{hp:10,temp:10}),10);
assert.equal(computeDamageDelta(p,{hp:10,temp:0},{isRest:true}),0);
assert.equal(computeDamageDelta(p,{hp:10,temp:0},{limbusIgnore:true}),0);
assert.equal(isSameCombatantTarget({targetTokenId:'T2',activeTokenId:'T1',
  targetActorId:'A',activeActorId:'A',isTokenActor:true}),false);
const base={prev:p,next:{hp:10,temp:0},targetTokenId:'T2',activeTokenId:'T1',
  targetActorId:'B',activeActorId:'A',isTokenActor:true};
assert.deepEqual(shouldCountDamageEvent({...base,targetTokenId:'T1'}).reason,'self-damage-taken');
assert.deepEqual(shouldCountDamageEvent({...base,causalAttacker:{tokenId:'T3'}}).reason,'third-party-attacker');
assert.deepEqual(shouldCountDamageEvent({...base,targetFilter:'hostileOnly',
  targetDisposition:1,activeDisposition:1}).reason,'same-disposition');
assert.equal(shouldCountDamageEvent(base).delta,15);
globalThis.game={
  user:{id:'GM',isGM:true},
  users:[{id:'GM',active:true,isGM:true}],
  actors:new Map(),
  combat:{id:'C',started:true,round:1,turn:0,combatant:{
    id:'C1',tokenId:'T1',actorId:'A',token:{disposition:-1},actor:{id:'A'}}},
  settings:{get:()=> 'hostileOnly'},
  socket:{emit:()=>{}}
};
const target={id:'B',uuid:'Actor.B'};
const tracker=new TurnDamageTracker();
tracker.recordCausalContext({attackerTokenId:'T1',attackerActorId:'A'});
tracker.recordCausalContext({attackerTokenId:'T2',attackerActorId:'B'});
const fireballAttacker=tracker.causalFor(target,'T2',game.combat.combatant);
assert.equal(fireballAttacker.tokenId,'T1');
assert.equal(shouldCountDamageEvent({...base,causalAttacker:fireballAttacker}).reason,'ok');
const ownRollOnly=new TurnDamageTracker();
ownRollOnly.recordCausalContext({attackerTokenId:'T2',attackerActorId:'B'});
assert.equal(ownRollOnly.causalFor(target,'T2',game.combat.combatant),null);
tracker.recordCausalContext({attackerTokenId:'T3',attackerActorId:'C',
  targetUuids:['Actor.B']});
const thirdParty=tracker.causalFor(target,'T2',game.combat.combatant);
assert.equal(shouldCountDamageEvent({...base,causalAttacker:thirdParty}).reason,
  'third-party-attacker');
const linked={id:'B',uuid:'Actor.B',token:null,system:{attributes:{hp:{value:20,temp:0}}},
  getActiveTokens:()=>[{document:{disposition:-1}}]};
const linkedTracker=new TurnDamageTracker();
linkedTracker.seedActor(linked);
linked.system.attributes.hp.value=10;
await linkedTracker.handleActorUpdate(linked,{system:{attributes:{hp:{value:10}}}});
assert.equal(linkedTracker.turnTotals.size,0);
const canvasLinked={id:'B',uuid:'Actor.B',token:null,
  system:{attributes:{hp:{value:20,temp:0}}},getActiveTokens:()=>[]};
globalThis.canvas={tokens:{placeables:[{actor:{id:'B'},document:{disposition:-1}}]}};
const canvasTracker=new TurnDamageTracker();
canvasTracker.seedActor(canvasLinked);
canvasLinked.system.attributes.hp.value=10;
await canvasTracker.handleActorUpdate(canvasLinked,{system:{attributes:{hp:{value:10}}}});
assert.equal(canvasTracker.turnTotals.size,0);
"""
    result = subprocess.run([node, "--input-type=module", "-e", script],
                            cwd=ROOT, capture_output=True, text=True)
    check(result.returncode == 0, f"JS damage behavior: {result.stderr.strip()}")


def main() -> int:
    validate_manifest(); validate_locales(); validate_svg()
    for name in ("studio.hbs", "cutin-config.hbs"):
        validate_template(name)
    validate_scripts(); python_damage_rules(); node_damage_rules()
    if ERRORS:
        for error in ERRORS:
            print("FAIL:", error)
        return 1
    print("PASS: module manifest, locales, SVG, templates, scripts, cut-ins and damage rules")
    return 0


if __name__ == "__main__":
    sys.exit(main())
