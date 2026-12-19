'use client';

/**
 * Course workspace — Lecturer doc §7.
 *
 * Tabs are Overview | Knowledge | Students | Concept Animations | Assessments | Data Center | Settings.
 * Topics is deliberately absent: there is no topics table yet, and documents
 * carry a free-text topic field which is enough for the pilot.
 *
 * "Assessments" replaced "Pre/post tests" when the client retired the pre/post
 * instrument from the student view; the tab now sets tests, mid-sems and
 * finals, and still shows any earlier pre/post papers read-only.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import toast from 'react-hot-toast';
import {
  ArrowLeft, BookOpenText, ClipboardCheck, Clapperboard, Database, LayoutDashboard, Settings, Users,
} from 'lucide-react';
import { apiClient } from '@/services/api';
import { KnowledgeTab } from '@/components/lecturer/KnowledgeTab';
import { StudentsTab } from '@/components/lecturer/StudentsTab';
import { VideosTab } from '@/components/lecturer/VideosTab';
import { AssessmentsTab } from '@/components/lecturer/AssessmentsTab';
import { CourseOverview } from '@/components/lecturer/CourseOverview';
import { DataCenterTab } from '@/components/lecturer/DataCenterTab';
import { VoiceStudio } from '@/components/lecturer/VoiceStudio';
import type { LecturerCourse, LecturerVoice } from '@/types/lecturer';

const TABS = [
  'Overview',
  'Knowledge',
  'Students',
  'Concept Animations',
  'Assessments',
  'Data Center',
  'Settings',
] as const;
type Tab = (typeof TABS)[number];

const TAB_ICONS: Record<Tab, React.ElementType> = {
  Overview: LayoutDashboard,
  Knowledge: BookOpenText,
  Students: Users,
  'Concept Animations': Clapperboard,
  Assessments: ClipboardCheck,
  'Data Center': Database,
  Settings,
};

export default function CourseWorkspace() {
  const params = useParams<{ courseId: string }>();
  const courseId = params.courseId;

  const [tab, setTab] = useState<Tab>('Overview');
  const [course, setCourse] = useState<LecturerCourse | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    void apiClient.getLecturerCourse(courseId).then((res) => {
      // The API returns 404 for a course you do not own as well as one that
      // does not exist — deliberately, so ids cannot be probed.
      if (!res.success || !res.data) setNotFound(true);
      else setCourse(res.data.course);
    });
  }, [courseId]);

  if (notFound) {
    return (
      <div className="rounded-xl border border-slate-200 p-10 text-center dark:border-white/10">
        <p className="text-slate-900 dark:text-white">Course not found.</p>
        <Link href="/lecturer" className="mt-3 inline-block text-sm text-blue-600">
          Back to your courses
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-white/10 dark:bg-white/5">
        <Link
          href="/lecturer"
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900 dark:hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" /> Your courses
        </Link>
        <h1 className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">
          {course?.name ?? courseId}
        </h1>
        <p className="font-mono text-xs text-slate-400">{courseId}</p>

        <nav
          className="-mb-2 mt-5 flex gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1 dark:bg-white/5"
          role="tablist"
        >
          {TABS.map((t) => {
            const Icon = TAB_ICONS[t];
            return (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={
                  tab === t
                    ? 'flex flex-shrink-0 items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-sm font-medium text-blue-700 shadow-sm dark:bg-slate-800 dark:text-cyan-200'
                    : 'flex flex-shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }
              >
                <Icon className="h-4 w-4" />
                {t}
              </button>
            );
          })}
        </nav>
      </div>

      {tab === 'Overview' && (
        <CourseOverview
          courseId={courseId}
          courseName={course?.name ?? 'this course'}
          onOpenExams={() => setTab('Assessments')}
          onOpenData={() => setTab('Data Center')}
        />
      )}
      {tab === 'Knowledge' && <KnowledgeTab courseId={courseId} />}
      {tab === 'Students' && <StudentsTab courseId={courseId} />}
      {tab === 'Concept Animations' && <VideosTab courseId={courseId} />}
      {tab === 'Assessments' && <AssessmentsTab courseId={courseId} />}
      {tab === 'Data Center' && <DataCenterTab courseId={courseId} />}
      {tab === 'Settings' && course && (
        <SettingsTab course={course} onSaved={setCourse} />
      )}
    </div>
  );
}

// Suggestions, not an enum. The server matches this loosely against its
// renderer defaults and accepts anything, so a department teaching something
// not on this list can still type it in.
const SUBJECT_SUGGESTIONS = [
  'Mathematics', 'Statistics', 'Physics', 'Engineering', 'Computer Science',
  'Chemistry', 'Biology', 'Anatomy', 'Nursing', 'Pharmacy', 'Agriculture',
  'Geology', 'Economics', 'Accounting', 'Business', 'Law', 'Sociology',
];

function SettingsTab({
  course,
  onSaved,
}: {
  course: LecturerCourse;
  onSaved: (c: LecturerCourse) => void;
}) {
  const [name, setName] = useState(course.name);
  const [subject, setSubject] = useState(course.subject ?? '');
  const [assessment, setAssessment] = useState(course.practice_mode_enabled ?? true);
  const [busy, setBusy] = useState(false);

  // The voice is saved on change rather than with the rest of the form: it has
  // its own endpoint (two ownership checks — the course AND the voice), and
  // batching it into the course PATCH would mean one of those checks living in
  // the wrong place.
  const [voices, setVoices] = useState<LecturerVoice[]>([]);
  const [voiceId, setVoiceId] = useState<string | null>(course.lecturer_voice_id ?? null);
  const [savingVoice, setSavingVoice] = useState(false);

  // Runs whenever the voice section below loads its list, so a voice just
  // recorded there can be chosen here at once.
  const loadVoices = useCallback(() => {
    void apiClient.listLecturerVoices().then((res) => {
      setVoices((res?.data?.voices ?? []).filter((v) => v.status === 'ready'));
    });
  }, []);

  const chooseVoice = async (next: string | null) => {
    setSavingVoice(true);
    const res = await apiClient.setCourseVoice(course.id, next);
    setSavingVoice(false);
    if (!res.success) {
      toast.error(res.error?.message ?? 'Could not set the voice');
      return;
    }
    setVoiceId(next);
    toast.success(
      next
        ? 'Students on this course will hear that voice'
        : 'Using the default narrator',
    );
  };

  const save = useCallback(async () => {
    setBusy(true);
    const res = await apiClient.updateLecturerCourse(course.id, {
      name,
      subject: subject.trim() || null,
      practice_mode_enabled: assessment,
    });
    setBusy(false);
    if (!res.success || !res.data) {
      toast.error('Could not save');
      return;
    }
    toast.success('Saved');
    onSaved(res.data.course);
  }, [course.id, name, subject, assessment, onSaved]);

  return (
    <div className="max-w-3xl space-y-6">
    <div className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 dark:border-white/10 dark:bg-white/5">
      <label className="block text-sm">
        <span className="text-slate-600 dark:text-slate-300">Course name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-slate-900"
        />
      </label>

      <label className="block text-sm">
        <span className="text-slate-600 dark:text-slate-300">Subject</span>
        <input
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          list="course-subjects"
          placeholder="Biology"
          data-testid="course-subject"
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-slate-900"
        />
        <datalist id="course-subjects">
          {SUBJECT_SUGGESTIONS.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        {/* Worth explaining, because the effect is invisible until a video
            comes out wrong: a Biology course left blank was animated by the
            maths engine. */}
        <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">
          Decides how concept videos are animated when you do not choose a visual style —
          equation-style animation for mathematical subjects, composed diagrams and charts for the
          rest.
        </span>
      </label>

      <label className="block text-sm">
        <span className="text-slate-600 dark:text-slate-300">Narration voice</span>
        <select
          value={voiceId ?? ''}
          onChange={(e) => void chooseVoice(e.target.value || null)}
          disabled={savingVoice}
          data-testid="course-voice"
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-white/15 dark:bg-slate-900"
        >
          <option value="">Default narrator</option>
          {voices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">
          Used for this course&rsquo;s concept videos and its Learn-mode lesson board.{' '}
          {voices.length === 0 ? 'Record your own voice below to choose it here.' : 'Record and manage your voices below.'}
        </span>
      </label>

      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          checked={assessment}
          onChange={(e) => setAssessment(e.target.checked)}
          className="mt-1"
        />
        <span>
          <span className="text-slate-900 dark:text-white">Enable guided scenarios in Review</span>
          <span className="block text-xs text-slate-500 dark:text-slate-400">
            Real-world scenarios with scored feedback, offered as a Review format. Turn off if
            this course should only offer quiz questions.
          </span>
        </span>
      </label>

      <button
        type="button"
        onClick={save}
        disabled={busy}
        className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
      >
        {busy ? 'Saving…' : 'Save changes'}
      </button>
    </div>

    <section aria-labelledby="your-voice">
      <h2 id="your-voice" className="text-lg font-semibold text-slate-900 dark:text-white">Your voice</h2>
      <p className="mb-4 mt-1 text-sm text-slate-500 dark:text-slate-400">
        Record once and use it on any of your courses. Students hear you narrating concept videos
        and the lesson board.
      </p>
      <VoiceStudio onChanged={loadVoices} />
    </section>
    </div>
  );
}
