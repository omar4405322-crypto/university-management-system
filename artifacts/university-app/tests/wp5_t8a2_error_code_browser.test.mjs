import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'file:///C:/Users/omar4/AppData/Local/nvm/v20.20.2/node_modules/@playwright/cli/node_modules/playwright-core/index.mjs';
import { serveBuiltApp, mockSessionPage } from './helpers/built-app.mjs';

/*
Verified API URLs & envelopes from artifacts/api-server/src:
1. GET /api/tasks
   Route: artifacts/api-server/src/routes/task.routes.ts:29-62 -> router.get('/', ..., getTasks)
   Service: artifacts/api-server/src/services/task/taskQueries.service.ts:275-278
   Envelope (200): { success: true, data: { rows, pagination } }
2. POST /api/tasks/:id/submit
   Route: artifacts/api-server/src/routes/task.routes.ts:86-93 -> authorize('STUDENT'), taskSubmissionUpload, submitTask
   Envelope (409 AppError): { success: false, status: 'fail', code: 'TASK_DEADLINE_PASSED' | 'TASK_ALREADY_GRADED', message, errorId }
3. GET /api/tasks/:id/submissions
   Route: artifacts/api-server/src/routes/task.routes.ts:116-140 -> authorize('DOCTOR', ...)
   Envelope (200): { success: true, data: { rows, pagination, summary, defaultCourseYear } }
4. GET /api/tasks/:id/similarity-flags
   Route: artifacts/api-server/src/routes/task.routes.ts:150-154 -> authorize('DOCTOR', ...)
   Envelope (200): { success: true, data: [] }
5. PUT /api/tasks/:id/submissions/:sid/grade
   Route: artifacts/api-server/src/routes/task.routes.ts:103-114 -> authorize('DOCTOR', ...)
   Envelope (409 AppError): { success: false, status: 'fail', code: 'TASK_GRADE_STALE_REVISION', message, errorId }
6. GET /api/submission-integrity/policy
   Route: artifacts/api-server/src/routes/submissionIntegrity.routes.ts:7-12 -> authorize('SUPER_ADMIN')
   Envelope (200): { success: true, data: { exactDuplicateBlock: true, similarityThreshold: null, isDefault: true } }
7. PUT /api/submission-integrity/policy
   Route: artifacts/api-server/src/routes/submissionIntegrity.routes.ts:14-19 -> authorize('SUPER_ADMIN')
   Envelope (422 AppError): { success: false, status: 'fail', code: 'INTEGRITY_POLICY_INVALID', message, errorId }
8. GET /api/tasks/:id/submissions/:sid/download
   Route: artifacts/api-server/src/routes/task.routes.ts:95-101 -> downloadTaskSubmission
   Envelope (404 AppError): { success: false, status: 'fail', code: 'TASK_SUBMISSION_FILE_NOT_ON_DISK', message, errorId }
9. DELETE /api/tasks/:id
   Route: artifacts/api-server/src/routes/task.routes.ts:78-84 -> authorize('DOCTOR', ...), deleteTask
   Envelope (409 AppError): { success: false, status: 'fail', code: 'TASK_HAS_SUBMISSIONS', message, errorId }
*/

function tasksEnvelope(rows) {
  return {
    success: true,
    data: {
      rows,
      pagination: {
        page: 1,
        limit: 24,
        totalCount: rows.length,
        totalPages: 1,
      },
    },
  };
}

const MOCK_STUDENT_TASKS = [
  {
    id: 10,
    title: 'Operating Systems Project 1',
    description: 'Implement process scheduling simulator',
    dueDate: '2099-01-01T23:59:59.000Z',
    maxScore: 100,
    courseId: 101,
    course: {
      id: 101,
      name: 'Operating Systems',
      courseCode: 'CS301',
      year: 3,
      _count: { enrollments: 30 },
    },
    doctor: { firstName: 'Ali', lastName: 'Hassan', userId: '1' },
    _count: { submissions: 1 },
    mySubmission: null,
  },
];

const MOCK_DELETABLE_TASKS = [
  {
    ...MOCK_STUDENT_TASKS[0],
    _count: { submissions: 0 },
  },
];

const MOCK_SUBMISSIONS_LIST = {
  rows: [
    {
      key: 'sub-row-1',
      student: {
        id: 7,
        studentId: 'STU-2020-007',
        firstName: 'Omar',
        lastName: 'Mokhtar',
        year: 3,
      },
      submission: {
        id: 501,
        taskId: 10,
        studentId: 7,
        fileUrl: null,
        fileName: 'os_report.pdf',
        fileSize: 102400,
        fileType: 'application/pdf',
        score: null,
        submittedAt: '2020-01-01T12:00:00.000Z',
        notes: 'Initial report',
        feedback: null,
      },
      isSubmitted: true,
      isGraded: false,
      isLate: false,
      notSubmitted: false,
    },
  ],
  pagination: { page: 1, limit: 25, totalCount: 1, totalPages: 1 },
  summary: { totalEnrolled: 1, submitted: 1, graded: 0, ungraded: 1, late: 0, notSubmitted: 0 },
  defaultCourseYear: 3,
};

const DEFAULT_POLICY = {
  exactDuplicateBlock: true,
  similarityThreshold: null,
  isDefault: true,
};

describe('WP5-T8a-2 Browser Suite: Localized Server Error Codes & 24-Config Matrix', () => {
  let appServer;
  let browser;
  let enDict;
  let arDict;

  before(async () => {
    const [enRaw, arRaw] = await Promise.all([
      readFile(fileURLToPath(new URL('../src/i18n/en.json', import.meta.url)), 'utf8'),
      readFile(fileURLToPath(new URL('../src/i18n/ar.json', import.meta.url)), 'utf8'),
    ]);
    enDict = JSON.parse(enRaw);
    arDict = JSON.parse(arRaw);
    appServer = await serveBuiltApp();
    browser = await chromium.launch({ channel: 'msedge', headless: true });
  });

  after(async () => {
    if (browser) await browser.close();
    if (appServer) await appServer.close();
  });

  async function openConfiguredSession({
    role,
    language,
    theme = 'light',
    viewport = { width: 1280, height: 800 },
  }) {
    const { context, page } = await mockSessionPage(browser, { role, language });
    await page.setViewportSize(viewport);
    await page.addInitScript(
      ({ theme, language }) => {
        localStorage.setItem('theme', theme);
        localStorage.setItem('language', language);
      },
      { theme, language }
    );
    return { context, page };
  }

  async function assertDocumentState(page, language, theme) {
    const htmlLang = await page.getAttribute('html', 'lang');
    const htmlDir = await page.getAttribute('html', 'dir');
    const htmlClass = (await page.getAttribute('html', 'class')) || '';
    assert.equal(htmlLang, language);
    assert.equal(htmlDir, language === 'ar' ? 'rtl' : 'ltr');
    if (theme === 'dark') {
      assert.ok(htmlClass.includes('dark'), 'Expected dark class on html when theme=dark');
    } else {
      assert.ok(!htmlClass.includes('dark'), 'Expected dark class absent on html when theme=light');
    }
  }

  async function assertToastAboveOpenModal(page, dialog, expectedText) {
    const toastAlert = page
      .locator('[role="region"] [role="alert"]')
      .filter({ hasText: expectedText })
      .first();
    await toastAlert.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal((await toastAlert.innerText()).trim(), expectedText);
    assert.equal(
      await dialog.isVisible(),
      true,
      'Modal dialog must remain open while global error toast is shown'
    );

    const stacking = await page.evaluate(
      ({ expected }) => {
        const alerts = Array.from(document.querySelectorAll('[role="region"] [role="alert"]'));
        const alertEl = alerts.find((el) => el.textContent && el.textContent.trim() === expected);
        const dialogEl = document.querySelector('div[role="dialog"]');
        if (!alertEl || !dialogEl) {
          return { ok: false, reason: 'missing alert or dialog element' };
        }
        const regionEl = alertEl.closest('[role="region"]');
        const modalOverlayEl = dialogEl.parentElement;
        const toastZ = regionEl ? Number.parseInt(window.getComputedStyle(regionEl).zIndex, 10) : NaN;
        const modalZ = modalOverlayEl ? Number.parseInt(window.getComputedStyle(modalOverlayEl).zIndex, 10) : NaN;
        const rect = alertEl.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        return {
          ok: true,
          toastZ,
          modalZ,
          inViewport:
            rect.width > 0 &&
            rect.height > 0 &&
            rect.left >= 0 &&
            rect.top >= 0 &&
            rect.right <= window.innerWidth &&
            rect.bottom <= window.innerHeight,
          hitInsideToast: Boolean(hit && alertEl.contains(hit)),
          hitTag: hit ? `${hit.tagName.toLowerCase()}[role=${hit.getAttribute('role') || ''}]` : null,
        };
      },
      { expected: expectedText }
    );

    assert.equal(stacking.ok, true, `Expected toast and modal elements to exist: ${stacking.reason || ''}`);
    assert.ok(
      Number.isFinite(stacking.toastZ) &&
        Number.isFinite(stacking.modalZ) &&
        stacking.toastZ > stacking.modalZ,
      `Expected global ToastProvider z-index (${stacking.toastZ}) > modal overlay z-index (${stacking.modalZ})`
    );
    assert.equal(stacking.inViewport, true, 'Global error toast must be within viewport bounds');
    assert.equal(
      stacking.hitInsideToast,
      true,
      `Expected elementFromPoint at toast center to hit toast alert above modal backdrop, got ${stacking.hitTag}`
    );
  }

  for (const language of ['ar', 'en']) {
    it(`Flow 1 [${language}]: Student submit returning 409 TASK_DEADLINE_PASSED shows exact localized toast above open modal`, async () => {
      const serverMessage = 'The deadline for this task has passed. Submission is not allowed.';
      const expectedAr = arDict?.errors?.codes?.TASK_DEADLINE_PASSED;
      assert.ok(expectedAr, 'ar.json must define errors.codes.TASK_DEADLINE_PASSED');
      const expectedText = language === 'ar' ? expectedAr : serverMessage;

      const { context, page } = await openConfiguredSession({ role: 'STUDENT', language });
      try {
        await page.route((url) => url.pathname === '/api/tasks', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(tasksEnvelope(MOCK_STUDENT_TASKS)),
          });
        });

        await page.route((url) => url.pathname === '/api/tasks/10/submit', async (route) => {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              success: false,
              status: 'fail',
              code: 'TASK_DEADLINE_PASSED',
              message: serverMessage,
              errorId: 'err-deadline-409',
            }),
          });
        });

        await page.goto(`${appServer.origin}/tasks`, { waitUntil: 'networkidle' });
        await assertDocumentState(page, language, 'light');

        const submitBtn = page.getByRole('button', {
          name: language === 'ar' ? /تسليم التكليف/ : /Submit Assignment/,
        }).first();
        await submitBtn.waitFor({ state: 'visible', timeout: 5000 });
        await submitBtn.click();

        const dialog = page.locator('div[role="dialog"]').first();
        await dialog.waitFor({ state: 'visible', timeout: 5000 });
        await dialog.locator('input[type="file"]').setInputFiles({
          name: 'solution.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4 sample'),
        });
        await dialog.locator('button[type="submit"]').click();

        await assertToastAboveOpenModal(page, dialog, expectedText);
      } finally {
        await context.close();
      }
    });

    it(`Flow 2 [${language}]: Student submit returning 409 TASK_ALREADY_GRADED shows exact fixed literal toast above open modal`, async () => {
      const serverMessage = 'This task submission has already been graded and cannot be resubmitted.';
      const expectedAr = arDict?.errors?.codes?.TASK_ALREADY_GRADED;
      const expectedEn = enDict?.errors?.codes?.TASK_ALREADY_GRADED;
      assert.ok(expectedAr, 'ar.json must define errors.codes.TASK_ALREADY_GRADED');
      assert.ok(expectedEn, 'en.json must define errors.codes.TASK_ALREADY_GRADED');
      assert.equal(expectedEn, serverMessage);
      const expectedText = language === 'ar' ? expectedAr : expectedEn;

      const { context, page } = await openConfiguredSession({ role: 'STUDENT', language });
      try {
        await page.route((url) => url.pathname === '/api/tasks', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(tasksEnvelope(MOCK_STUDENT_TASKS)),
          });
        });

        await page.route((url) => url.pathname === '/api/tasks/10/submit', async (route) => {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              success: false,
              status: 'fail',
              code: 'TASK_ALREADY_GRADED',
              message: serverMessage,
              errorId: 'err-graded-409',
            }),
          });
        });

        await page.goto(`${appServer.origin}/tasks`, { waitUntil: 'networkidle' });
        await assertDocumentState(page, language, 'light');

        const submitBtn = page.getByRole('button', {
          name: language === 'ar' ? /تسليم التكليف/ : /Submit Assignment/,
        }).first();
        await submitBtn.waitFor({ state: 'visible', timeout: 5000 });
        await submitBtn.click();

        const dialog = page.locator('div[role="dialog"]').first();
        await dialog.waitFor({ state: 'visible', timeout: 5000 });
        await dialog.locator('input[type="file"]').setInputFiles({
          name: 'solution.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4 sample'),
        });
        await dialog.locator('button[type="submit"]').click();

        await assertToastAboveOpenModal(page, dialog, expectedText);
      } finally {
        await context.close();
      }
    });

    it(`Flow 3 [${language}]: Doctor grade returning 409 TASK_GRADE_STALE_REVISION shows exact localized text`, async () => {
      const serverMessage =
        'The task submission changed while it was being graded. Reload the latest revision and retry.';
      const expectedAr = arDict?.errors?.codes?.TASK_GRADE_STALE_REVISION;
      const expectedEn = enDict?.errors?.codes?.TASK_GRADE_STALE_REVISION;
      assert.ok(expectedAr, 'ar.json must define errors.codes.TASK_GRADE_STALE_REVISION');
      assert.ok(expectedEn, 'en.json must define errors.codes.TASK_GRADE_STALE_REVISION');
      assert.equal(expectedEn, serverMessage);
      const expectedText = language === 'ar' ? expectedAr : expectedEn;

      const { context, page } = await openConfiguredSession({ role: 'DOCTOR', language });
      try {
        await page.route((url) => url.pathname === '/api/tasks', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(tasksEnvelope(MOCK_STUDENT_TASKS)),
          });
        });

        await page.route((url) => url.pathname === '/api/tasks/10/submissions', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ success: true, data: MOCK_SUBMISSIONS_LIST }),
          });
        });

        await page.route((url) => url.pathname === '/api/tasks/10/similarity-flags', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ success: true, data: [] }),
          });
        });

        await page.route(
          (url) => url.pathname === '/api/tasks/10/submissions/501/grade',
          async (route) => {
            await route.fulfill({
              status: 409,
              contentType: 'application/json',
              body: JSON.stringify({
                success: false,
                status: 'fail',
                code: 'TASK_GRADE_STALE_REVISION',
                message: serverMessage,
                errorId: 'err-stale-409',
              }),
            });
          }
        );

        await page.goto(`${appServer.origin}/tasks`, { waitUntil: 'networkidle' });
        await assertDocumentState(page, language, 'light');

        const gradeBtn = page.getByRole('button', {
          name: language === 'ar' ? /معاينة ورصد/ : /View & Grade/,
        }).first();
        await gradeBtn.waitFor({ state: 'visible', timeout: 5000 });
        await gradeBtn.click();

        const scoreInput = page.locator('input[type="number"]').first();
        await scoreInput.waitFor({ state: 'visible', timeout: 5000 });
        await scoreInput.fill('92');

        const saveBtn = page.getByRole('button', {
          name: language === 'ar' ? /حفظ الدرجة/ : /Save Grade/,
        });
        await saveBtn.click();

        const errorTextEl = page.getByText(expectedText, { exact: true });
        await errorTextEl.waitFor({ state: 'visible', timeout: 5000 });
        assert.equal((await errorTextEl.innerText()).trim(), expectedText);
      } finally {
        await context.close();
      }
    });

    it(`Flow 4 [${language}]: Super Admin integrity PUT returning 422 INTEGRITY_POLICY_INVALID shows exact localized text`, async () => {
      const serverMessage = 'similarityThreshold must have at most 4 decimal places';
      const expectedAr = arDict?.errors?.codes?.INTEGRITY_POLICY_INVALID;
      assert.ok(expectedAr, 'ar.json must define errors.codes.INTEGRITY_POLICY_INVALID');
      const expectedText = language === 'ar' ? expectedAr : serverMessage;

      const { context, page } = await openConfiguredSession({ role: 'SUPER_ADMIN', language });
      try {
        await page.route((url) => url.pathname === '/api/submission-integrity/policy', async (route) => {
          if (route.request().method() === 'GET') {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({ success: true, data: DEFAULT_POLICY }),
            });
            return;
          }
          await route.fulfill({
            status: 422,
            contentType: 'application/json',
            body: JSON.stringify({
              success: false,
              status: 'fail',
              code: 'INTEGRITY_POLICY_INVALID',
              message: serverMessage,
              errorId: 'err-integrity-422',
            }),
          });
        });

        await page.goto(`${appServer.origin}/settings`, { waitUntil: 'networkidle' });
        await assertDocumentState(page, language, 'light');

        const integrityTab = page.locator('#settings-tab-integrity');
        await integrityTab.waitFor({ state: 'visible', timeout: 8000 });
        await integrityTab.click();

        const panel = page.locator('#settings-tab-panel-integrity');
        await panel.waitFor({ state: 'visible', timeout: 8000 });

        const switchEl = panel.getByRole('switch');
        await switchEl.waitFor({ state: 'visible', timeout: 5000 });
        await switchEl.click();

        const saveBtn = panel.getByTestId('submission-integrity-save-button');
        await saveBtn.click();

        const saveErr = panel.getByTestId('submission-integrity-save-error');
        await saveErr.waitFor({ state: 'visible', timeout: 5000 });
        assert.equal((await saveErr.innerText()).trim(), expectedText);
      } finally {
        await context.close();
      }
    });

    it(`Flow 5 [${language}]: SubmissionsGradingModal download returning 404 TASK_SUBMISSION_FILE_NOT_ON_DISK renders localized ToastProvider alert above modal`, async () => {
      const serverMessage = 'File not found on disk';
      const expectedAr = arDict?.errors?.codes?.TASK_SUBMISSION_FILE_NOT_ON_DISK;
      const expectedEn = enDict?.errors?.codes?.TASK_SUBMISSION_FILE_NOT_ON_DISK;
      assert.ok(expectedAr, 'ar.json must define errors.codes.TASK_SUBMISSION_FILE_NOT_ON_DISK');
      assert.ok(expectedEn, 'en.json must define errors.codes.TASK_SUBMISSION_FILE_NOT_ON_DISK');
      assert.equal(expectedEn, serverMessage);
      const expectedText = language === 'ar' ? expectedAr : expectedEn;

      const { context, page } = await openConfiguredSession({ role: 'DOCTOR', language });
      try {
        await page.route((url) => url.pathname === '/api/tasks', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(tasksEnvelope(MOCK_STUDENT_TASKS)),
          });
        });

        await page.route((url) => url.pathname === '/api/tasks/10/submissions', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ success: true, data: MOCK_SUBMISSIONS_LIST }),
          });
        });

        await page.route((url) => url.pathname === '/api/tasks/10/similarity-flags', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ success: true, data: [] }),
          });
        });

        await page.route(
          (url) => url.pathname === '/api/tasks/10/submissions/501/download',
          async (route) => {
            await route.fulfill({
              status: 404,
              contentType: 'application/json',
              body: JSON.stringify({
                success: false,
                status: 'fail',
                code: 'TASK_SUBMISSION_FILE_NOT_ON_DISK',
                message: serverMessage,
                errorId: 'err-download-404',
              }),
            });
          }
        );

        await page.goto(`${appServer.origin}/tasks`, { waitUntil: 'networkidle' });
        await assertDocumentState(page, language, 'light');

        const gradeBtn = page.getByRole('button', {
          name: language === 'ar' ? /معاينة ورصد/ : /View & Grade/,
        }).first();
        await gradeBtn.waitFor({ state: 'visible', timeout: 5000 });
        await gradeBtn.click();

        const dialog = page.locator('div[role="dialog"]').first();
        await dialog.waitFor({ state: 'visible', timeout: 5000 });

        const downloadBtn = dialog.getByRole('button', { name: /os_report\.pdf/ }).first();
        await downloadBtn.waitFor({ state: 'visible', timeout: 5000 });
        await downloadBtn.click();

        await assertToastAboveOpenModal(page, dialog, expectedText);
      } finally {
        await context.close();
      }
    });

    it(`Flow 6 [${language}]: Doctor permanent delete returning 409 TASK_HAS_SUBMISSIONS renders localized ToastProvider alert above delete modal`, async () => {
      const serverMessage =
        'Cannot permanently delete this task because it has 2 existing submissions.';
      const expectedAr = arDict?.errors?.codes?.TASK_HAS_SUBMISSIONS;
      assert.ok(expectedAr, 'ar.json must define errors.codes.TASK_HAS_SUBMISSIONS');
      const expectedText = language === 'ar' ? expectedAr : serverMessage;
      const deleteTitle = language === 'ar' ? arDict?.common?.delete : enDict?.common?.delete;
      assert.ok(deleteTitle, 'i18n dictionary must define common.delete');

      let observedForceParam = null;
      const { context, page } = await openConfiguredSession({ role: 'DOCTOR', language });
      try {
        await page.route((url) => url.pathname === '/api/tasks', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(tasksEnvelope(MOCK_DELETABLE_TASKS)),
          });
        });

        await page.route(
          (url) => url.pathname === '/api/tasks/10',
          async (route) => {
            if (route.request().method() !== 'DELETE') {
              await route.fallback();
              return;
            }
            observedForceParam = new URL(route.request().url()).searchParams.get('force');
            await route.fulfill({
              status: 409,
              contentType: 'application/json',
              body: JSON.stringify({
                success: false,
                status: 'fail',
                code: 'TASK_HAS_SUBMISSIONS',
                message: serverMessage,
                errorId: 'err-delete-409',
              }),
            });
          }
        );

        await page.goto(`${appServer.origin}/tasks`, { waitUntil: 'networkidle' });
        await assertDocumentState(page, language, 'light');

        const deleteBtn = page.locator(`[data-task-card="true"] button[title="${deleteTitle}"]`).first();
        await deleteBtn.waitFor({ state: 'visible', timeout: 5000 });
        await deleteBtn.click();

        const dialog = page.locator('div[role="dialog"]').first();
        await dialog.waitFor({ state: 'visible', timeout: 5000 });

        const permanentDeleteBtn = dialog.getByRole('button', {
          name: language === 'ar' ? /حذف نهائي/ : /Permanent Delete/,
        });
        await permanentDeleteBtn.waitFor({ state: 'visible', timeout: 5000 });
        await permanentDeleteBtn.click();

        await assertToastAboveOpenModal(page, dialog, expectedText);
        assert.equal(observedForceParam, 'true', 'Permanent delete must send force=true');
      } finally {
        await context.close();
      }
    });
  }

  // 24-Config Matrix: 1440/1024/768/430/390/360 x ar/en x light/dark
  const matrixWidths = [1440, 1024, 768, 430, 390, 360];
  for (const width of matrixWidths) {
    for (const language of ['ar', 'en']) {
      for (const theme of ['light', 'dark']) {
        it(`Matrix [${width}px ${language.toUpperCase()} ${theme.toUpperCase()}]: 422 INTEGRITY_POLICY_INVALID error visible, scrollWidth <= innerWidth, bounds in viewport`, async () => {
          const serverMessage = 'similarityThreshold must have at most 4 decimal places';
          const expectedAr = arDict?.errors?.codes?.INTEGRITY_POLICY_INVALID;
          assert.ok(expectedAr, 'ar.json must define errors.codes.INTEGRITY_POLICY_INVALID');
          const expectedText = language === 'ar' ? expectedAr : serverMessage;

          const viewport = { width, height: width <= 430 ? 844 : 800 };
          const { context, page } = await openConfiguredSession({
            role: 'SUPER_ADMIN',
            language,
            theme,
            viewport,
          });
          try {
            await page.route((url) => url.pathname === '/api/submission-integrity/policy', async (route) => {
              if (route.request().method() === 'GET') {
                await route.fulfill({
                  status: 200,
                  contentType: 'application/json',
                  body: JSON.stringify({ success: true, data: DEFAULT_POLICY }),
                });
                return;
              }
              await route.fulfill({
                status: 422,
                contentType: 'application/json',
                body: JSON.stringify({
                  success: false,
                  status: 'fail',
                  code: 'INTEGRITY_POLICY_INVALID',
                  message: serverMessage,
                  errorId: 'err-matrix-422',
                }),
              });
            });

            await page.goto(`${appServer.origin}/settings`, { waitUntil: 'networkidle' });
            await assertDocumentState(page, language, theme);

            const integrityTab = page.locator('#settings-tab-integrity');
            await integrityTab.waitFor({ state: 'visible', timeout: 8000 });
            await integrityTab.click();

            const panel = page.locator('#settings-tab-panel-integrity');
            await panel.waitFor({ state: 'visible', timeout: 8000 });

            const switchEl = panel.getByRole('switch');
            await switchEl.waitFor({ state: 'visible', timeout: 5000 });
            await switchEl.click();

            await panel.getByTestId('submission-integrity-save-button').click();

            const saveErr = panel.getByTestId('submission-integrity-save-error');
            await saveErr.waitFor({ state: 'visible', timeout: 5000 });
            assert.equal((await saveErr.innerText()).trim(), expectedText);

            const overflow = await page.evaluate(() => ({
              scrollWidth: document.documentElement.scrollWidth,
              innerWidth: window.innerWidth,
            }));
            assert.ok(
              overflow.scrollWidth <= overflow.innerWidth,
              `scrollWidth (${overflow.scrollWidth}) must be <= innerWidth (${overflow.innerWidth})`
            );

            await saveErr.scrollIntoViewIfNeeded();
            const box = await saveErr.boundingBox();
            assert.ok(box, 'Error element must have a boundingBox');
            assert.ok(box.width > 0 && box.height > 0, 'Error element must have non-zero size');
            assert.ok(box.x >= 0, `Error left (${box.x}) must be >= 0`);
            assert.ok(
              box.x + box.width <= viewport.width,
              `Error right (${box.x + box.width}) must be <= viewport width (${viewport.width})`
            );
            assert.ok(box.y >= 0, `Error top (${box.y}) must be >= 0`);
            assert.ok(
              box.y + box.height <= viewport.height,
              `Error bottom (${box.y + box.height}) must be <= viewport height (${viewport.height})`
            );
          } finally {
            await context.close();
          }
        });
      }
    }
  }
});
