import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const SCOPED_TSX_FILES = [
  '../src/pages/settings/SettingsPage.tsx',
  '../src/components/tasks/SubmissionsGradingModal.tsx',
  '../src/pages/courses/CourseDetails.tsx',
  '../src/pages/courses/components/CourseMaterialsTab.tsx',
  '../src/pages/courses/components/CourseUploadModal.tsx',
  '../src/pages/courses/components/CourseOverviewTab.tsx',
  '../src/pages/courses/components/CourseRosterTab.tsx',
  '../src/pages/tasks/TasksList.tsx',
  '../src/pages/tasks/components/TasksFilterBar.tsx',
  '../src/pages/tasks/components/TasksTable.tsx',
  '../src/pages/tasks/components/TasksCards.tsx',
  '../src/pages/tasks/components/TasksKpiStats.tsx',
];

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF]/;
const PHYSICAL_TW_RE =
  /(?<![\w-])(?:(?:sm|md|lg|xl|2xl|hover|focus|rtl|ltr):)?-?(?:ml|mr|pl|pr|left|right|text-left|text-right|border-l|border-r|rounded-l|rounded-r)(?=-|\b)/g;
const LOCALELESS_DATE_RE =
  /\.toLocale(?:String|DateString|TimeString)\(\s*\)/g;
const IS_RTL_COPY_TERNARY_RE =
  /\bisRTL\s*\?\s*(?:["'`][\s\S]*?["'`])\s*:\s*(?:["'`][\s\S]*?["'`])/g;
const T_CALL_KEY_RE =
  /(?:\bt|tRef\.current)\(\s*['"]([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)['"]/g;

function resolveDotPath(dict, keyPath) {
  const parts = keyPath.split('.');
  let current = dict;
  for (const part of parts) {
    if (current == null || typeof current !== 'object' || !(part in current)) {
      return undefined;
    }
    current = current[part];
  }
  return current;
}

function collectMatchesWithLines(source, regex) {
  const findings = [];
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const re = new RegExp(regex.source, regex.flags);
    let m;
    while ((m = re.exec(line)) !== null) {
      findings.push(`L${i + 1}: ${m[0]}`);
      if (!re.global) break;
    }
  }
  return findings;
}

async function readScopedFiles() {
  return Promise.all(
    SCOPED_TSX_FILES.map(async (relPath) => {
      const absPath = fileURLToPath(new URL(relPath, import.meta.url));
      const source = await readFile(absPath, 'utf8');
      return { relPath, source };
    })
  );
}

describe('WP5-T8b — RTL, Logical Tailwind, Locale-Aware Dates & Hardcoded Arabic Hygiene', () => {
  it('1. Zero raw Arabic script ([\\u0600-\\u06FF]) in all 12 scoped TSX files', async () => {
    const files = await readScopedFiles();
    const violations = [];
    for (const { relPath, source } of files) {
      const lines = source.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (ARABIC_SCRIPT_RE.test(line)) {
          violations.push(`${relPath}:L${idx + 1}: ${line.trim()}`);
        }
      });
    }
    assert.deepEqual(
      violations,
      [],
      `Found raw Arabic script in scoped TSX files:\n${violations.join('\n')}`
    );
  });

  it('2. Zero physical Tailwind directional utilities in all 12 scoped TSX files', async () => {
    const files = await readScopedFiles();
    const violations = [];
    for (const { relPath, source } of files) {
      const matches = collectMatchesWithLines(source, PHYSICAL_TW_RE);
      for (const hit of matches) {
        violations.push(`${relPath}:${hit}`);
      }
    }
    assert.deepEqual(
      violations,
      [],
      `Found physical Tailwind directional utilities:\n${violations.join('\n')}`
    );
  });

  it('3. Zero locale-less .toLocaleString() / .toLocaleDateString() / .toLocaleTimeString() calls', async () => {
    const files = await readScopedFiles();
    const violations = [];
    for (const { relPath, source } of files) {
      const matches = collectMatchesWithLines(source, LOCALELESS_DATE_RE);
      for (const hit of matches) {
        violations.push(`${relPath}:${hit}`);
      }
    }
    assert.deepEqual(
      violations,
      [],
      `Found locale-less date/time formatting calls:\n${violations.join('\n')}`
    );
  });

  it('4. Zero inline isRTL string copy ternaries in all 12 scoped TSX files', async () => {
    const files = await readScopedFiles();
    const violations = [];
    for (const { relPath, source } of files) {
      const re = new RegExp(IS_RTL_COPY_TERNARY_RE.source, IS_RTL_COPY_TERNARY_RE.flags);
      let m;
      while ((m = re.exec(source)) !== null) {
        const lineNum = source.slice(0, m.index).split(/\r?\n/).length;
        const snippet = m[0].replace(/\s+/g, ' ').slice(0, 120);
        violations.push(`${relPath}:L${lineNum}: ${snippet}`);
      }
    }
    assert.deepEqual(
      violations,
      [],
      `Found inline isRTL string copy ternaries:\n${violations.join('\n')}`
    );
  });

  it('5. 100% key parity and non-empty values in en.json and ar.json for every t(...) key in the 12 scoped TSX files', async () => {
    const [files, enRaw, arRaw] = await Promise.all([
      readScopedFiles(),
      readFile(fileURLToPath(new URL('../src/i18n/en.json', import.meta.url)), 'utf8'),
      readFile(fileURLToPath(new URL('../src/i18n/ar.json', import.meta.url)), 'utf8'),
    ]);

    const en = JSON.parse(enRaw);
    const ar = JSON.parse(arRaw);

    const usedKeys = new Map();
    for (const { relPath, source } of files) {
      const re = new RegExp(T_CALL_KEY_RE.source, T_CALL_KEY_RE.flags);
      let m;
      while ((m = re.exec(source)) !== null) {
        const key = m[1];
        if (!usedKeys.has(key)) usedKeys.set(key, []);
        usedKeys.get(key).push(relPath);
      }
    }

    assert.ok(usedKeys.size > 0, 'Expected to extract translation keys from scoped TSX files');

    const missingOrEmpty = [];
    for (const [key, refs] of [...usedKeys.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const enVal = resolveDotPath(en, key);
      const arVal = resolveDotPath(ar, key);
      if (typeof enVal !== 'string' || enVal.trim().length === 0) {
        missingOrEmpty.push(`en.json missing/empty "${key}" (used in ${[...new Set(refs)].join(', ')})`);
      }
      if (typeof arVal !== 'string' || arVal.trim().length === 0) {
        missingOrEmpty.push(`ar.json missing/empty "${key}" (used in ${[...new Set(refs)].join(', ')})`);
      }
    }

    assert.deepEqual(
      missingOrEmpty,
      [],
      `Translation dictionary parity/completeness failures:\n${missingOrEmpty.join('\n')}`
    );
  });
});
