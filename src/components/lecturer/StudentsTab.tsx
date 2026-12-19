'use client';

/**
 * Students tab: the class list first, then the ways to add people to it.
 *
 * Completion and departure are deliberately different actions here, because
 * they are different states: a completed student keeps access to the material,
 * a withdrawn one loses it on their next turn.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Loader2,
  MailQuestion,
  Plus,
  Search,
  Ticket,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { apiClient } from '@/services/api';
import type {
  CourseStudent,
  EnrolmentInvitation,
  EnrolmentStatus,
  InviteCode,
  RosterImportResult,
} from '@/types/lecturer';

const STATUS_STYLES: Record<EnrolmentStatus, string> = {
  active: 'text-emerald-600 dark:text-emerald-400',
  completed: 'text-blue-600 dark:text-cyan-300',
  withdrawn: 'text-slate-400',
  archived: 'text-slate-400',
};

const STATUS_LABELS: Record<EnrolmentStatus, string> = {
  active: 'Active',
  completed: 'Completed',
  withdrawn: 'Withdrawn',
  archived: 'Archived',
};
const STATUSES = Object.keys(STATUS_LABELS) as EnrolmentStatus[];

const nameOf = (s: CourseStudent) =>
  [s.profile?.first_name, s.profile?.last_name].filter(Boolean).join(' ') || s.profile?.email || 'Unnamed student';

export function StudentsTab({ courseId }: { courseId: string }) {
  const [codes, setCodes] = useState<InviteCode[]>([]);
  const [students, setStudents] = useState<CourseStudent[]>([]);
  const [invitations, setInvitations] = useState<EnrolmentInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    // Promise.all is safe here because apiClient.request resolves with
    // {success:false} rather than rejecting — a failed invitations call costs
    // the pending panel, not the class list.
    const [c, s, i] = await Promise.all([
      apiClient.listInviteCodes(courseId),
      apiClient.listCourseStudents(courseId),
      apiClient.listEnrolmentInvitations(courseId),
    ]);
    setCodes(c?.data?.invite_codes ?? []);
    setStudents(s?.data?.students ?? []);
    setInvitations((i?.data?.invitations ?? []).filter((x) => x.status === 'pending'));
    setLoading(false);
  }, [courseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const createCode = async () => {
    const res = await apiClient.createInviteCode(courseId);
    if (!res.success) {
      toast.error('Could not create an invite code');
      return;
    }
    toast.success('Invite code created');
    void load();
  };

  const copy = async (code: string) => {
    await navigator.clipboard.writeText(code);
    setCopied(code);
    setTimeout(() => setCopied(null), 1500);
  };

  const addStudent = async () => {
    if (!email.trim()) return;
    const res = await apiClient.addCourseStudent(courseId, email.trim());
    if (!res.success) {
      // The API explains that an unknown email needs an invite code instead of
      // silently doing nothing — surface that message verbatim.
      toast.error(res.error?.message ?? 'Could not add the student');
      return;
    }
    toast.success('Student enrolled');
    setEmail('');
    void load();
  };

  const setStatus = async (student: CourseStudent, status: EnrolmentStatus) => {
    if (
      status === 'withdrawn' &&
      !window.confirm('Withdraw this student? They lose access on their next question.')
    ) {
      return;
    }
    const res = await apiClient.changeEnrolmentStatus(courseId, student.id, status);
    if (!res.success) {
      toast.error('Could not change status');
      return;
    }
    toast.success(`${nameOf(student)} is now ${STATUS_LABELS[status].toLowerCase()}`);
    void load();
  };

  return (
    <div className="space-y-6">
      <ClassList students={students} loading={loading} onStatus={setStatus} />

      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-white/5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-medium text-slate-900 dark:text-white">
            <Ticket className="h-4 w-4" /> Invite codes
          </h2>
          <button
            type="button"
            onClick={createCode}
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" /> New code
          </button>
        </div>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Students enter it when they sign up and land straight on this course.
        </p>

        {codes.length > 0 && (
          <ul className="mt-4 space-y-2">
            {codes.map((c) => (
              <li
                key={c.id}
                className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 dark:border-white/10"
              >
                <div className="flex items-center gap-3">
                  {/* Wide tracking because these get read off a projector. */}
                  <code className="font-mono text-lg tracking-[0.2em] text-slate-900 dark:text-white">
                    {c.code}
                  </code>
                  <span className="text-xs text-slate-400">
                    {c.uses_count} used
                    {c.max_uses ? ` of ${c.max_uses}` : ''}
                    {!c.is_active && ' · inactive'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void copy(c.code)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10"
                  title="Copy"
                >
                  {copied === c.code ? (
                    <Check className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ImportRosterPanel courseId={courseId} onImported={load} />

      {invitations.length > 0 && (
        <PendingInvitations
          courseId={courseId}
          invitations={invitations}
          onChanged={load}
        />
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-white/5">
        <h2 className="font-medium text-slate-900 dark:text-white">Add an existing account</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void addStudent()}
            placeholder="student@university.edu.gh"
            className="min-w-[16rem] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-white/15 dark:bg-slate-900"
          />
          <button
            type="button"
            onClick={addStudent}
            disabled={!email.trim()}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-white dark:text-slate-900"
          >
            Enrol
          </button>
        </div>
      </section>
    </div>
  );
}

type SortKey = 'name' | 'joined' | 'active';

const daysSince = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

function lastActive(iso?: string | null): { text: string; quiet: boolean } {
  if (!iso) return { text: 'Not started', quiet: true };
  const days = daysSince(iso);
  // Seven days is when the Overview starts calling a student quiet.
  return { text: days < 1 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago`, quiet: days >= 7 };
}

/** The register: find a student, see who is active, change a status. */
function ClassList({ students, loading, onStatus }: {
  students: CourseStudent[];
  loading: boolean;
  onStatus: (s: CourseStudent, status: EnrolmentStatus) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<EnrolmentStatus | 'all'>('active');
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: 'name', down: false });

  const count = (st: EnrolmentStatus) => students.filter((s) => s.status === st).length;
  const q = query.trim().toLowerCase();
  const value = (s: CourseStudent) =>
    sort.key === 'name' ? nameOf(s).toLowerCase() : ((sort.key === 'joined' ? s.enrolled_at : s.last_activity_at) ?? '');
  const shown = students
    // A search looks through everyone: the student may have been withdrawn.
    .filter((s) => (q ? `${nameOf(s)} ${s.profile?.email ?? ''}`.toLowerCase().includes(q) : status === 'all' || s.status === status))
    .sort((a, b) => value(a).localeCompare(value(b)) * (sort.down ? -1 : 1));

  const heading = (key: SortKey, label: string) => (
    <th className="py-2 pr-4 font-medium" aria-sort={sort.key === key ? (sort.down ? 'descending' : 'ascending') : undefined}>
      <button
        type="button"
        // Dates open newest first, names A to Z.
        onClick={() => setSort({ key, down: sort.key === key ? !sort.down : key !== 'name' })}
        className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-slate-900 dark:hover:text-white"
      >
        {label}
        {sort.key === key && (sort.down ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
      </button>
    </th>
  );

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-white/5" data-testid="class-list">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-medium text-slate-900 dark:text-white">
          <Users className="h-4 w-4" /> Class list ({students.length})
        </h2>
        <label className="relative w-full sm:w-72">
          <span className="sr-only">Find a student</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find by name or email"
            data-testid="student-search"
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm dark:border-white/15 dark:bg-slate-900"
          />
        </label>
      </div>

      {loading ? (
        <p className="mt-4 text-sm text-slate-500">Loading…</p>
      ) : students.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-white/15">
          Nobody has joined yet. Share an invite code.
        </p>
      ) : (
        <>
          <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Show students who are">
            {([...STATUSES, 'all'] as const).map((st) => (
              <button
                key={st}
                type="button"
                aria-pressed={!q && status === st}
                onClick={() => { setStatus(st); setQuery(''); }}
                className={
                  !q && status === st
                    ? 'rounded-full bg-blue-600 px-3 py-1 text-xs font-medium text-white'
                    : 'rounded-full border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:border-blue-300 hover:text-blue-700 dark:border-white/15 dark:text-slate-300'
                }
              >
                {st === 'all' ? `All ${students.length}` : `${STATUS_LABELS[st]} ${count(st)}`}
              </button>
            ))}
          </div>

          {shown.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">
              {q ? `No student matches “${query.trim()}”.` : 'No students with this status.'}
            </p>
          ) : (
            <div className="mt-3 max-h-[36rem] overflow-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead className="sticky top-0 z-10 bg-white text-left text-xs text-slate-500 dark:bg-slate-900">
                  <tr className="border-b border-slate-200 dark:border-white/10">
                    <th className="w-10 py-2 pr-2 font-medium">No.</th>
                    {heading('name', 'Student')}
                    {heading('joined', 'Joined')}
                    {heading('active', 'Last active')}
                    <th className="py-2 font-medium uppercase tracking-wider">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((s, i) => {
                    const seen = lastActive(s.last_activity_at);
                    return (
                      <tr key={s.id} className="border-b border-slate-100 dark:border-white/5">
                        <td className="py-2 pr-2 tabular-nums text-slate-400">{i + 1}</td>
                        <td className="py-2 pr-4">
                          <p className="font-medium text-slate-900 dark:text-white">{nameOf(s)}</p>
                          {s.profile?.email && (
                            <a href={`mailto:${encodeURIComponent(s.profile.email).replace("%40", "@")}`} className="text-xs text-slate-500 hover:text-blue-700 hover:underline dark:hover:text-cyan-300">
                              {s.profile.email}
                            </a>
                          )}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-4 text-slate-600 dark:text-slate-300">
                          {s.enrolled_at ? new Date(s.enrolled_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
                        </td>
                        <td className={`whitespace-nowrap py-2 pr-4 ${seen.quiet && s.status === 'active' ? 'text-amber-700 dark:text-amber-300' : 'text-slate-600 dark:text-slate-300'}`}>
                          {seen.text}
                        </td>
                        <td className="py-2">
                          <select
                            value={s.status}
                            onChange={(e) => void onStatus(s, e.target.value as EnrolmentStatus)}
                            aria-label={`Status of ${nameOf(s)}`}
                            className={`rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium dark:border-white/15 dark:bg-slate-900 ${STATUS_STYLES[s.status]}`}
                          >
                            {STATUSES.map((st) => <option key={st} value={st}>{STATUS_LABELS[st]}</option>)}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {/* Stated explicitly because the two are easy to confuse and have very
              different consequences for the student. */}
          <p className="mt-3 text-xs text-slate-400">
            Completed students keep access to the material. Withdrawn students lose it on their next
            question.
          </p>
        </>
      )}
    </section>
  );
}

/**
 * Enrol a whole class from a spreadsheet.
 *
 * The result is reported as two separate numbers, and that separation is the
 * point: rows whose address already has an account are enrolled now, and rows
 * that do not are held as invitations that become enrolments when that person
 * signs up. Reporting one combined figure would tell a lecturer their class
 * was on the course when most of it was not.
 */
function ImportRosterPanel({
  courseId,
  onImported,
}: {
  courseId: string;
  onImported: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RosterImportResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const upload = async (file: File) => {
    setBusy(true);
    setResult(null);
    const res = await apiClient.importCourseStudents(courseId, file);
    setBusy(false);

    if (!res.success || !res.data) {
      // The API explains exactly what was wrong with the file — a missing
      // email column, an unreadable spreadsheet — so show it verbatim rather
      // than replacing it with "Import failed".
      toast.error(res.error?.message ?? 'Could not read that file');
      return;
    }

    setResult(res.data);
    const { enrolled, invited, reactivated } = res.data;
    toast.success(
      `${enrolled + reactivated} enrolled` + (invited ? `, ${invited} invited` : '')
    );
    onImported();
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-white/5">
      <h2 className="flex items-center gap-2 font-medium text-slate-900 dark:text-white">
        <Upload className="h-4 w-4" /> Import a class list
      </h2>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        Upload the spreadsheet you already have. Excel (.xlsx) or CSV, with a column headed
        <span className="font-medium"> Email</span> — a name column is optional.
      </p>
      <p className="mt-1 text-xs text-slate-400">
        Students who already have an account are enrolled straight away. Everyone else is invited,
        and joins automatically the moment they sign up with that address.
      </p>

      <input
        ref={inputRef}
        type="file"
        accept=".csv,.xlsx,.xlsm,.tsv"
        hidden
        data-testid="roster-file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        data-testid="roster-import"
        className="mt-4 flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
        {busy ? 'Reading the file…' : 'Choose spreadsheet'}
      </button>

      {result && (
        <div className="mt-4 rounded-lg border border-slate-200 p-4 text-sm dark:border-white/10">
          <p className="font-medium text-slate-900 dark:text-white">
            {result.rows_read} row{result.rows_read === 1 ? '' : 's'} read
          </p>
          <ul className="mt-2 space-y-1 text-slate-600 dark:text-slate-300">
            <li>{result.enrolled} enrolled</li>
            {result.reactivated > 0 && <li>{result.reactivated} re-admitted</li>}
            {result.already_enrolled > 0 && (
              <li>{result.already_enrolled} already on the course</li>
            )}
            {result.invited > 0 && (
              <li className="text-amber-600 dark:text-amber-400">
                {result.invited} invited — they join when they sign up
              </li>
            )}
          </ul>

          {/* Listed row by row rather than as a count. "3 rows failed" sends
              the lecturer back to a 200-row spreadsheet with no idea where to
              look. */}
          {result.failed.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs text-red-600 dark:text-red-400">
                {result.failed.length} row{result.failed.length === 1 ? '' : 's'} skipped
              </summary>
              <ul className="mt-2 space-y-1 text-xs text-slate-500">
                {result.failed.map((f, i) => (
                  <li key={i}>
                    {f.row ? `Row ${f.row}: ` : ''}
                    {f.email ? `${f.email} — ` : ''}
                    {f.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

/** Imported addresses with no account yet. Not on the course until they join. */
function PendingInvitations({
  courseId,
  invitations,
  onChanged,
}: {
  courseId: string;
  invitations: EnrolmentInvitation[];
  onChanged: () => void;
}) {
  const cancel = async (invitation: EnrolmentInvitation) => {
    const res = await apiClient.cancelEnrolmentInvitation(courseId, invitation.id);
    if (!res.success) {
      toast.error('Could not cancel that invitation');
      return;
    }
    toast.success(`${invitation.email} will no longer be auto-enrolled`);
    onChanged();
  };

  return (
    <section className="rounded-xl border border-amber-200 bg-amber-50/60 p-5 dark:border-amber-500/25 dark:bg-amber-500/[0.06]">
      <h2 className="flex items-center gap-2 font-medium text-slate-900 dark:text-white">
        <MailQuestion className="h-4 w-4" /> Waiting to sign up ({invitations.length})
      </h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
        These addresses are on your list but have no Meraki account yet. They join this course
        automatically when they sign up.
      </p>
      <ul className="mt-3 space-y-1.5">
        {invitations.map((i) => (
          <li
            key={i.id}
            className="flex items-center justify-between gap-3 rounded-lg bg-white/70 px-3 py-2 text-sm dark:bg-white/5"
          >
            <span className="min-w-0 truncate">
              <span className="text-slate-900 dark:text-white">
                {[i.first_name, i.last_name].filter(Boolean).join(' ') || i.email}
              </span>
              {(i.first_name || i.last_name) && (
                <span className="ml-2 text-xs text-slate-500">{i.email}</span>
              )}
            </span>
            <button
              type="button"
              onClick={() => void cancel(i)}
              title="Cancel this invitation"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"
            >
              <X className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
