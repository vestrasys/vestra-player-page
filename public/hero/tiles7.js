/* Concept I7. Nothing on the wall is a link and the pointer never changes shape.
   The seek card does not animate: anywhere over it, the preview follows the visitor's pointer.
   The Plugin Store cycles its icons; hovering the card holds the cycle, and an icon under the
   pointer or keyboard focus shows its name and what it does. Clip Export plays the real merged
   clip, and the strip under it follows the clip's own clock. Everything timed runs only while the
   hero is on screen, and rests under prefers-reduced-motion. */
(function () {
  const wall = document.querySelector("[data-hero-visual]");
  if (!wall) return;
  const S = new URL("m/", document.currentScript.src).href;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches || new URLSearchParams(location.search).has("still");
  const mm = (t) => String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(Math.floor(t % 60)).padStart(2, "0");

  const comparison = wall.querySelector(".tl-ge7");
  if (comparison) {
    const follow = (event) => {
      const bounds = comparison.getBoundingClientRect();
      const position = (event.clientX - bounds.left) / bounds.width;
      comparison.style.setProperty("--pointer-cut", Math.max(0, Math.min(1, position)) * 100 + "%");
    };
    const reset = () => comparison.style.removeProperty("--pointer-cut");
    comparison.addEventListener("pointerdown", follow);
    comparison.addEventListener("pointermove", follow);
    comparison.addEventListener("pointerleave", reset);
    comparison.addEventListener("pointercancel", reset);
  }

  // Seek preview (as I6): the thumbnail follows the pointer anywhere over the card, instantly.
  const seek = wall.querySelector(".tl-still");
  if (seek) {
    const pop = seek.querySelector(".pop img"), tm = seek.querySelector(".pop span"), trk = seek.querySelector(".trk"); let loaded = false;
    const frame = (k) => S + "h1-" + String(k).padStart(2, "0") + ".jpg";
    seek.addEventListener("pointerenter", () => { if (!loaded) { loaded = true; for (let k = 0; k < 30; k++) new Image().src = frame(k); } });
    seek.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return;
      const r = trk.getBoundingClientRect(), at = Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width));
      seek.style.setProperty("--at", at.toFixed(3)); pop.src = frame(Math.floor(at * 30)); tm.textContent = mm(at * 634);
    });
  }

  const loops = [];
  const every = (ms, fn) => { let t = null; loops.push({ start() { t = setInterval(fn, ms); }, stop() { clearInterval(t); } }); };

  // Clip Export: three parts and two 1 s crossfades, 7.55 s in all (R52's export). Each zone of the
  // strip (part, join, part, join, part) owns its own stretch of the clip's time, so the playhead
  // is in a join exactly while the two shots blend, whatever width the strip gives each zone.
  const cx = wall.querySelector(".tl-cx");
  if (cx) {
    const v = cx.querySelector("video"), ph = cx.querySelector(".cx-ph"), row = cx.querySelector(".cx-row");
    const zones = [...row.querySelectorAll(".cx-part, .cx-join")], T = [0, 2.208, 3.208, 4.374, 5.374, 7.55];
    let raf = 0;
    const paint = (t) => {
      let z = T.findIndex((e, i) => i > 0 && t < e) - 1; if (z < 0) z = zones.length - 1;
      const f = Math.min(1, Math.max(0, (t - T[z]) / (T[z + 1] - T[z]))), el = zones[z];
      ph.style.setProperty("--x", (el.offsetLeft + f * el.offsetWidth).toFixed(1) + "px");
      zones.forEach((e, i) => {
        if (e.classList.contains("cx-part")) {
          // A part counts as playing while its picture is on screen, so during a join both neighbours light.
          e.style.setProperty("--f", i < z ? 1 : i === z ? f.toFixed(4) : 0);
          e.classList.toggle("on", i === z || Math.abs(i - z) === 1 && zones[z].classList.contains("cx-join"));
        } else e.classList.toggle("on", i === z);
      });
    };
    const tick = () => { paint(v.currentTime); raf = requestAnimationFrame(tick); };
    paint(1);
    addEventListener("resize", () => paint(v.currentTime));
    loops.push({ start() { raf = requestAnimationFrame(tick); }, stop() { cancelAnimationFrame(raf); paint(v.currentTime); } });
  }

  // Plugin Store: the icons take turns; the card holds still while the pointer is on it.
  const store = wall.querySelector(".tl-store");
  if (store) {
    const icons = [...store.querySelectorAll(".tl-icons img")], order = [4, 0, 8, 2, 6, 1, 7, 3, 5], tip = store.querySelector(".tl-tip");
    const [tName, tDesc] = tip.children; let ic = -1, hover = false, shown = null;
    const light = (n) => icons.forEach((im, i) => im.classList.toggle("on", i === n));
    every(1900, () => { if (hover || shown) return; ic = (ic + 1) % order.length; light(order[ic]); });
    const show = (im) => {
      shown = im; light(icons.indexOf(im));
      tName.textContent = im.alt; tDesc.textContent = im.dataset.desc;
      const c = store.getBoundingClientRect(), r = im.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
      const cx0 = r.left + r.width / 2 - c.left, x = Math.min(c.width - w - 8, Math.max(8, cx0 - w / 2));
      const above = r.top - c.top - h - 12 >= 6, y = above ? r.top - c.top - h - 12 : r.bottom - c.top + 12;
      tip.style.left = x + "px"; tip.style.top = y + "px"; tip.style.setProperty("--ax", Math.min(w - 12, Math.max(12, cx0 - x)) + "px");
      tip.classList.toggle("up", above); tip.classList.toggle("down", !above); tip.classList.add("on");
    };
    const hide = () => { shown = null; tip.classList.remove("on"); };
    store.addEventListener("pointerenter", () => { hover = true; store.classList.add("hold"); });
    store.addEventListener("pointerleave", () => { hover = false; store.classList.remove("hold"); if (shown && document.activeElement !== shown) hide(); });
    icons.forEach((im) => {
      im.addEventListener("pointerenter", () => show(im));
      im.addEventListener("pointerleave", () => { if (document.activeElement !== im) hide(); });
      im.addEventListener("focus", () => show(im));
      im.addEventListener("blur", () => { if (shown === im) hide(); });
    });
    store.addEventListener("keydown", (e) => { if (e.key === "Escape" && shown) { const im = shown; hide(); im.blur(); } });
  }

  // Two identical sets let each lane wrap after exactly one set.
  for (const row of wall.querySelectorAll(".tv-row")) {
    row.append(...Array.from(row.children, (badge) => badge.cloneNode(true)));
  }

  const vids = [...wall.querySelectorAll("video")];
  loops.push({ start() { vids.forEach((v) => v.play().catch(() => {})); }, stop() { vids.forEach((v) => v.pause()); } });

  let visible = false, running = false;
  const sync = () => {
    const want = visible && !reduced;
    wall.classList.toggle("paused", reduced);
    if (want === running) return;
    running = want; wall.classList.toggle("run", want); loops.forEach((l) => (want ? l.start() : l.stop()));
  };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync(); }, { threshold: 0.15 }).observe(wall);
  sync();
})();
