export interface TaskSubmissionErrorResult {
  status?: number;
  error?: unknown;
}

export type TaskSubmissionConflictKey =
  | 'tasks.duplicateSubmissionBlocked'
  | 'tasks.conflictAlreadySubmitted'
  | 'errors.codes.TASK_DEADLINE_PASSED'
  | 'errors.codes.TASK_ALREADY_GRADED'
  | 'errors.codes.TASK_SUBMISSION_CHANGED'
  | 'errors.codes.TASK_ALREADY_SUBMITTED';

const TASK_CONFLICT_CODE_KEYS: Record<string, TaskSubmissionConflictKey> = {
  DUPLICATE_SUBMISSION: 'tasks.duplicateSubmissionBlocked',
  TASK_DEADLINE_PASSED: 'errors.codes.TASK_DEADLINE_PASSED',
  TASK_ALREADY_GRADED: 'errors.codes.TASK_ALREADY_GRADED',
  TASK_SUBMISSION_CHANGED: 'errors.codes.TASK_SUBMISSION_CHANGED',
  TASK_ALREADY_SUBMITTED: 'errors.codes.TASK_ALREADY_SUBMITTED',
};

export function getTaskSubmissionConflictKey(
  result: TaskSubmissionErrorResult | null | undefined
): TaskSubmissionConflictKey | undefined {
  if (!result || result.status !== 409) {
    return undefined;
  }

  const errorObj = result.error as { data?: { code?: unknown } } | undefined;
  const code = typeof errorObj?.data?.code === 'string' ? errorObj.data.code.trim() : '';
  if (code && code in TASK_CONFLICT_CODE_KEYS) {
    return TASK_CONFLICT_CODE_KEYS[code];
  }

  return 'tasks.conflictAlreadySubmitted';
}
