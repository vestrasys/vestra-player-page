// Composes a feature theme's loop (media/themes/<id>.json) into one 60 fps
// intermediate video: every beat cut to its length, hard cuts between beats,
// and the incoming beat's punch (scale 0.955 -> 1 in 0.35 s, outExpo; never
// above 1:1). Needs ffmpeg (FFMPEG=path or on PATH). The result then goes
// through `npm run encode -- <result> --id theme-<id> --keyframes <beat starts>`,
// whose line this script prints, together with the beat times for
// media/slides.json.
//
//   node scripts/compose-theme.mjs media/themes/<id>.json [--print]
//
// A spec: { "size": [1728, 1080], "fps": 60, "work": "<folder for the
// intermediates>", "font": "<a .ttf for the wipe labels>", "punch"?: false
// (no punch: for footage that a host scene punches itself, such as the promo
// video's cards), "out"?: "<result path>", "beats": [ { "id",
// "dur" (s), "hidden"?, "punch"?: false (this beat only, e.g. an intermediate that
// was punched already), "parts": [...] } ] }. A hidden beat is left out of the
// video (and the page). A beat's parts play in order, hard cuts between them:
//
//   { "src", "in", "out", "crop": [x, y, w, h], "speed"?, "fit"? }  a span of a
//       recording; the crop has the size's aspect and is scaled to it. Parts
//       without "speed" share one speed so the beat lasts "dur". "fit": <width>
//       takes a crop of any shape instead (a strip that must leave out what is
//       around it), scaled to that width and centred on black.
//   { "image", "dur" }        a still (a placeholder frame), the size's pixels
//   { "wipe": { "a", "b", "crop", "from", "to", "at", "move", "labels"?, "in"? }, "dur" }
//       two captures of the same frame (stills, or two videos of the same span,
//       played from "in" seconds), b revealed right of a divider that moves
//       from "from" to "to" (fractions of the width) between "at" and
//       "at" + "move" seconds (cubic-bezier(0.65, 0, 0.35, 1)); labels: [left, right].
//   { "callout": { "src", "at", "crop", "box": [x, y, w, h] }, "dur" }
//       the frame of "src" at "at" seconds (cropped and scaled like a src part), held
//       for "dur": the promo film's callout without its caption. The picture outside
//       the box dims a little and a rounded brand-gradient box (glowing, 5 px at
//       1080p) draws itself in around "box" (the size's pixels); no text.
//
// Beat lengths are rounded to whole frames; the printed times are the frame
// times, so they tile the video exactly.
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ffmpeg, fail, parseArgs, readJson } from "./lib.mjs";

const options = parseArgs(process.argv.slice(2), ["print"]);
const specPath = options._[0] ?? fail("usage: compose-theme.mjs media/themes/<id>.json [--print]");
const spec = readJson(specPath);
const id = basename(specPath, ".json");
const fps = spec.fps ?? 60;
const [W, H] = spec.size ?? [1728, 1080];
const work = spec.work ?? fail(`${specPath}: "work" (a folder for the intermediates) is required`);
const f = (n) => Number(n).toFixed(4);
const PUNCH = { from: 0.955, dur: 0.35 };
const punchOn = spec.punch !== false;

// Beat table in whole frames.
const beats = spec.beats.filter((b) => !b.hidden);
let frame = 0;
const table = beats.map((b) => {
  const frames = Math.round(b.dur * fps);
  if (frames < 1) fail(`beat "${b.id}": "dur" must be positive`);
  const row = { id: b.id, start: frame / fps, end: (frame + frames) / fps, frames };
  frame += frames;
  return row;
});
const total = frame / fps;
for (const r of table) console.log(`${r.id.padEnd(14)} ${f(r.start)}-${f(r.end)} (${r.frames} frames)`);
console.log(`total ${f(total)} s, ${frame} frames`);
if (options.print) process.exit(0);

mkdirSync(work, { recursive: true });
const segments = beats.map((beat, i) => composeBeat(beat, table[i]));
const list = join(work, `${id}.concat.txt`);
writeFileSync(list, segments.map((s) => `file '${s.replace(/\\/g, "/")}'`).join("\n") + "\n");
const result = spec.out ?? join(work, `${id}.mp4`);
ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", result]);
console.log(`\nwrote ${result}`);
const starts = table.map((r) => Number(r.start.toFixed(4)));
console.log(`\nnpm run encode -- ${result.replace(/\\/g, "/")} --id theme-${id} --keyframes ${starts.join(",")} --sm 960x600 --poster-at <s>`);
console.log(`\nmedia/slides.json beat times (theme "${id}", ${f(total)} s):`);
for (const r of table) console.log(`  "${r.id}": "start": ${Number(r.start.toFixed(4))}, "end": ${Number(r.end.toFixed(4))}`);

function composeBeat(beat, row) {
  const inputs = [];
  const chains = [];
  const labels = [];
  const fixed = beat.parts.reduce((sum, p) => sum + (p.src ? (p.speed ? (p.out - p.in) / p.speed : 0) : p.dur), 0);
  const free = beat.parts.filter((p) => p.src && !p.speed).reduce((sum, p) => sum + (p.out - p.in), 0);
  const shared = free ? free / (beat.dur - fixed) : 1;
  if (free && !(beat.dur - fixed > 0)) fail(`beat "${beat.id}": no time left for the parts without "speed"`);
  beat.parts.forEach((p, k) => {
    const out = `p${k}`;
    if (p.src) {
      const [x, y, w, h] = p.crop;
      if (!p.fit && Math.abs(w / h - W / H) > 0.01) fail(`beat "${beat.id}" part ${k}: the crop ${w}x${h} is not ${W}:${H}`);
      const speed = p.speed ?? shared;
      inputs.push("-i", p.src);
      const fw = p.fit ? Math.min(W, 2 * Math.round(p.fit / 2)) : W, fh = p.fit ? Math.min(H, 2 * Math.round(fw * h / w / 2)) : H;
      const size = p.fit ? `scale=${fw}:${fh}:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black` : `scale=${W}:${H}:flags=lanczos`;
      chains.push(`[${countInputs(inputs) - 1}:v]trim=start=${f(p.in)}:end=${f(p.out)},setpts=(PTS-STARTPTS)/${f(speed)},fps=${fps},crop=${w}:${h}:${x}:${y},${size},setsar=1,format=yuv420p[${out}]`);
    } else if (p.image) {
      inputs.push("-loop", "1", "-framerate", String(fps), "-t", f(p.dur), "-i", p.image);
      chains.push(`[${countInputs(inputs) - 1}:v]scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv420p[${out}]`);
    } else if (p.callout) {
      chains.push(callout(p.callout, p.dur, inputs, out));
    } else if (p.wipe) {
      chains.push(wipe(p.wipe, p.dur, inputs, out));
    } else fail(`beat "${beat.id}" part ${k}: needs "src", "image", "callout" or "wipe"`);
    labels.push(`[${out}]`);
  });
  // Hard cuts between the parts; exactly the beat's frames (the last frame held if a part runs short).
  const body = labels.length > 1 ? `${labels.join("")}concat=n=${labels.length}:v=1:a=0,` : `${labels[0]}null,`;
  // The punch: the picture padded so that zoom 1 shows it at 0.955 of the frame, zoomed to 1:1 over 0.35 s.
  const PW = 2 * Math.round(W / PUNCH.from / 2), PH = 2 * Math.round(H / PUNCH.from / 2);
  const zMax = PW / W;
  const p = `min(on/${fps}/${PUNCH.dur},1)`;
  const z = `1+${f(zMax - 1)}*(1-pow(2,-10*${p}))`;
  chains.push(`${body}tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${row.frames},setpts=PTS-STARTPTS,` +
    ((beat.punch ?? punchOn) !== false ? `pad=${PW}:${PH}:(ow-iw)/2:(oh-ih)/2:black,zoompan=z='${z}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=1:s=${W}x${H}:fps=${fps},` : "") +
    `trim=end_frame=${row.frames},format=yuv420p[v]`);
  const graph = join(work, `${id}-${beat.id}.filter.txt`);
  writeFileSync(graph, chains.join(";\n"));
  const out = join(work, `${id}-${beat.id}.mp4`);
  ffmpeg([...inputs, "-/filter_complex", graph, "-map", "[v]", "-an", "-c:v", "libx264", "-preset", "fast", "-qp", "4", "-r", String(fps), out]);
  console.log(`wrote ${out}`);
  return out;
}

/** Two captures of one frame and a moving divider (4 px brand gradient, 24 px magenta glow). */
function wipe(w, dur, inputs, out) {
  const [cx, cy, cw, ch] = w.crop;
  const video = (path) => /.(mp4|mkv|webm|mov)$/i.test(path);
  for (const src of [w.a, w.b]) inputs.push(...(video(src) ? [] : ["-loop", "1", "-framerate", String(fps), "-t", f(dur)]), "-i", src);
  const b = countInputs(inputs) - 1, a = b - 1;
  // A video is cut to the beat's span from "in" and resampled to the beat's rate; a still loops.
  const span = (src) => (video(src) ? `trim=start=${f(w.in ?? 0)}:duration=${f(dur)},setpts=PTS-STARTPTS,fps=${fps},` : "");
  // Divider position in px: from -> to with cubic-bezier(0.65, 0, 0.35, 1) (approximated by easeInOutCubic).
  const q = `clip((t-${f(w.at)})/${f(w.move)},0,1)`;
  const e = `if(lt(${q},0.5),4*pow(${q},3),1-pow(-2*${q}+2,3)/2)`;
  const X = `(${f(W * w.from)}+(${f(W * (w.to - w.from))})*${e})`;
  const G = 32; // half the divider image's width
  const stops = [[0, [252, 196, 2]], [0.2, [251, 90, 53]], [0.45, [250, 10, 168]], [0.72, [122, 10, 250]], [1, [16, 168, 252]]];
  const channel = (c) => {
    let expr = `${stops.at(-1)[1][c]}`;
    for (let i = stops.length - 2; i >= 0; i--) {
      const [y0, c0] = stops[i];
      const [y1, c1] = stops[i + 1];
      expr = `if(lt(Y/H,${y1}),${c0[c]}+(${c1[c] - c0[c]})*(Y/H-${y0})/${f(y1 - y0)},${expr})`;
    }
    return expr;
  };
  const core = `lt(abs(X-${G}),2)`;
  const glowA = `255*0.55*exp(-pow(X-${G},2)/(2*64))`;
  const lines = [
    `[${a}:v]${span(w.a)}crop=${cw}:${ch}:${cx}:${cy},scale=${W}:${H}:flags=lanczos,setsar=1,format=rgba[wa]`,
    `[${b}:v]${span(w.b)}crop=${cw}:${ch}:${cx}:${cy},scale=${W}:${H}:flags=lanczos,setsar=1,format=rgba,pad=${2 * W}:${H}:0:0:black@0[wbp]`,
    // b from the divider on: the crop window follows the divider, so b's pixels stay where they are.
    `[wbp]crop=${W}:${H}:x='${X}':y=0[wb]`,
    `[wa][wb]overlay=x='${X}':y=0:eval=frame[w1]`,
    `color=c=black@0:s=${2 * G}x${H}:r=${fps}:d=${f(dur)},format=rgba,geq=r='if(${core},${channel(0)},250)':g='if(${core},${channel(1)},10)':b='if(${core},${channel(2)},168)':a='if(${core},255,${glowA})'[dv]`,
    `[w1][dv]overlay=x='${X}-${G}':y=0:eval=frame[w2]`,
  ];
  let last = "w2";
  if (w.labels && spec.font) {
    const font = spec.font.replace(/\\/g, "/").replace(/:/g, "\\:");
    const text = (s) => s.toUpperCase().replace(/[\\':]/g, (c) => `\\${c}`);
    const size = Math.round(W * 0.0125 * 1.6);
    const m = Math.round(W * 0.022);
    const style = `fontfile='${font}':fontsize=${size}:fontcolor=0xff9ad6:box=1:boxcolor=0x09080d@0.8:boxborderw=${Math.round(size * 0.6)}`;
    lines.push(`[w2]drawtext=${style}:text='${text(w.labels[0])}':x=${m}:y=${m},drawtext=${style}:text='${text(w.labels[1])}':x=w-tw-${m}:y=${m}[w3]`);
    last = "w3";
  }
  lines.push(`[${last}]format=yuv420p[${out}]`);
  return lines.join(";\n");
}

/** A held frame with the promo callout box drawn in around one area (see the header); no caption. */
function callout(c, dur, inputs, out) {
  const [x, y, w, h] = c.box;
  const [cx0, cy0, cw, ch] = c.crop;
  const frames = Math.round(dur * fps);
  inputs.push("-i", c.src);
  const src = countInputs(inputs) - 1;
  const k = H / 1080; // the film's callout is drawn at 1080p
  const R = 20 * k, half = 2.5 * k, sigma = 7 * k;
  const bx = x + w / 2, by = y + h / 2;
  // Signed distance to the rounded rectangle (negative inside).
  const qx = `(abs(X-${f(bx)})-${f(w / 2 - R)})`, qy = `(abs(Y-${f(by)})-${f(h / 2 - R)})`;
  const d = `(hypot(max(${qx},0),max(${qy},0))+min(max(${qx},${qy}),0)-${f(R)})`;
  // The film's gradient (#ffd23a #ff7a5c #ff3cc0 #9a46ff #45c0ff) across the box, left to right.
  const stops = [[0, [255, 210, 58]], [0.2, [255, 122, 92]], [0.45, [255, 60, 192]], [0.72, [154, 70, 255]], [1, [69, 192, 255]]];
  const u = `clip((X-${f(x)})/${f(w)},0,1)`;
  const channel = (ci) => {
    let expr = `${stops.at(-1)[1][ci]}`;
    for (let i = stops.length - 2; i >= 0; i--) {
      const [a0, c0] = stops[i], [a1, c1] = stops[i + 1];
      expr = `if(lt(${u},${a1}),${c0[ci]}+(${c1[ci] - c0[ci]})*(${u}-${a0})/${f(a1 - a0)},${expr})`;
    }
    return expr;
  };
  const alpha = `255*max(clip(1-(abs(${d})-${f(half)}),0,1),0.55*exp(-pow(abs(${d})-${f(half)},2)/(2*${f(sigma * sigma)})))`;
  // Draw-in order: the angle around the box's centre, clockwise from its top-left corner.
  const a0 = Math.atan2(-h / 2, -w / 2);
  const order = `255*mod(atan2(Y-${f(by)},X-${f(bx)})-(${f(a0)})+4*PI,2*PI)/(2*PI)`;
  // outExpo over 0.12-0.85 s, as in the film.
  const P = `if(lte(T,0.12),0,if(gte(T,0.85),1,1-pow(2,-10*(T-0.12)/0.73)))`;
  const dimA = `if(lte(${d},0),0,128)`;
  const one = `s=${W}x${H}:r=${fps}:d=${f(1 / fps)}`;
  return [
    `[${src}:v]trim=start=${f(c.at)}:duration=${f(2 / fps)},setpts=PTS-STARTPTS,crop=${cw}:${ch}:${cx0}:${cy0},scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv444p,trim=end_frame=1,loop=loop=${frames - 1}:size=1:start=0,setpts=N/${fps}/TB[${out}s]`,
    // The dim: a still layer faded in over 0.4 s.
    `color=c=black:${one},format=rgba,geq=r=6:g=4:b=12:a='${dimA}',loop=loop=${frames - 1}:size=1:start=0,setpts=N/${fps}/TB,fade=t=in:st=0:d=0.4:alpha=1[${out}d]`,
    // The box: gradient colour and stroke alpha (computed once), its alpha revealed in draw-in order.
    `color=c=black:${one},format=rgba,geq=r='${channel(0)}':g='${channel(1)}':b='${channel(2)}':a='${alpha}',loop=loop=${frames - 1}:size=1:start=0,setpts=N/${fps}/TB,split[${out}c][${out}ca]`,
    `[${out}ca]alphaextract[${out}sa]`,
    `color=c=black:${one},format=gray,geq=lum='${order}',loop=loop=${frames - 1}:size=1:start=0,setpts=N/${fps}/TB[${out}o]`,
    `[${out}sa][${out}o]blend=all_expr='if(lte(B,255*(${P})),A,0)'[${out}m]`,
    `[${out}c][${out}m]alphamerge[${out}b]`,
    `[${out}s][${out}d]overlay=format=auto[${out}s1]`,
    `[${out}s1][${out}b]overlay=format=auto,format=yuv420p[${out}]`,
  ].join(";\n");
}

function countInputs(args) {
  return args.filter((a) => a === "-i").length;
}

