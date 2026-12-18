// Run node herdr/art/make-banner.mjs to regenerate docs/banner.gif.
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { colors, left, right, working, downbeat } from "./make-art.mjs";

const palette = { ...colors, E: "#ebe4d1" };
const inks = Object.keys(palette);
const scale = 3;
const width = 320 * scale;
const height = 80 * scale;

// Each row uses the low five bits, most significant pixel first.
const font = {
  h: [16, 16, 30, 17, 17, 17, 17],
  e: [0, 0, 14, 17, 31, 16, 15],
  r: [0, 0, 23, 24, 16, 16, 16],
  c: [0, 0, 15, 16, 16, 16, 15],
  s: [0, 0, 15, 16, 14, 1, 30],
  t: [8, 8, 30, 8, 8, 9, 6],
  a: [0, 0, 14, 1, 15, 17, 15],
};

function frame(t) {
  const canvas = Buffer.alloc(width * height);
  function rect(x, y, w, h, ink) {
    const color = inks.indexOf(ink);
    if (color < 0) throw new Error("Unknown ink " + ink);
    const start = (y * width + x) * scale;
    for (let j = 0; j < scale * h; j++) {
      const offset = start + j * width;
      canvas.fill(color, offset, offset + scale * w);
    }
  }

  function stamp(rows, x, y, size, flip = false) {
    rows.forEach((row, i) => {
      for (let j = 0; j < row.length; j++) {
        const col = flip ? row.length - 1 - j : j;
        if (row[col] !== ".") rect(x + size * j, y + size * i, size, size, row[col]);
      }
    });
  }

  // Spotlight and mirrored curtains with gold ties.
  for (let y = 0; y < 70; y++) {
    const radius = 24 + Math.floor(y * 0.55);
    rect(160 - radius, y, 2 * radius, 1, "C");
    const w = Math.max(12, Math.floor(62 * (1 - Math.sqrt(y / 54))), Math.floor(10 + (y - 47) * 0.34));
    for (let x = 0; x < w; x++) {
      let ink = "VVRRRRrRVV"[Math.floor(x * 20 / w) % 10];
      if (x >= w - 2) ink = x === w - 1 ? "G" : "g";
      if (y >= 45 && y < 49) ink = y === 45 ? "Y" : "G";
      rect(x, y, 1, 1, ink);
      rect(319 - x, y, 1, 1, ink);
    }
  }
  rect(0, 70, 320, 2, "B");
  rect(0, 72, 320, 5, "C");
  rect(0, 77, 320, 1, "g");
  for (let x = 4; x < 320; x += 12) rect(x, 74, 2, 1, "G");

  // Crop the stage scenery away from each group of musicians.
  for (const [i, side] of [left, right].entries()) {
    const rows = side.slice(5, 17).map(row => row.slice(3));
    rows[11] = rows[11].replaceAll("B", ".");
    rows[0] = rows[0].slice(0, 6).padEnd(19, ".");
    rows[1] = rows[1].slice(0, 12).padEnd(19, ".");
    stamp(rows, i ? 215 : 29, 26, 4, i === 1);
  }
  rect(131, 72, 58, 5, "o");
  rect(131, 72, 58, 2, "G");
  rect(133, 72, 54, 1, "Y");
  stamp(t % 8 < 4 ? working : downbeat, 136, 24, 3);

  [..."herchestra"].forEach((letter, i) => {
    font[letter].forEach((row, y) => {
      for (let j = 0; j < 5; j++) {
        if (!(row & (16 >> j))) continue;
        const x = 101 + i * 12 + 2 * j;
        rect(x + 1, 8 + y * 2, 2, 2, "B");
        rect(x, 7 + y * 2, 2, 2, "E");
      }
    });
  });

  for (const [x, y, phase] of [[75, 11, 0], [116, 45, 6], [191, 40, 1], [231, 11, 10]]) {
    const q = (t + phase) % 16;
    const ink = q === 0 || q === 15 ? "C" : q < 3 || q > 12 ? "g" : "G";
    const note = ["..###", "..#.#", "..#..", "###..", "##..."].map(row => row.replaceAll("#", ink));
    stamp(note, x + Math.round(2 * Math.sin(q * Math.PI / 8)), y + 7 - q, 2);
  }
  const stars = [[49, 17, 0], [96, 30, 5], [124, 31, 1], [204, 25, 5], [223, 28, 0], [270, 17, 4]];
  for (const [x, y, phase] of stars) {
    const k = (t + phase) % 8 < 4 ? 1 : 2;
    rect(x - k, y, 2 * k + 1, 1, "G");
    rect(x, y - k, 1, 2 * k + 1, "G");
    rect(x, y, 1, 1, "Y");
  }
  return canvas;
}

// GIF LZW with 5-bit palette indices, clear code 32 and end code 33.
function lzw(data) {
  const bytes = [];
  const dict = new Map();
  let bits = 0, count = 0, size = 6, next = 34;
  function send(code) {
    bits |= code << count;
    count += size;
    while (count >= 8) {
      bytes.push(bits & 255);
      bits >>>= 8;
      count -= 8;
    }
    // The decoder adds the previous entry after reading this code.
    if (next === (1 << size) && size < 12) size++;
  }
  send(32);
  let prefix = data[0];
  for (let i = 1; i < data.length; i++) {
    const key = prefix * 32 + data[i];
    if (dict.has(key)) {
      prefix = dict.get(key);
      continue;
    }
    send(prefix);
    if (next === 4096) {
      send(32);
      size = 6;
      next = 34;
      dict.clear();
    } else {
      dict.set(key, next++);
    }
    prefix = data[i];
  }
  send(prefix);
  send(33);
  if (count) bytes.push(bits);
  return bytes;
}

export function renderBanner() {
  const dimensions = [width & 255, width >> 8, height & 255, height >> 8];
  const out = [...Buffer.from("GIF89a"), ...dimensions, 0xf4, 0, 0];
  if (inks.length > 32) throw new Error("Banner palette exceeds 32 colors");
  for (let i = 0; i < 32; i++) {
    const color = palette[inks[i]] ?? "#000000";
    out.push(...Buffer.from(color.slice(1), "hex"));
  }
  // Loop forever, displaying each full frame for 12 hundredths of a second.
  out.push(0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0"), 3, 1, 0, 0, 0);
  for (let t = 0; t < 16; t++) {
    out.push(0x21, 0xf9, 4, 4, 12, 0, 0, 0);
    out.push(0x2c, 0, 0, 0, 0, ...dimensions, 0, 5);
    const data = lzw(frame(t));
    for (let k = 0; k < data.length; k += 255) {
      const block = data.slice(k, k + 255);
      out.push(block.length, ...block);
    }
    out.push(0);
  }
  out.push(0x3b);
  return Buffer.from(out);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  writeFileSync(new URL("../../docs/banner.gif", import.meta.url), renderBanner());
}
