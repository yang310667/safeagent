#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

function printUsage() {
  console.log(
    'Usage: node .agents/skills/studylab-ai/scripts/extract-pdf.mjs <input.pdf> [output-source-index.json]',
  );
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

const HISTORICAL_CTX = /(?:制定|沿革|歷次修正|修正發布|首次公布|出版年|編印|修法歷程|更名為|修正公布|總統公布|施行日)/;
const APPLICABLE_CTX = /(?:尚未生效|尚未施行|自\s*\d{2,4}\s*年.*施行|施行\s*[:：]?|新舊法|考試指定版本|指定版本)/;
const SUBSTANTIVE_REGEX =
  /(?:\d+(?:\.\d+)?\s*(?:hr|小時)\s*\/\s*\d+\s*年|每\s*\d+\s*年|滿\s*\d+\s*年|保存\s*\d+\s*年|\d+(?:\.\d+)?\s*(?:公尺|公分|毫米|小時|分鐘|天|歲|%|％|ppm|dB|公斤|人|萬元|元)|(?<!月\s*)\d+\s*日)/g;
const YEAR_DATE_REGEX =
  /(?:(?:民國\s*)?\d{2,4}\s*年(?:\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*日)?)?|(?:19|20)\d{2}\s*[-/.年](?:\s*\d{1,2}\s*[-/.月](?:\s*\d{1,2}\s*日?)?)?)/g;

async function loadPdfJs() {
  const candidate = path.resolve(process.cwd(), 'node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  return import(pathToFileURL(candidate).href);
}

function classifyLineNumbers(line) {
  const substantive = [];
  const applicableDates = [];
  const historicalDates = [];
  const strippedCalendar = line.replace(/\d{1,2}\s*月\s*\d{1,2}\s*日/g, '');

  for (const token of strippedCalendar.match(SUBSTANTIVE_REGEX) ?? []) {
    if (/(?:hr|小時)\s*\/\s*\d+\s*年/.test(token)) {
      substantive.push(token);
      continue;
    }
    if (HISTORICAL_CTX.test(line)) historicalDates.push(token);
    else if (APPLICABLE_CTX.test(line)) applicableDates.push(token);
    else substantive.push(token);
  }
  for (const token of line.match(YEAR_DATE_REGEX) ?? []) {
    if (/^(?:每|滿|保存)/.test(token) || /\//.test(token)) continue;
    if (APPLICABLE_CTX.test(line)) applicableDates.push(token);
    else historicalDates.push(token);
  }
  return { substantive, applicableDates, historicalDates };
}

async function main() {
  const bytes = await fs.readFile(inputPdfPath);
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;

  const pages = [];
  const unreadablePages = [];
  const substantiveNumbers = new Set();
  const applicableDates = new Set();
  const historicalDatesFiltered = new Set();

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const lines = [];
    let currentLine = '';
    let lastY = null;

    for (const item of content.items) {
      if (!('str' in item)) continue;
      const y = Array.isArray(item.transform) ? Number(item.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = item.str;
      } else {
        currentLine += (currentLine && item.str && !currentLine.endsWith(' ') ? ' ' : '') + item.str;
      }
      if (y !== null) lastY = y;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());

    const text = lines.join('\n').trim();
    const readable = text.replace(/\s+/g, '').length >= 15;
    if (!readable) {
      unreadablePages.push(p);
    } else {
      for (const l of lines) {
        const classified = classifyLineNumbers(l);
        classified.substantive.forEach((v) => substantiveNumbers.add(v));
        classified.applicableDates.forEach((v) => applicableDates.add(v));
        classified.historicalDates.forEach((v) => historicalDatesFiltered.add(v));
      }
    }

    pages.push({
      page: p,
      readable,
      charCount: text.length,
      text: readable ? text : `[警告：第 ${p} 頁未擷取到可讀文字，疑似掃描圖片]`,
    });
  }

  const index = {
    sourceFileName: path.basename(inputPdfPath),
    extractedAt: new Date().toISOString(),
    totalPages: doc.numPages,
    readablePagesCount: doc.numPages - unreadablePages.length,
    unreadablePages,
    dateDiscrimination: {
      substantiveExamNumbers: Array.from(substantiveNumbers),
      legalApplicabilityDates: Array.from(applicableDates),
      historicalBackgroundDatesFiltered: Array.from(historicalDatesFiltered),
    },
    pages,
  };

  await fs.mkdir(path.dirname(outputJsonPath), { recursive: true });
  await fs.writeFile(outputJsonPath, JSON.stringify(index, null, 2), 'utf8');
  console.log(
    JSON.stringify(
      {
        status: 'ok',
        sourceFileName: index.sourceFileName,
        totalPages: index.totalPages,
        readablePagesCount: index.readablePagesCount,
        unreadablePages: index.unreadablePages,
        substantiveNumbersCount: index.dateDiscrimination.substantiveExamNumbers.length,
        historicalDatesFilteredCount: index.dateDiscrimination.historicalBackgroundDatesFiltered.length,
        outputJsonPath,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error('Failed to extract PDF:', err);
  process.exit(1);
});
