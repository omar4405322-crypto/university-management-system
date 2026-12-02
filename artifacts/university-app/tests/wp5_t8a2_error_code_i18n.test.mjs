import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const SERVER_ERROR_FILES = [
  '../../api-server/src/services/task/taskGrading.service.ts',
  '../../api-server/src/services/task/taskMutations.service.ts',
  '../../api-server/src/services/task/taskScope.service.ts',
  '../../api-server/src/services/taskSubmissions.service.ts',
  '../../api-server/src/middleware/taskSubmissionUpload.middleware.ts',
  '../../api-server/src/utils/taskSubmissionUrl.utils.ts',
  '../../api-server/src/controllers/task.controller.ts',
  '../../api-server/src/services/submissionIntegrity.service.ts',
  '../../api-server/src/controllers/submissionSimilarity.controller.ts',
  '../../api-server/src/services/submissionSimilarity.service.ts',
  '../../api-server/src/utils/appError.ts',
];

const CODE_LITERAL_RE = /(['"`])((?:TASK|UPLOAD|INTEGRITY|SIMILARITY)_[A-Z0-9_]+|DUPLICATE_SUBMISSION)\1/g;
const ARABIC_LETTER_RE = /[\u0600-\u06FF]/;

async function collectServerErrorCodes() {
  const codes = new Set();
  for (const relPath of SERVER_ERROR_FILES) {
    const absPath = fileURLToPath(new URL(relPath, import.meta.url));
    const source = await readFile(absPath, 'utf8');
    for (const match of source.matchAll(CODE_LITERAL_RE)) {
      codes.add(match[2]);
    }
  }
  return [...codes].sort();
}

async function loadDictionaries() {
  const [enRaw, arRaw] = await Promise.all([
    readFile(fileURLToPath(new URL('../src/i18n/en.json', import.meta.url)), 'utf8'),
    readFile(fileURLToPath(new URL('../src/i18n/ar.json', import.meta.url)), 'utf8'),
  ]);
  return {
    en: JSON.parse(enRaw),
    ar: JSON.parse(arRaw),
  };
}

function makeTranslator(dict) {
  return (key, defaultValue) => {
    const parts = key.split('.');
    let cur = dict;
    for (const part of parts) {
      if (cur && typeof cur === 'object' && part in cur) {
        cur = cur[part];
      } else {
        cur = undefined;
        break;
      }
    }
    if (typeof cur === 'string') return cur;
    if (typeof defaultValue === 'string') return defaultValue;
    return key;
  };
}

describe('WP5-T8a-2: Error Code i18n Dictionary & Pure Helper Contract', () => {
  it('1. Every TASK_*, UPLOAD_*, INTEGRITY_*, SIMILARITY_* code and DUPLICATE_SUBMISSION has non-empty en/ar errors.codes entries with identical key sets', async () => {
    const serverCodes = await collectServerErrorCodes();
    assert.ok(serverCodes.length >= 50, `Expected at least 50 server error codes, got ${serverCodes.length}`);
    assert.ok(serverCodes.includes('DUPLICATE_SUBMISSION'), 'Must include DUPLICATE_SUBMISSION');

    const { en, ar } = await loadDictionaries();
    const enCodes = en?.errors?.codes;
    const arCodes = ar?.errors?.codes;

    assert.ok(enCodes && typeof enCodes === 'object', 'en.json must define errors.codes');
    assert.ok(arCodes && typeof arCodes === 'object', 'ar.json must define errors.codes');

    const enKeys = Object.keys(enCodes).sort();
    const arKeys = Object.keys(arCodes).sort();
    assert.deepEqual(arKeys, enKeys, 'en.errors.codes and ar.errors.codes must have identical key sets');

    for (const code of serverCodes) {
      assert.ok(
        typeof enCodes[code] === 'string' && enCodes[code].trim().length > 0,
        `en.errors.codes.${code} must be a non-empty string`
      );
      assert.ok(
        typeof arCodes[code] === 'string' && arCodes[code].trim().length > 0,
        `ar.errors.codes.${code} must be a non-empty string`
      );
      assert.match(
        arCodes[code],
        ARABIC_LETTER_RE,
        `ar.errors.codes.${code} must contain Arabic letters`
      );
    }

    assert.ok(
      typeof en?.tasks?.duplicateSubmissionBlocked === 'string' &&
        en.tasks.duplicateSubmissionBlocked.trim().length > 0,
      'Existing tasks.duplicateSubmissionBlocked key must remain in en.json'
    );
    assert.ok(
      typeof ar?.tasks?.duplicateSubmissionBlocked === 'string' &&
        ar.tasks.duplicateSubmissionBlocked.trim().length > 0,
      'Existing tasks.duplicateSubmissionBlocked key must remain in ar.json'
    );
    assert.ok(
      typeof en?.tasks?.conflictAlreadySubmitted === 'string' &&
        en.tasks.conflictAlreadySubmitted.trim().length > 0,
      'Existing tasks.conflictAlreadySubmitted key must remain in en.json'
    );
  });

  it('2. getApiErrorCode and localizeApiError handle fixed, variable, DUPLICATE_SUBMISSION, unknown, and missing-data errors safely', async () => {
    const { getApiErrorCode, localizeApiError, VARIABLE_MESSAGE_CODES } = await import(
      '../src/utils/apiErrorCode.ts'
    );
    const { en, ar } = await loadDictionaries();
    const tEn = makeTranslator(en);
    const tAr = makeTranslator(ar);

    // getApiErrorCode shapes
    assert.equal(getApiErrorCode({ data: { code: 'TASK_NOT_FOUND' } }), 'TASK_NOT_FOUND');
    assert.equal(
      getApiErrorCode({ response: { data: { code: '  UPLOAD_FILE_TOO_LARGE  ' } } }),
      'UPLOAD_FILE_TOO_LARGE'
    );
    assert.equal(getApiErrorCode({ code: 'ERR_BAD_REQUEST', data: {} }), undefined);
    assert.equal(getApiErrorCode({ data: { code: '   ' } }), undefined);
    assert.equal(getApiErrorCode({ data: { code: 42 } }), undefined);
    assert.equal(getApiErrorCode(null), undefined);

    // Fixed code in ar & en
    const fixedErr = {
      status: 409,
      message: 'A data conflict occurred.',
      rawMessage: 'This task submission has already been graded and cannot be resubmitted.',
      data: {
        success: false,
        status: 'fail',
        code: 'TASK_ALREADY_GRADED',
        message: 'This task submission has already been graded and cannot be resubmitted.',
        errorId: 'secret-err-id-1',
        stack: 'Error: hidden stack',
        errors: [{ field: 'internal' }],
      },
    };
    assert.equal(
      localizeApiError(fixedErr, tEn, 'en', 'Fallback text'),
      en.errors.codes.TASK_ALREADY_GRADED
    );
    assert.equal(
      localizeApiError(fixedErr, tAr, 'ar', 'نص احتياطي'),
      ar.errors.codes.TASK_ALREADY_GRADED
    );

    // DUPLICATE_SUBMISSION reuses tasks.duplicateSubmissionBlocked
    const dupErr = {
      status: 409,
      data: { code: 'DUPLICATE_SUBMISSION', message: 'Duplicate' },
    };
    assert.equal(
      localizeApiError(dupErr, tEn, 'en', 'Fallback'),
      en.tasks.duplicateSubmissionBlocked
    );
    assert.equal(
      localizeApiError(dupErr, tAr, 'ar', 'نص احتياطي'),
      ar.tasks.duplicateSubmissionBlocked
    );

    // VARIABLE_MESSAGE_CODES: 'en' returns server rawMessage/message, 'ar' returns dictionary text
    assert.ok(VARIABLE_MESSAGE_CODES instanceof Set);
    assert.ok(VARIABLE_MESSAGE_CODES.size > 0);
    for (const varCode of VARIABLE_MESSAGE_CODES) {
      const serverMessage = `Server detail for ${varCode}: value 42`;
      const varErr = {
        status: 422,
        message: 'Generic wrapper message',
        rawMessage: serverMessage,
        data: {
          code: varCode,
          message: serverMessage,
          errorId: 'leak-check-id',
          stack: 'leak-check-stack',
          errors: [{ msg: 'leak-check-errors' }],
        },
      };
      const enOut = localizeApiError(varErr, tEn, 'en', 'Fallback');
      const arOut = localizeApiError(varErr, tAr, 'ar', 'نص احتياطي');
      assert.equal(enOut, serverMessage, `Expected server message in en for ${varCode}`);
      assert.equal(arOut, ar.errors.codes[varCode], `Expected ar dictionary text for ${varCode}`);
      assert.equal(arOut.includes('leak-check'), false);
    }

    // Unknown code & missing data fall back unchanged and never leak stack/errors/ids
    const unknownErr = {
      status: 409,
      message: 'Fallback wrapper',
      data: {
        code: 'TASK_UNKNOWN_FUTURE_CODE',
        errorId: 'do-not-render-id',
        stack: 'do-not-render-stack',
        errors: [{ field: 'do-not-render-errors' }],
      },
    };
    assert.equal(localizeApiError(unknownErr, tEn, 'en', 'Existing fallback'), 'Existing fallback');
    assert.equal(localizeApiError(unknownErr, tAr, 'ar', 'الرسالة الحالية'), 'الرسالة الحالية');
    assert.equal(localizeApiError({ status: 500 }, tEn, 'en', 'Existing fallback'), 'Existing fallback');
  });

  it('3. getTaskSubmissionConflictKey preserves 409 behavior and maps specific 409 task codes', async () => {
    const { getTaskSubmissionConflictKey } = await import('../src/utils/taskSubmissionError.ts');

    assert.equal(getTaskSubmissionConflictKey({ status: 400, error: {} }), undefined);
    assert.equal(
      getTaskSubmissionConflictKey({ status: 409, error: { data: { code: 'DUPLICATE_SUBMISSION' } } }),
      'tasks.duplicateSubmissionBlocked'
    );
    assert.equal(
      getTaskSubmissionConflictKey({ status: 409, error: {} }),
      'tasks.conflictAlreadySubmitted'
    );
    assert.equal(
      getTaskSubmissionConflictKey({ status: 409, error: { data: { code: 'UNKNOWN_409' } } }),
      'tasks.conflictAlreadySubmitted'
    );
    assert.equal(
      getTaskSubmissionConflictKey({ status: 409, error: { data: { code: 'TASK_DEADLINE_PASSED' } } }),
      'errors.codes.TASK_DEADLINE_PASSED'
    );
    assert.equal(
      getTaskSubmissionConflictKey({ status: 409, error: { data: { code: 'TASK_ALREADY_GRADED' } } }),
      'errors.codes.TASK_ALREADY_GRADED'
    );
    assert.equal(
      getTaskSubmissionConflictKey({ status: 409, error: { data: { code: 'TASK_SUBMISSION_CHANGED' } } }),
      'errors.codes.TASK_SUBMISSION_CHANGED'
    );
    assert.equal(
      getTaskSubmissionConflictKey({ status: 409, error: { data: { code: 'TASK_ALREADY_SUBMITTED' } } }),
      'errors.codes.TASK_ALREADY_SUBMITTED'
    );
  });
});
