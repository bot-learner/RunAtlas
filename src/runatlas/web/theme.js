"use strict";

// Run before the stylesheet loads so a saved dark theme never flashes a white page.
const themeRoot = document.documentElement;
themeRoot.dataset.theme = localStorage.getItem("runatlas:theme") === "dark" ? "dark" : "light";
const motionModes = ["reduced","standard","enhanced"];
const savedMotion = localStorage.getItem("runatlas:motion");
themeRoot.dataset.motion = motionModes.includes(savedMotion) ? savedMotion : "standard";

function reducedMotion() {
  return themeRoot.dataset.motion === "reduced" || matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function motionDuration(ms) {
  return themeRoot.dataset.motion === "enhanced" ? Math.round(ms * 1.25) : ms;
}

function bindMotionControls() {
  const trigger = $("motion"), menu = $("motion-menu"), items = [...menu.querySelectorAll("button")];
  function sync() {
    for (const item of items) {
      const selected = item.value === themeRoot.dataset.motion;
      item.setAttribute("aria-checked",selected);
      item.tabIndex = selected ? 0 : -1;
    }
    trigger.dataset.level = themeRoot.dataset.motion;
  }
  bindMenuKeys(menu,items,trigger);
  menu.onbeforetoggle = e => { if (e.newState === "open") positionBelow(menu,trigger); };
  menu.ontoggle = e => { if (e.newState === "open") menu.querySelector('[aria-checked=true]').focus({preventScroll:true}); };
  for (const item of items) item.onclick = () => {
    themeRoot.dataset.motion = item.value;
    localStorage.setItem("runatlas:motion",item.value);
    sync();
    menu.hidePopover();
    trigger.focus({preventScroll:true});
  };
  sync();
}

function revealCircle(rect, width, height, next = "dark") {
  // On the way back to light, the farthest point is the bottom-left corner.
  if (next === "light") return {x:width, y:0, radius:Math.ceil(Math.hypot(width,height))};
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  const radius = Math.ceil(Math.hypot(Math.max(x, width - x), Math.max(y, height - y)));
  return {x, y, radius};
}

// A 384px texture covers even a large display without repainting a gradient
// every frame. Its inner 90% is opaque, including the last corner at full size.
const revealExtent = radius => Math.ceil((radius + 1) / .9) / 192;

function lightweightTheme(cores, memory, pixels) {
  return cores <= 4 || memory <= 4 || pixels > 5_000_000;
}

// Scale the mask and counter-scale the page inside it. Quadratic spacing
// keeps interpolation error below a fraction of a pixel even at small radii.
function revealFrames({x,y,radius}) {
  const mask = [], page = [];
  const extent = revealExtent(radius);
  const steps = Math.ceil(Math.sqrt(extent * 192 * 10));
  for (let i = 0; i <= steps; i++) {
    const offset = (i / steps) ** 2;
    const scale = (1 - offset) / 192 + extent * offset;
    mask.push({offset,transform:`translate(${x}px,${y}px) scale(${scale})`});
    page.push({offset,transform:`scale(${1/scale}) translate(${-x}px,${-y}px)`});
  }
  return {mask,page};
}

async function revealTheme(circle, next, apply) {
  const {mask,page} = revealFrames(circle);
  const timing = {duration:motionDuration(480),easing:"cubic-bezier(.4,0,.22,1)",fill:"both",
    direction:next === "light" ? "reverse" : "normal"};
  const transition = document.startViewTransition(apply);
  const animations = [];
  try {
    await transition.ready;
    animations.push(themeRoot.animate(mask, {...timing,pseudoElement:"::view-transition-group(night)"}));
    animations.push(themeRoot.animate(page, {...timing,pseudoElement:"::view-transition-image-pair(night)"}));
    await transition.finished;
  } catch {
    transition.skipTransition();
    await transition.finished;
  } finally {
    for (const animation of animations) animation.cancel();
  }
}

// On slower machines move one small, pre-painted layer instead of blending
// two full-resolution snapshots. Switch the actual page while it is covered.
async function sweepTheme({x,y,radius}, next, apply) {
  const cover = document.createElement("div");
  cover.className = "theme-cover";
  cover.style.left = x - 192 + "px";
  cover.style.top = y - 192 + "px";
  const full = "scale(" + revealExtent(radius) + ")";
  cover.style.transform = full;
  document.body.append(cover);
  try {
    const sweep = () => cover.animate({transform:["scale(0)",full]}, {
      duration:motionDuration(360), easing:"ease-in-out", fill:"both", direction:next === "light" ? "reverse" : "normal"
    }).finished;
    const fade = opacity => cover.animate({opacity}, {duration:110,fill:"forwards"}).finished;
    if (next === "light") await fade([0,1]);
    else await sweep();
    apply();
    if (next === "light") await sweep();
    else await fade([1,0]);
  } finally {
    cover.remove();
  }
}

function bindThemeButton(button) {
  function updateIcon() {
    const dark = themeRoot.dataset.theme === "dark";
    const action = dark ? "light" : "dark";
    button.dataset.tip = button.dataset.aria = action;
    button.title = tr(action);
    button.setAttribute("aria-label", button.title);
    button.replaceChildren(icon(dark ? "sun" : "moon"));
  }
  updateIcon();
  button.onclick = async () => {
    if (themeRoot.classList.contains("revealing")) return;
    const next = themeRoot.dataset.theme === "dark" ? "light" : "dark";
    function apply() {
      themeRoot.dataset.theme = next;
      updateIcon();
      window.dispatchEvent(new Event("themechange"));
      localStorage.setItem("runatlas:theme", next);
    }
    const circle = revealCircle(button.getBoundingClientRect(), innerWidth, innerHeight, next);
    const lightweight = lightweightTheme(navigator.hardwareConcurrency, navigator.deviceMemory,
      innerWidth * innerHeight * devicePixelRatio ** 2);
    themeRoot.classList.add("revealing");
    try {
      if (!Element.prototype.animate || reducedMotion()) apply();
      else if (!lightweight && document.startViewTransition && window.KeyframeEffect &&
               "pseudoElement" in KeyframeEffect.prototype) {
        await revealTheme(circle, next, apply);
      } else await sweepTheme(circle, next, apply);
    } catch {
      if (themeRoot.dataset.theme !== next) apply();
    } finally {
      themeRoot.classList.remove("revealing");
      window.dispatchEvent(new Event("themeend"));
    }
  };
}
