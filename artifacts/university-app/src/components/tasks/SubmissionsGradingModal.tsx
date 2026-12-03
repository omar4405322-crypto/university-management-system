import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  Loader2,
  Search,
  ShieldAlert,
} from 'lucide-react';
import Modal from '../ui/Modal';
import Badge from '../ui/badge';
import Button from '../ui/button';
import taskService, {
  SubmissionsStatus,
  type GetTaskSubmissionsParams,
} from '../../services/task.service';
import { EmptyState } from '../ui/EmptyState';
import {
  formatTaskFileSize,
  getSubmissionDestinationHostname,
} from '../../utils/taskSubmissionUrl';
import { MAX_TASK_FEEDBACK_LENGTH } from '../../utils/taskDeadline.utils';
import { hasCapability } from '../../config/capabilities';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { useTabListKeyboard } from '../../hooks/useTabListKeyboard';
import submissionSimilarityService, {
  type SubmissionSimilarityFlagItem,
} from '../../services/submissionSimilarity.service';
import { SimilarityFlagsPanel } from './SimilarityFlagsPanel';
import { localizeApiError } from '../../utils/apiErrorCode';

type StudentT = {
  id: number;
  studentId: string;
  firstName: string;
  lastName: string;
  year: number;
};

type SubmissionT = {
  id: number;
  studentId: number;
  fileUrl: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  fileType?: string | null;
  score: number | null;
  submittedAt: string;
  notes: string | null;
  feedback: string | null;
};

type SubmissionRowT = {
  key: string;
  student: StudentT;
  submission: SubmissionT | null;
  isSubmitted: boolean;
  isGraded: boolean;
  isLate: boolean;
  notSubmitted: boolean;
};

type PaginationT = {
  page: number;
  limit: number;
  totalCount: number;
  totalPages: number;
};

type SummaryT = {
  totalEnrolled: number;
  submitted: number;
  graded: number;
  ungraded: number;
  late: number;
  notSubmitted: number;
};

export type SubmissionsGradingModalProps = {
  isOpen: boolean;
  onClose: () => void;
  task: {
    id: number | string;
    title: string;
    maxScore: number;
    dueDate?: string | Date;
    course?: { id?: number | string; name?: string; year?: number | null } | null;
  } | null;
  onGradeSaved?: (updatedSubmission: unknown) => void;
};

const STATUS_OPTIONS: { value: SubmissionsStatus; labelKey: string; badgeVariant: 'default' | 'success' | 'warning' | 'danger' | 'info' | 'neutral' }[] = [
  { value: 'ALL', labelKey: 'tasks.statusAll', badgeVariant: 'default' },
  { value: 'SUBMITTED', labelKey: 'tasks.statusSubmitted', badgeVariant: 'info' },
  { value: 'GRADED', labelKey: 'tasks.statusGraded', badgeVariant: 'success' },
  { value: 'UNGRADED', labelKey: 'tasks.statusUngraded', badgeVariant: 'warning' },
  { value: 'LATE', labelKey: 'tasks.statusLate', badgeVariant: 'danger' },
  { value: 'NOT_SUBMITTED', labelKey: 'tasks.statusNotSubmitted', badgeVariant: 'neutral' },
];

const PER_PAGE_OPTIONS = [25, 50, 100];

const formatDate = (
  d: string | Date | null | undefined,
  locale: string
): string => {
  if (!d) return '';
  try {
    return new Date(d).toLocaleString(locale);
  } catch {
    return '';
  }
};

function useDebouncedValue<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

// ---------- Per-row component: isolated local state prevents parent-object setState re-render explosion ----------
type SubmissionRowProps = {
  row: SubmissionRowT;
  maxScore: number;
  taskId: number | string;
  onGradeSaved: (submissionId: number, updated: unknown) => void;
  onConflict?: () => void;
};

const SubmissionRow = memo(function SubmissionRowImpl({
  row,
  maxScore,
  taskId,
  onGradeSaved,
  onConflict,
}: SubmissionRowProps) {
  const { t, i18n } = useTranslation();
  const { error: showErrorToast } = useToast();
  const sub = row.submission;
  const [score, setScore] = useState<string>(
    sub && sub.score != null ? String(sub.score) : ''
  );
  const [feedback, setFeedback] = useState<string>(sub?.feedback ?? '');
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<boolean>(!!(sub && sub.score != null));
  const [saveError, setSaveError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const handleDownload = useCallback(async (s: SubmissionT) => {
    if (!taskId || !s.id || downloading) return;
    setDownloading(true);
    try {
      await taskService.downloadSubmission(taskId, s.id, s.fileName || undefined);
    } catch (err: unknown) {
      const axiosErr = err as { status?: number; message?: string };
      const fallback =
        axiosErr?.status === 404
          ? t('tasks.downloadNotFound', 'Submission file not found')
          : axiosErr?.status === 403
          ? t('errors.forbidden', 'You do not have permission to perform this action.')
          : axiosErr?.message || t('tasks.downloadFailed', 'Failed to download submission');
      showErrorToast(localizeApiError(err, t, i18n.language, fallback));
    } finally {
      setDownloading(false);
    }
  }, [taskId, downloading, t, i18n.language, showErrorToast]);

  // Keep row controlled state in sync if the row's submission changes externally
  useEffect(() => {
    setScore(sub && sub.score != null ? String(sub.score) : '');
    setFeedback(sub?.feedback ?? '');
    setLastSaved(!!(sub && sub.score != null));
  }, [sub]);

  const parsedScore = score ? parseFloat(score) : NaN;
  const scoreError =
    !Number.isNaN(parsedScore) && parsedScore > maxScore
      ? t('tasks.scoreExceedsMax', { maxScore })
      : undefined;

  const canSave =
    row.isSubmitted &&
    !saving &&
    !scoreError &&
    !(lastSaved && score === String(sub?.score ?? '') && feedback === (sub?.feedback ?? ''));

  const handleSave = useCallback(async () => {
    if (!row.submission || saving || scoreError) return;
    if (feedback.length > MAX_TASK_FEEDBACK_LENGTH) {
      setSaveError(t('tasks.feedbackTooLong', { max: MAX_TASK_FEEDBACK_LENGTH }));
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const res = await taskService.gradeSubmission(
        taskId,
        row.submission.id,
        {
          score: Number.isNaN(parsedScore) ? 0 : parsedScore,
          feedback: feedback || null,
          expectedSubmittedAt: row.submission.submittedAt,
        }
      );
      if (res?.success && res?.data) {
        setLastSaved(true);
        setSaveError(null);
        onGradeSaved(row.submission!.id, res.data);
      } else {
        const is409 = Boolean(
          res?.status === 409 ||
          (res?.error as { status?: number; response?: { status?: number } })?.status === 409 ||
          (res?.error as { status?: number; response?: { status?: number } })?.response?.status === 409
        );

        if (is409) {
          const fallback = t(
            'tasks.gradeConflictError',
            'The task submission changed while it was being graded. Reload the latest revision and retry.'
          );
          setSaveError(localizeApiError(res?.error, t, i18n.language, fallback));
          onConflict?.();
        } else {
          const localizedMessage = localizeApiError(res?.error, t, i18n.language, '');
          if (localizedMessage) {
            setSaveError(localizedMessage);
          } else {
            setSaveError(res?.message || t('tasks.saveGradeError', 'Failed to save grade'));
          }
        }
      }
    } catch (err: unknown) {
      const is409 = Boolean(
        err &&
          typeof err === 'object' &&
          ('status' in err && (err as { status?: number }).status === 409 ||
           'response' in err && (err as { response?: { status?: number } }).response?.status === 409)
      );

      if (is409) {
        onConflict?.();
      }

      const fallback = is409
        ? t(
            'tasks.gradeConflictError',
            'The task submission changed while it was being graded. Reload the latest revision and retry.'
          )
        : err && typeof err === 'object' && 'response' in err && (err as { response?: { data?: { message?: string } } }).response?.data?.message
        ? (err as { response?: { data?: { message?: string } } }).response!.data!.message!
        : err instanceof Error
        ? err.message
        : t('tasks.saveGradeError', 'Failed to save grade');
      const msg = localizeApiError(err, t, i18n.language, fallback);
      setSaveError(msg);
    } finally {
      setSaving(false);
    }
  }, [row.submission, saving, scoreError, taskId, parsedScore, feedback, onGradeSaved, onConflict, t, i18n.language]);

  let statusBadgeVariant: 'success' | 'warning' | 'neutral' | 'danger' | 'info' = 'neutral';
  let statusBadgeLabel = '';
  if (row.notSubmitted) {
    statusBadgeVariant = 'neutral';
    statusBadgeLabel = t('tasks.statusNotSubmitted');
  } else if (row.isGraded) {
    statusBadgeVariant = 'success';
    statusBadgeLabel = t('tasks.statusGraded', {
      score: sub?.score ?? 0,
      maxScore,
    });
  } else if (row.isLate) {
    statusBadgeVariant = 'danger';
    statusBadgeLabel = t('tasks.statusLate');
  } else {
    statusBadgeVariant = 'warning';
    statusBadgeLabel = t('tasks.notGradedYet');
  }

  const destinationHostname = sub?.fileUrl
    ? getSubmissionDestinationHostname(sub.fileUrl)
    : null;
  const dateLocale = i18n.language === 'ar' ? 'ar-EG' : 'en-US';

  return (
    <div className="py-4 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
      <div className="lg:max-w-[40%]">
        <h4 className="font-bold text-sm text-brand-text-primary dark:text-brand-text-main">
          {row.student.firstName} {row.student.lastName} ({row.student.studentId})
        </h4>
        <p className="text-[10px] text-brand-text-muted mt-0.5">
          {t('tasks.studyYearN', { n: row.student.year })}
          {row.isSubmitted && sub ? (
            <>
              {' · '}
              {t('tasks.submittedAt', { date: formatDate(sub.submittedAt, dateLocale) })}
            </>
          ) : row.notSubmitted ? (
            <>
              {' · '}
              <span className="text-rose-500 font-bold">{t('tasks.statusNotSubmitted')}</span>
            </>
          ) : null}
        </p>
        {sub?.notes && (
          <p className="text-xs text-brand-text-sub mt-2">{sub.notes}</p>
        )}
        {sub?.fileName && (
          <div className="mt-2 space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs text-brand-text-primary dark:text-brand-text-main font-semibold">
              <FileUp size={14} className="text-brand-primary-500 shrink-0" />
              <span className="truncate max-w-[220px]" title={sub.fileName}>{sub.fileName}</span>
              {(sub.fileSize != null || sub.fileType) && (
                <span className="text-[11px] text-brand-text-muted">
                  {sub.fileSize != null ? `(${formatTaskFileSize(sub.fileSize)})` : ""}
                  {sub.fileSize != null && sub.fileType ? " · " : ""}
                  {sub.fileType || ""}
                </span>
              )}
            </div>
            <div>
              <button
                type="button"
                onClick={() => handleDownload(sub)}
                disabled={downloading}
                aria-label={t('tasks.downloadSubmissionAria', { name: sub.fileName, defaultValue: `Download ${sub.fileName}` })}
                className="text-xs text-brand-primary-500 hover:underline font-bold inline-flex items-center gap-1 disabled:opacity-50"
              >
                {downloading ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                {downloading ? t('tasks.downloading', 'Downloading...') : t('tasks.downloadSubmission', 'Download file')}
              </button>
            </div>
          </div>
        )}
        {sub?.fileUrl && (
          <a
            href={sub.fileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-brand-primary-500 hover:underline font-bold inline-flex items-center gap-1 mt-2"
          >
            <FileUp size={14} /> {t('tasks.uploadedFile')}
            {destinationHostname && <span dir="ltr">({destinationHostname})</span>}
          </a>
        )}
      </div>

      <div className="flex-1 lg:ps-4 lg:border-s lg:border-brand-border space-y-3">
        {row.notSubmitted ? (
          <div className="rounded-xl border border-dashed border-brand-border bg-surface-subtle px-4 py-3 text-center">
            <p className="text-xs font-bold text-brand-text-muted">
              {t('tasks.statusNotSubmitted')}
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-1">
                  {t('tasks.grade')} (0 - {maxScore})
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    max={maxScore}
                    step={0.01}
                    value={score}
                    onChange={(e) => {
                      setScore(e.target.value);
                      setSaveError(null);
                    }}
                    disabled={saving}
                    className={`w-full px-3 py-2 text-sm rounded-xl border ${
                      scoreError
                        ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/20 focus:ring-rose-400'
                        : 'border-brand-border bg-brand-bg-card focus:ring-brand-primary-500'
                    } focus:outline-none focus:ring-2`}
                    placeholder={`0 / ${maxScore}`}
                  />
                </div>
                {scoreError && (
                  <p className="mt-1 text-[10px] font-bold text-rose-600 flex items-center gap-1">
                    <AlertCircle size={12} />
                    {scoreError}
                  </p>
                )}
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label className="block text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-1">
                    {t('tasks.statusSubmitted')}
                  </label>
                  <Badge
                    variant={statusBadgeVariant}
                    className="text-[10px] w-full justify-center"
                  >
                    {statusBadgeLabel}
                  </Badge>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-brand-text-muted mb-1">
                {t('tasks.feedback')}
              </label>
              <textarea
                rows={2}
                value={feedback}
                onChange={(e) => {
                  setFeedback(e.target.value);
                  setSaveError(null);
                }}
                disabled={saving}
                maxLength={MAX_TASK_FEEDBACK_LENGTH}
                className="w-full px-3 py-2 text-xs rounded-xl border border-brand-border bg-brand-bg-card focus:ring-2 focus:ring-brand-primary-500 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              {saveError ? (
                <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5 animate-in fade-in duration-200">
                  <AlertCircle size={14} className="shrink-0 text-rose-500" />
                  <span>{saveError}</span>
                </p>
              ) : (
                <div />
              )}
              <Button
                onClick={handleSave}
                disabled={!canSave}
                className="text-[10px] font-black uppercase tracking-widest py-2 px-4 shadow-md shadow-brand-primary-500/20 shrink-0"
              >
                {saving ? (
                  <Loader2 className="animate-spin" size={14} />
                ) : (
                  <CheckCircle size={14} />
                )}
                {saving ? t('common.loading') : t('tasks.saveGrade')}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
});

// ---------- Main shared modal ----------
const SubmissionsGradingModal: React.FC<SubmissionsGradingModalProps> = ({
  isOpen,
  onClose,
  task,
  onGradeSaved,
}) => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { isRTL, language } = useLanguage();
  const tabKeyboard = useTabListKeyboard({ isRTL });
  const canViewSimilarityFlags = hasCapability(user?.role, 'tasks.similarityFlags');

  const [activeTab, setActiveTab] = useState<'submissions' | 'similarityFlags'>('submissions');
  const [similarityFlags, setSimilarityFlags] = useState<SubmissionSimilarityFlagItem[]>([]);
  const [flagsLoading, setFlagsLoading] = useState(false);
  const [flagsError, setFlagsError] = useState<string | null>(null);

  // Filter state (kept inside modal, resets on task change)
  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebouncedValue(searchInput, 300);
  const [status, setStatus] = useState<SubmissionsStatus>('ALL');
  const [studentYear, setStudentYear] = useState<number | 'ALL'>('ALL');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);

  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<SubmissionRowT[]>([]);
  const [pagination, setPagination] = useState<PaginationT | null>(null);
  const [summary, setSummary] = useState<SummaryT | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Reset to page 1 + apply defaultCourseYear when task changes or modal opens
  useEffect(() => {
    if (isOpen && task) {
      setPage(1);
      setSearchInput('');
      setStatus('ALL');
      setLimit(25);
      // Default study year filter to the course's own year (Item 4 Option A requirement)
      setStudentYear(task.course?.year ?? 'ALL');
    }
  }, [isOpen, task]);

  const taskId = task?.id;
  const fetchData = useCallback(
    async (showLoading = false) => {
      if (!taskId) return;
      if (showLoading) setLoading(true);
      setError(null);
      try {
        const params: GetTaskSubmissionsParams = { page, limit, status };
        if (debouncedSearch) params.search = debouncedSearch;
        if (studentYear !== 'ALL') params.studentYear = Number(studentYear);
        const res = await taskService.getTaskSubmissions(taskId, params);
        if (res?.success && res?.data) {
          setRows(res.data.rows ?? []);
          setPagination(res.data.pagination ?? null);
          setSummary(res.data.summary ?? null);
        } else {
          setRows([]);
          setPagination(null);
          setSummary(null);
          if (res?.message || res?.error) {
            setError(
              localizeApiError(
                res?.error,
                tRef.current,
                languageRef.current,
                res?.message || tRef.current('tasks.loadSubmissionsError')
              )
            );
          }
        }
      } catch (e: any) {
        setError(
          localizeApiError(
            e,
            tRef.current,
            languageRef.current,
            e?.message ?? tRef.current('tasks.loadSubmissionsError')
          )
        );
        setRows([]);
      } finally {
        if (showLoading) setLoading(false);
      }
    },
    [taskId, page, limit, status, debouncedSearch, studentYear]
  );

  useEffect(() => {
    if (isOpen && taskId) fetchData(true);
  }, [isOpen, taskId, fetchData]);

  const tRef = React.useRef(t);
  tRef.current = t;
  const languageRef = React.useRef(language);
  languageRef.current = language;
  const activeOpenTaskRef = React.useRef<string | number | null>(null);

  const fetchSimilarityFlags = useCallback(async () => {
    if (!taskId || !canViewSimilarityFlags) return;
    const requestedTaskId = taskId;
    setFlagsLoading(true);
    setFlagsError(null);
    const res = await submissionSimilarityService.listFlags(requestedTaskId);
    if (activeOpenTaskRef.current !== requestedTaskId) return;
    if (res.success && Array.isArray(res.data)) {
      setSimilarityFlags(res.data);
    } else {
      setSimilarityFlags([]);
      setFlagsError(
        localizeApiError(
          res.error,
          tRef.current,
          languageRef.current,
          res.status === 403
            ? tRef.current('errors.forbidden')
            : res.message || tRef.current('tasks.similarityFlags.loadError')
        )
      );
    }
    setFlagsLoading(false);
  }, [taskId, canViewSimilarityFlags]);

  useEffect(() => {
    if (isOpen && taskId) {
      activeOpenTaskRef.current = taskId;
      setActiveTab('submissions');
      if (canViewSimilarityFlags) {
        void fetchSimilarityFlags();
      } else {
        setSimilarityFlags([]);
        setFlagsError(null);
        setFlagsLoading(false);
      }
    } else {
      activeOpenTaskRef.current = null;
    }
  }, [isOpen, taskId, canViewSimilarityFlags, fetchSimilarityFlags]);

  const handleFlagUpdated = useCallback((updated: SubmissionSimilarityFlagItem) => {
    setSimilarityFlags((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
  }, []);

  const pendingFlagsCount = useMemo(
    () => similarityFlags.filter((flag) => flag.status === 'PENDING').length,
    [similarityFlags]
  );

  const handleGradeSavedInRow = useCallback(
    (submissionId: number, updated: unknown) => {
      // Update local row to reflect saved state so badge updates immediately
      setRows((prev) =>
        prev.map((r) => {
          if (r.submission && r.submission.id === submissionId) {
            const mergedSub = { ...r.submission, ...(updated as object) };
            return {
              ...r,
              submission: mergedSub as SubmissionT,
              isGraded:
                (mergedSub as SubmissionT).score != null ? true : r.isGraded,
            };
          }
          return r;
        })
      );
      onGradeSaved?.(updated);
      // Update summary counters incrementally: if this was a newly graded submission, bump graded + reduce ungraded
      setSummary((prevS) => {
        if (!prevS) return prevS;
        const wasUngradedBefore = prevS.graded < (prevS.submitted || 0);
        if (!wasUngradedBefore) return prevS;
        return {
          ...prevS,
          graded: Math.min(prevS.submitted, prevS.graded + 1),
          ungraded: Math.max(0, prevS.ungraded - 1),
        };
      });
    },
    [onGradeSaved]
  );

  const handlePageChange = useCallback(
    (nextPage: number) => {
      if (!pagination) return;
      const clamped = Math.min(
        Math.max(1, nextPage),
        pagination.totalPages
      );
      if (clamped !== page) setPage(clamped);
    },
    [page, pagination]
  );

  const handleLimitChange = useCallback((newLimit: number) => {
    setLimit(newLimit);
    setPage(1);
  }, []);

  const maxScore = task?.maxScore ?? 100;
  const totalPages = pagination?.totalPages ?? 1;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="full"
      title={
        task ? `${t('tasks.gradeSubmissions')} — ${task.title}` : t('tasks.gradeSubmissions')
      }
      subtitle={
        task?.course?.name
          ? `${task.course.name} · ${t('tasks.maxPoints')}: ${maxScore}`
          : task ? `${t('tasks.maxPoints')}: ${maxScore}` : undefined
      }
    >
      {canViewSimilarityFlags && (
        <div
          role="tablist"
          aria-label={t('tasks.similarityFlags.tabsAriaLabel')}
          onKeyDown={tabKeyboard.handleKeyDown}
          className="mb-4 flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 max-w-full w-fit overflow-x-auto"
        >
          <button
            type="button"
            role="tab"
            id="submissions-modal-tab-submissions"
            aria-controls="submissions-modal-panel-submissions"
            aria-selected={activeTab === 'submissions'}
            tabIndex={activeTab === 'submissions' ? 0 : -1}
            onClick={() => setActiveTab('submissions')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
              activeTab === 'submissions'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <span>{t('tasks.submissions')}</span>
          </button>

          <button
            type="button"
            role="tab"
            id="submissions-modal-tab-similarity"
            aria-controls="submissions-modal-panel-similarity"
            aria-selected={activeTab === 'similarityFlags'}
            tabIndex={activeTab === 'similarityFlags' ? 0 : -1}
            onClick={() => setActiveTab('similarityFlags')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
              activeTab === 'similarityFlags'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <ShieldAlert size={14} aria-hidden="true" />
            <span>{t('tasks.similarityFlags.tabLabel')}</span>
            {!flagsLoading && !flagsError && (
              <span
                data-testid="similarity-flags-pending-badge"
                aria-label={t('tasks.similarityFlags.pendingBadgeAria', {
                  count: pendingFlagsCount,
                })}
                className="ms-1 inline-flex items-center justify-center rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 px-2 py-0.5 text-[10px] font-bold tabular-nums"
              >
                {pendingFlagsCount}
              </span>
            )}
          </button>
        </div>
      )}

      {(!canViewSimilarityFlags || activeTab === 'submissions') && (
        <div
          role={canViewSimilarityFlags ? 'tabpanel' : undefined}
          id={canViewSimilarityFlags ? 'submissions-modal-panel-submissions' : undefined}
          aria-labelledby={canViewSimilarityFlags ? 'submissions-modal-tab-submissions' : undefined}
        >
      {/* Summary bar */}
      {summary && (
        <div className="mb-4 p-4 rounded-2xl bg-surface-subtle dark:bg-slate-800/50 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { labelKey: 'common.enrolled', count: summary.totalEnrolled, color: 'text-brand-navy-500' },
            { labelKey: 'tasks.statusSubmitted', count: summary.submitted, color: 'text-sky-600' },
            { labelKey: 'tasks.statusGraded', count: summary.graded, color: 'text-emerald-600' },
            { labelKey: 'tasks.statusUngraded', count: summary.ungraded, color: 'text-amber-600' },
            { labelKey: 'tasks.statusLate', count: summary.late, color: 'text-rose-600' },
            { labelKey: 'tasks.statusNotSubmitted', count: summary.notSubmitted, color: 'text-slate-500' },
          ].map(({ labelKey, count, color }) => (
            <div key={labelKey} className="flex flex-col">
              <span className={`text-xl font-black ${color}`}>{count}</span>
              <span className="text-[10px] font-black uppercase tracking-widest text-brand-text-muted">
                {t(labelKey)}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Filters bar */}
      <div className="mb-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            size={16}
            className="absolute start-3 top-1/2 -translate-y-1/2 text-brand-text-muted"
          />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setPage(1);
            }}
            placeholder={t('tasks.searchSubmissions')}
            className="w-full ps-9 pe-3 py-2.5 text-sm rounded-xl border border-brand-border bg-brand-bg-card focus:outline-none focus:ring-2 focus:ring-brand-primary-500"
          />
        </div>

        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as SubmissionsStatus);
            setPage(1);
          }}
          className="px-3 py-2.5 text-sm rounded-xl border border-brand-border bg-brand-bg-card focus:outline-none focus:ring-2 focus:ring-brand-primary-500"
        >
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {t(opt.labelKey)}
            </option>
          ))}
        </select>

        <select
          value={String(studentYear)}
          onChange={(e) => {
            setStudentYear(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value));
            setPage(1);
          }}
          className="px-3 py-2.5 text-sm rounded-xl border border-brand-border bg-brand-bg-card focus:outline-none focus:ring-2 focus:ring-brand-primary-500"
          title={t('tasks.studyYear')}
        >
          <option value="ALL">{t('tasks.studyYearAll')}</option>
          {[1, 2, 3, 4].map((y) => (
            <option key={y} value={y}>
              {t('tasks.studyYearN', { n: y })}
            </option>
          ))}
        </select>

        <select
          value={limit}
          onChange={(e) => handleLimitChange(Number(e.target.value))}
          className="px-3 py-2.5 text-sm rounded-xl border border-brand-border bg-brand-bg-card focus:outline-none focus:ring-2 focus:ring-brand-primary-500 min-w-[110px]"
        >
          {PER_PAGE_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {n} / {t('tasks.perPage')}
            </option>
          ))}
        </select>
      </div>

      {/* Rows list */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3">
          <Loader2 className="animate-spin text-brand-primary-500" size={36} />
          <p className="label-stat">{t('common.loading')}</p>
        </div>
      ) : error ? (
        <div className="py-10 text-center text-sm text-rose-600 font-bold">{error}</div>
      ) : rows.length === 0 ? (
        <EmptyState
          title={t('tasks.noSubmissions')}
          subtitle=""
          icon={<AlertCircle size={40} />}
        />
      ) : (
        <div className="divide-y divide-brand-border">
          {rows.map((row) => (
            <SubmissionRow
              key={row.key}
              row={row}
              maxScore={maxScore}
              taskId={task!.id}
              onGradeSaved={handleGradeSavedInRow}
              onConflict={fetchData}
            />
          ))}
        </div>
      )}

      {/* Pagination controls */}
      {pagination && !loading && pagination.totalCount > 0 && (
        <div className="mt-6 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-xs font-bold text-brand-text-secondary">
            {t('tasks.pagination', {
              page: pagination.page,
              totalPages: pagination.totalPages,
              totalCount: pagination.totalCount,
            })}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => handlePageChange(page - 1)}
              className="py-1.5 px-2"
            >
              <ChevronLeft size={16} className="rtl:rotate-180" />
            </Button>
            <div className="text-xs font-bold text-brand-text-secondary min-w-[80px] text-center">
              {pagination.page} / {totalPages}
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => handlePageChange(page + 1)}
              className="py-1.5 px-2"
            >
              <ChevronRight size={16} className="rtl:rotate-180" />
            </Button>
          </div>
        </div>
      )}
        </div>
      )}

      {canViewSimilarityFlags && activeTab === 'similarityFlags' && taskId != null && (
        <div
          role="tabpanel"
          id="submissions-modal-panel-similarity"
          aria-labelledby="submissions-modal-tab-similarity"
        >
          <SimilarityFlagsPanel
            taskId={taskId}
            flags={similarityFlags}
            loading={flagsLoading}
            loadError={flagsError}
            onRetry={() => {
              void fetchSimilarityFlags();
            }}
            onRefreshFlags={fetchSimilarityFlags}
            onFlagUpdated={handleFlagUpdated}
          />
        </div>
      )}
    </Modal>
  );
};

export default SubmissionsGradingModal;
