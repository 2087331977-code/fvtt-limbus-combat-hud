import { MODULE_ID, CUTIN_PRESETS, normalizeCutInConfig } from "./constants.mjs";
import { CUTIN_FRAME, applyCutIn } from "./hud-overlay.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const localize = key => game.i18n.localize("LIMBUS.CutIn." + key);

async function storeImage(file, actorId) {
  const picker = foundry.applications.apps?.FilePicker?.implementation;
  if (game.user?.can?.("FILES_UPLOAD") && picker?.upload) {
    const name = actorId + "-" + Date.now() + "-" + file.name.replace(/[^\w.-]/g, "_");
    const renamed = new File([file], name, { type: file.type });
    for (const dir of ["worlds/" + game.world.id + "/limbus-cutins", "limbus-cutins"]) {
      try {
        await picker.createDirectory("data", dir);
      } catch { /* Existing directories can still accept uploads. */ }
      try {
        const response = await picker.upload("data", dir, renamed, {});
        if (response?.path) return response.path;
      } catch (error) { console.warn(MODULE_ID, "Cut-in upload failed", dir, error); }
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const ratio = Math.min(1, 960 / image.naturalWidth, 540 / image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const type of ["image/webp", "image/jpeg"]) {
      const data = canvas.toDataURL(type, 0.85);
      if (data.startsWith("data:" + type) && data.length <= 350000) return data;
    }
    ui.notifications.warn(localize("ImageTooLarge"));
  } finally { URL.revokeObjectURL(url); }
}

export class LimbusCutInConfigApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "limbus-cutin-config", tag: "div",
    window: { title: "LIMBUS.CutIn.Title", icon: "fa-solid fa-image", resizable: true },
    position: { width: 580, height: "auto" }
  };
  static PARTS = { main: { template: "modules/fvtt-limbus-combat-hud/templates/cutin-config.hbs" } };

  constructor(options = {}) {
    super(options);
    this.actor = options.actor ?? null;
    this.draft = normalizeCutInConfig(this.actor?.getFlag?.(MODULE_ID, "cutIn"));
  }
  async _prepareContext(options) {
    return { ...await super._prepareContext(options), actorName: this.actor.name,
      frame: CUTIN_FRAME, presets: CUTIN_PRESETS, sliders: [
        { key: "offsetX", label: localize("OffsetX"), min: -100, max: 100, step: 0.1 },
        { key: "offsetY", label: localize("OffsetY"), min: -100, max: 100, step: 0.1 },
        { key: "scale", label: localize("Scale"), min: 0.4, max: 3, step: 0.01 }
      ] };
  }
  _onRender(context, options) {
    super._onRender(context, options);
    const root = this.element.querySelector(".limbus-cutin-editor");
    const zone = root.querySelector(".limbus-cutin-dropzone");
    const frame = zone.querySelector(".limbus-cutin");
    const img = frame.querySelector("img");
    const inputs = root.querySelectorAll("input[name]");
    const update = (patch, editing) => {
      this.draft = normalizeCutInConfig({ ...this.draft, ...patch });
      applyCutIn(frame, img, this.draft);
      for (const input of inputs) {
        const value = this.draft[input.name];
        if (input.type === "checkbox") input.checked = value;
        else if (input !== editing) input.value = value;
      }
      for (const output of root.querySelectorAll("output")) output.value = this.draft[output.dataset.key];
      for (const swatch of root.querySelectorAll("[data-color]"))
        swatch.setAttribute("aria-pressed", String(swatch.dataset.color === this.draft.borderColor));
    };
    update({});
    for (const input of inputs) input.addEventListener("input", () =>
      update({ [input.name]: input.type === "checkbox" ? input.checked : input.value }, input));

    for (const event of ["dragenter", "dragover", "dragleave", "drop"]) {
      zone.addEventListener(event, e => {
        e.preventDefault();
        e.stopPropagation();
        zone.classList.toggle("is-dragover", event === "dragenter" || event === "dragover");
      });
    }
    const save = root.querySelector("[data-command=save]");
    zone.addEventListener("drop", async e => {
      if (save.disabled) return;
      const file = e.dataTransfer.files[0];
      if (!file || !(file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(file.name)))
        return ui.notifications.warn(localize("InvalidImage"));
      save.disabled = true;
      try {
        const path = await storeImage(file, this.actor.id);
        if (path) update({ img: path });
      } catch { ui.notifications.warn(localize("InvalidImage")); }
      finally { save.disabled = false; }
    });

    let drag;
    zone.addEventListener("pointerdown", e => {
      if (e.button !== 0 || !e.isPrimary) return;
      zone.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, ...this.draft };
    });
    zone.addEventListener("pointermove", e => {
      if (drag?.id !== e.pointerId) return;
      const rect = frame.getBoundingClientRect();
      update({ offsetX: drag.offsetX + 100 * (e.clientX - drag.x) / rect.width,
        offsetY: drag.offsetY + 100 * (e.clientY - drag.y) / rect.height });
    });
    for (const event of ["pointerup", "lostpointercapture", "pointercancel"])
      zone.addEventListener(event, () => { drag = null; });
    zone.addEventListener("wheel", e => {
      e.preventDefault();
      update({ scale: this.draft.scale - Math.sign(e.deltaY) * 0.05 });
    }, { passive: false });

    const commands = {
      browse: () => new (foundry.applications.apps.FilePicker.implementation)({
        type: "image", current: this.draft.img.startsWith("data:") ? "" : this.draft.img,
        callback: img => update({ img })
      }).render({ force: true }),
      clear: () => update({ img: "" }),
      reset: () => update({ offsetX: 0, offsetY: 0, scale: 1, flipX: false }),
      preview: () => game.limbusCombat?.previewCutIn(this.draft),
      close: () => this.close(),
      save: async () => {
        await this.actor.setFlag(MODULE_ID, "cutIn", normalizeCutInConfig(this.draft));
        ui.notifications?.info(localize("Saved"));
      }
    };
    for (const button of root.querySelectorAll("[data-command]"))
      button.addEventListener("click", commands[button.dataset.command]);
    for (const button of root.querySelectorAll("[data-color]"))
      button.addEventListener("click", () => update({ borderColor: button.dataset.color }));
  }
  _onClose(options) {
    super._onClose?.(options);
    game.limbusCombat?.hideCutIn?.();
  }
}
