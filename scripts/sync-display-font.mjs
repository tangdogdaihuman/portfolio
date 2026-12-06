import { randomUUID } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import fontkit from "next/dist/compiled/@next/font/dist/fontkit/index.js";

const fontPath = new URL("../app/fonts/noto-serif-sc-display.woff2", import.meta.url);
const coveragePath = new URL("../app/fonts/noto-serif-sc-display.json", import.meta.url);
const isHan = (character) => /\p{Script=Han}/u.test(character);

function readGlyphs(bytes) {
  // Reuse the parser Next uses for next/font/local. This script runs only during maintenance.
  const parseFont = fontkit.default?.default ?? fontkit.default;
  const font = parseFont(bytes);
  return font.characterSet
    .filter((codePoint) => font.hasGlyphForCodePoint(codePoint))
    .sort((a, b) => a - b)
    .map((codePoint) => String.fromCodePoint(codePoint));
}

async function get(url, userAgent) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15000),
    headers: { "User-Agent": userAgent },
  });
  if (!response.ok) throw new Error(`Font download failed with HTTP ${response.status}`);
  return response;
}

async function replaceFile(path, content) {
  const pending = new URL(`.${randomUUID()}.tmp`, path);
  await writeFile(pending, content, { flag: "wx" });
  await rename(pending, path);
}

const args = process.argv.slice(2);
const check = args.length === 1 && args[0] === "--check";
const existingGlyphs = readGlyphs(await readFile(fontPath));
const requestedGlyphs = new Set([...existingGlyphs, ...[...args.join("")].filter(isHan)]);
let glyphs = existingGlyphs;
let updatedFont;

if (!check && requestedGlyphs.size > existingGlyphs.length) {
  const cssUrl = new URL("https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400..800&display=swap");
  cssUrl.searchParams.set("text", [...requestedGlyphs].join(""));
  const userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const css = await (await get(cssUrl, userAgent)).text();
  const src = css.match(/url\((https:\/\/fonts\.gstatic\.com\/[^\s)]+)\)\s+format\(['"]woff2['"]\)/)?.[1];
  if (!src || !/font-weight:\s*400 800;/.test(css)) throw new Error("Expected a variable WOFF2 font");

  updatedFont = Buffer.from(await (await get(src, userAgent)).arrayBuffer());
  glyphs = readGlyphs(updatedFont);
  const missing = [...requestedGlyphs].filter((character) => !glyphs.includes(character));
  if (missing.length) throw new Error(`Font has no glyphs for: ${missing.join("")}`);
}

const coverage = JSON.stringify(glyphs.filter(isHan).join(""));
if (check) {
  const manifest = await readFile(coveragePath, "utf8");
  if (coverage !== manifest.trim()) throw new Error("Display font coverage is out of date. Run npm run fonts:display.");
} else {
  // An expanded font remains compatible with the old coverage if manifest writing needs a retry.
  if (updatedFont) await replaceFile(fontPath, updatedFont);
  await replaceFile(coveragePath, `${coverage}\n`);
}

console.log(`Display font coverage ${check ? "verified" : "updated"} (${glyphs.filter(isHan).length} Han characters)`);
