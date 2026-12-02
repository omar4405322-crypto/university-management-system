export type ApiErrorTranslateFn =
  | ((key: string, defaultValue?: string) => string)
  | ((key: string) => string);

/**
 * Server error codes whose English backend message varies across branches or
 * interpolates dynamic values (limits, counts, approved domains, Zod issues).
 * In English (`en`), `localizeApiError` prefers the server's English message
 * when present; in Arabic (`ar`), it returns the localized dictionary message.
 */
export const VARIABLE_MESSAGE_CODES: ReadonlySet<string> = new Set([
  'INTEGRITY_POLICY_INVALID',
  'SIMILARITY_DECISION_INVALID',
  'TASK_DEADLINE_PASSED',
  'TASK_HAS_SUBMISSIONS',
  'TASK_SCORE_EXCEEDS_MAX',
  'TASK_SUBMISSION_LINK_DOMAIN_NOT_ALLOWED',
  'UPLOAD_CONTENT_MISMATCH',
  'UPLOAD_EXTENSION_NOT_ALLOWED',
  'UPLOAD_FILE_TOO_LARGE',
  'UPLOAD_MULTER_ERROR',
]);

function readNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Extracts a server AppError `code` from a normalized API error (`error.data.code`)
 * or raw AxiosError (`error.response?.data?.code`). Never reads Axios's transport `error.code`.
 */
export function getApiErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const err = error as {
    data?: { code?: unknown };
    response?: { data?: { code?: unknown } };
  };
  return readNonEmptyString(err.data?.code) ?? readNonEmptyString(err.response?.data?.code);
}

function getServerRawMessage(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const err = error as {
    rawMessage?: unknown;
    data?: { message?: unknown };
    response?: { data?: { message?: unknown } };
  };
  return (
    readNonEmptyString(err.rawMessage) ??
    readNonEmptyString(err.data?.message) ??
    readNonEmptyString(err.response?.data?.message)
  );
}

function getDefaultErrorFallback(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const err = error as {
    message?: unknown;
    data?: { message?: unknown };
    response?: { data?: { message?: unknown } };
  };
  return (
    readNonEmptyString(err.message) ??
    readNonEmptyString(err.response?.data?.message) ??
    readNonEmptyString(err.data?.message)
  );
}

/**
 * Maps a server AppError `code` to localized Arabic/English UI text while
 * preserving existing fallbacks for uncoded or unknown errors and never
 * exposing `error.data.errors`, stack traces, or internal error IDs.
 */
export function localizeApiError(
  error: unknown,
  t: ApiErrorTranslateFn,
  language: string,
  fallback: string
): string;
export function localizeApiError(
  error: unknown,
  t: ApiErrorTranslateFn,
  language?: string,
  fallback?: string
): string | undefined;
export function localizeApiError(
  error: unknown,
  t: ApiErrorTranslateFn,
  language: string = 'ar',
  fallback?: string
): string | undefined {
  const resolvedFallback = fallback !== undefined ? fallback : getDefaultErrorFallback(error);
  const code = getApiErrorCode(error);
  if (!code) {
    return resolvedFallback;
  }

  const key =
    code === 'DUPLICATE_SUBMISSION'
      ? 'tasks.duplicateSubmissionBlocked'
      : `errors.codes.${code}`;

  const translate = t as (k: string, defaultValue?: string) => string;
  const translated = translate(key, '');
  const hasTranslation =
    typeof translated === 'string' && translated.trim().length > 0 && translated !== key;

  if (!hasTranslation) {
    return resolvedFallback;
  }

  if (
    VARIABLE_MESSAGE_CODES.has(code) &&
    language.toLowerCase().startsWith('en')
  ) {
    const serverMessage = getServerRawMessage(error);
    if (serverMessage) {
      return serverMessage;
    }
  }

  return translated;
}
