#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

function printUsage() {
  console.log('Usage: node .agents/skills/studylab-ai/scripts/extract-pdf.mjs <input.pdf> [output-source-index.json]');
}

const args = process.argv.slice(2);
if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  printUsage();
  process.exit(0);
}

const inputPdfPath = path.resolve(args[0]);
const outputJsonPath = path.resolve(
  args[1] || path.join(process.cwd(), 'studylab-ai/workspace/source-index.json'),
);

async function loadPdfJs() {
  const candidate = path.resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  const mod = await import(pathToFileURL(candidate).href);
  return mod;
}

const HEADING_REGEX =
  /^(?:第\s*[一二三四五六七八九十\d]+\s*[篇編章節條單元款].*|【[^】]{2,48}】|[壹貳參肆伍陸柒捌玖拾一二三四五六七八九十]+、.{2,48}|#{1,3}\s+.+)$/;

const NUMBER_RULE_REGEX =
  /(第\s*\d+(?:\s*之\s*\d+)?\s*條(?:\s*之\s*\d+)?|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|日|天|小時|分鐘|秒|年|歲|%|％|ppm|dB|分貝|元|萬|人|公斤|kg))/g;

async function main() {
  const fileExists = await fs
    .access(inputPdfPath)
    .then(() => true)
    .catch(() => false);

  if (!fileExists) {
    console.error(`找不到 PDF 檔案：${inputPdfPath}`);
    process.exit(1);
  }

  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await fs.readFile(inputPdfPath));
  const loadingTask = pdfjs.getDocument({ data, useSystemFonts: true });
  const pdf = await loadingTask.promise;

  const pages = [];
  const unreadablePages = [];
  const detectedHeadings = [];
  const numericCandidates = new Set();

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const lines = [];
    let currentLine = '';
    let lastY = null;

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = String(item.str || '');
      const y = Array.isArray(item.transform) && typeof item.transform[5] === 'number'
        ? item.transform[5]
        : null;

      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4 && currentLine.trim()) {
        lines.push(currentLine.trim());
        currentLine = '';
      }

      if (str) {
        currentLine += currentLine && /^[A-Za-z0-9]/.test(str) && /[A-Za-z0-9]$/.test(currentLine)
          ? ` ${str}`
          : str;
      }

      if ('hasEOL' in item && item.hasEOL && currentLine.trim()) {
        lines.push(currentLine.trim());
        currentLine = '';
      }
      if (y !== null) lastY = y;
    }

    if (currentLine.trim()) lines.push(currentLine.trim());

    const text = lines.join('\n').trim();
    const charCount = text.replace(/\s+/g, '').length;
    const isLikelyScannedOrEmpty = charCount < 15;

    if (isLikelyScannedOrEmpty) {
      unreadablePages.push(pageNumber);
    }

    for (const line of lines) {
      if (HEADING_REGEX.test(line) && line.length <= 72) {
        detectedHeadings.push({ pageNumber, heading: line });
      }
      const matches = line.match(NUMBER_RULE_REGEX) ?? [];
      for (const m of matches) {
        if (numericCandidates.size < 80) {
          numericCandidates.add(m.trim());
        }
      }
    }

    pages.push({
      pdfPageNumber: pageNumber,
      charCount,
      likelyScannedOrEmpty: isLikelyScannedOrEmpty,
      lineCount: lines.length,
      text,
    });
  }

  const indexPayload = {
    sourceFileName: path.basename(inputPdfPath),
    extractedAt: new Date().toISOString(),
    totalPages: pdf.numPages,
    readablePagesCount: pdf.numPages - unreadablePages.length,
    unreadableOrScannedPages: unreadablePages,
    detectedHeadings: detectedHeadings.slice(0, 120),
    numericRuleCandidates: Array.from(numericCandidates),
    pages,
  };

  await fs.mkdir(path.dirname(outputJsonPath), { recursive: true });
  await fs.writeFile(outputJsonPath, JSON.stringify(indexPayload, null, 2), 'utf8');
  console.log(
    JSON.stringify({
      ok: true,
      outputJsonPath,
      totalPages: indexPayload.totalPages,
      readablePagesCount: indexPayload.readablePagesCount,
      unreadableOrScannedPages: indexPayload.unreadableOrScannedPages,
      headingsCount: indexPayload.detectedHeadings.length,
    }),
  );
}

main().catch((err) => {
  console.error('PDF 解析失敗：', err);
  process.exit(1);
});
