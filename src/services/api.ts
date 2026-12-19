import { API_BASE_URL, API_ENDPOINTS } from '@/lib/constants';
import { debugBackend } from '@/lib/debug';
import type {
  AcademicLevelOption,
  ApiResponse,
  Accommodation,
  Assessment,
  AssessmentQuestion,
  AvailableAssessment,
  ExamKind,
  ExamResults,
  ExamSummary,
  ImportedQuestion,
  LecturerQuestion,
  MarkingItem,
  MyResult,
  QuestionCreate,
  SubmissionItem,
  SubmitAssessmentResponse,
  TakeAssessmentResponse,
  ConceptVideoAsset,
  ConversationsResponse,
  CourseAnalytics,
  CourseStudent,
  Enrolment,
  InviteCode,
  KnowledgeFile,
  KnowledgePatch,
  KnowledgeUploadOptions,
  LecturerCourse,
  LecturerCourseCreate,
  RenderAsset,
  RenderRequestBody,
  LecturerVoice,
  RenderRegenerateBody,
  RosterImportResult,
  EnrolmentInvitation,
  AttentionStudent,
  CourseMastery,
  MisconceptionRadar,
  StudentTimeline,
  TutorActivity,
  InterventionBody,
  InterventionOption,
  PracticeFormat,
  RetrievedSource,
  TestQueryResponse,
  LoginResponse,
  SignupRequest,
  SignupResponse,
  CreateSessionRequest,
  CreateSessionResponse,
  SessionDetailsResponse,
  SessionModeUpdateRequest,
  SessionModeUpdateResponse,
  VideoToggleRequest,
  VideoToggleResponse,
  DeleteSessionResponse,
  RenameSessionResponse,
  UserProfileResponse,
  UpdateProfileRequest,
  ChangePasswordRequest,
  AvatarSelectRequest,
  AvatarSelectResponse,
  SessionSurveyRequest,
  UserSessionsResponse,
  UserFeedbackRequest,
  FeedbackResponse,
  TaskStatusResponse,
} from '@/types';

// ─── Cookie-based token store (accessible by middleware) ─────────────────────
const COOKIE_NAME = 'meraki_token';
const COOKIE_MAX_AGE = 60 * 60 * 8; // 8 hours

export const tokenStore = {
  get: (): string | null => {
    if (typeof document === 'undefined') return null;
    const match = document.cookie
      .split('; ')
      .find((row) => row.startsWith(`${COOKIE_NAME}=`));
    return match ? decodeURIComponent(match.split('=')[1]) : null;
  },

  set: (token: string) => {
    if (typeof document === 'undefined') return;
    document.cookie = [
      `${COOKIE_NAME}=${encodeURIComponent(token)}`,
      `Max-Age=${COOKIE_MAX_AGE}`,
      'Path=/',
      'SameSite=Lax',
      ...(process.env.NODE_ENV === 'production' ? ['Secure'] : []),
    ].join('; ');
  },

  clear: () => {
    if (typeof document === 'undefined') return;
    document.cookie = `${COOKIE_NAME}=; Max-Age=0; Path=/; SameSite=Lax`;
  },
};

// Share refresh attempts so concurrent rejected requests do not rotate the
// refresh token independently. Network failures must not sign the user out.
let refreshInFlight: Promise<string | null> | null = null;
let expiringSession = false;

export async function refreshAccessToken(rejectedToken: string | null): Promise<string | null> {
  const current = tokenStore.get();
  if (current && current !== rejectedToken) return current;
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const { supabase } = await import('@/lib/supabase');
    const { data, error } = await supabase.auth.refreshSession();
    if (error) {
      if (error.name === 'AuthRetryableFetchError' || (error.status && error.status >= 500)) {
        throw new Error('Unable to reconnect. Check your connection and try again.');
      }
      return null;
    }
    const token = data.session?.access_token ?? null;
    if (token) tokenStore.set(token);
    return token;
  })();
  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

export async function expireSession(): Promise<void> {
  if (typeof window === 'undefined' || expiringSession) return;
  expiringSession = true;
  const { useUserStore } = await import('@/store/userStore');
  useUserStore.getState().logout();
  window.location.assign('/auth/login?reason=session-expired');
}

// ─── API Client ───────────────────────────────────────────────────────────────
export type DataCenterDataset =
  | 'students' | 'sessions' | 'conversations' | 'exam_results'
  | 'mastery' | 'activities' | 'engagement' | 'feedback';

class ApiClient {
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  private authHeaders(): Record<string, string> {
    const token = tokenStore.get();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  async request<T>(
    endpoint: string,
    options?: RequestInit & { skipAuth?: boolean }
  ): Promise<ApiResponse<T>> {
    try {
      if (!options?.skipAuth && typeof window !== 'undefined') {
        const { supabase } = await import('@/lib/supabase');
        const { data, error } = await supabase.auth.getSession();
        if (error) {
          if (error.name === 'AuthRetryableFetchError' || (error.status && error.status >= 500)) {
            throw new Error('Unable to reconnect. Check your connection and try again.');
          }
          await expireSession();
          return { success: false, error: { code: '401', message: 'Your session has expired. Please sign in again.' } };
        }
        if (data.session) tokenStore.set(data.session.access_token);
      }
      const hasBody = options?.body !== undefined && options.body !== null;

      const headers: Record<string, string> = {
        ...(hasBody && !(options?.body instanceof FormData)
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...(options?.skipAuth ? {} : this.authHeaders()),
        ...(options?.headers as Record<string, string>),
      };

      const url = endpoint.startsWith('/api/') ? endpoint : `${this.baseUrl}${endpoint}`;
      let response = await fetch(url, {
        ...options,
        headers,
      });

      if (response.status === 401 && !options?.skipAuth) {
        const rejectedToken = headers.Authorization?.replace(/^Bearer /, '') ?? null;
        const refreshedToken = await refreshAccessToken(rejectedToken);
        if (refreshedToken) {
          response = await fetch(url, {
            ...options,
            headers: { ...headers, Authorization: `Bearer ${refreshedToken}` },
          });
        }
        if (!refreshedToken || response.status === 401) {
          await expireSession();
          return { success: false, error: { code: '401', message: 'Your session has expired. Please sign in again.' } };
        }
      }

      if (!response.ok) {
        let message = `HTTP ${response.status}: ${response.statusText}`;
        try {
          const errBody = await response.json();
          if (!endpoint.startsWith('/auth')) {
            debugBackend(`api:error:${options?.method ?? 'GET'} ${endpoint}`, errBody);
          }
          if (Array.isArray(errBody?.detail)) {
            message = errBody.detail
              .map((e: { msg?: string; loc?: string[] }) =>
                e.loc ? `${e.loc.join(' → ')}: ${e.msg}` : (e.msg ?? JSON.stringify(e))
              )
              .join('; ');
          } else if (typeof errBody?.detail === 'string') {
            message = errBody.detail;
          }
        } catch {
          /* ignore parse errors */
        }
        return { success: false, error: { code: String(response.status), message } };
      }

      const data: T = await response.json();
      if (!endpoint.startsWith('/auth')) {
        debugBackend(`api:response:${options?.method ?? 'GET'} ${endpoint}`, data);
      }
      return { success: true, data };
    } catch (error) {
      return {
        success: false,
        error: {
          code: 'NETWORK_ERROR',
          message: error instanceof Error ? error.message : 'Unknown error',
        },
      };
    }
  }

  // ─── Auth ─────────────────────────────────────────────────────────────────
  async login(email: string, password: string, captchaToken?: string) {
    const res = await this.request<LoginResponse>(API_ENDPOINTS.AUTH_LOGIN, {
      method: 'POST',
      body: JSON.stringify({ email, password, captcha_token: captchaToken }),
      skipAuth: true,
    });
    if (res.success && res.data?.access_token) {
      tokenStore.set(res.data.access_token);
    }
    return res;
  }

  async signup(payload: SignupRequest) {
    return this.request<SignupResponse>(API_ENDPOINTS.AUTH_SIGNUP, {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuth: true,
    });
  }

  async forgotPassword(email: string, redirectTo?: string, captchaToken?: string) {
    return this.request<{ status: string; message: string }>(
      API_ENDPOINTS.AUTH_FORGOT_PASSWORD,
      {
        method: 'POST',
        body: JSON.stringify({ email, redirect_to: redirectTo, captcha_token: captchaToken }),
        skipAuth: true,
      }
    );
  }

  async resetPassword(accessToken: string, newPassword: string) {
    return this.request<{ status: string; message: string }>(
      API_ENDPOINTS.AUTH_RESET_PASSWORD,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ new_password: newPassword }),
        skipAuth: true,
      }
    );
  }

  logout() {
    tokenStore.clear();
  }

  // ─── Sessions ─────────────────────────────────────────────────────────────

  /** GET /sessions/ — list the authenticated user's sessions. */
  listUserSessions(limit = 50, offset = 0, archived = false) {
    return this.request<UserSessionsResponse>(
      `${API_ENDPOINTS.SESSIONS_CREATE}?limit=${limit}&offset=${offset}${archived ? '&archived=true' : ''}`
    );
  }

  /**
   * GET /sessions/courses — list available courses.
   * Call this before createSession to get a valid course_id.
   */
  listCourses() {
    return this.request<{ courses: { id: string; name: string; description: string }[] }>(
      API_ENDPOINTS.SESSIONS_COURSES
    );
  }

  // ─── Enrolment (student side) ─────────────────────────────────────────────

  /**
   * GET /enrolments — the courses this student is actually on.
   *
   * Distinct from listCourses(): that returns everything the catalogue offers,
   * while session creation is gated on enrolment. Picking a course from the
   * catalogue that the student is not enrolled on yields a 403.
   */
  listMyEnrolments() {
    return this.request<{ enrolments: Enrolment[] }>('/enrolments');
  }

  /** POST /enrolments/join — redeem an invite code read out in class. */
  joinCourseByCode(code: string) {
    return this.request<{ status: string; enrolment: Enrolment }>('/enrolments/join', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  }

  /**
   * POST /sessions/ — create a new session.
   * Requires course_id. The backend will 404 if the course doesn't exist.
   */
  createSession(payload: CreateSessionRequest) {
    return this.request<CreateSessionResponse>(API_ENDPOINTS.SESSIONS_CREATE, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  getSession(sessionId: string) {
    return this.request<SessionDetailsResponse>(API_ENDPOINTS.SESSIONS_GET(sessionId));
  }

  /**
   * PATCH /sessions/{id}/mode
   * Backend accepts: 'learn' | 'application' | 'review'
   * NOTE: 'practice' is NOT a valid value — use 'application'.
   */
  switchSessionMode(sessionId: string, mode: 'learn' | 'application' | 'review') {
    return this.request<SessionModeUpdateResponse>(API_ENDPOINTS.SESSIONS_MODE(sessionId), {
      method: 'PATCH',
      body: JSON.stringify({ current_mode: mode } as SessionModeUpdateRequest),
    });
  }

  setVideoPreference(sessionId: string, prefersVideo: boolean) {
    return this.request<VideoToggleResponse>(API_ENDPOINTS.SESSIONS_VIDEO(sessionId), {
      method: 'PATCH',
      body: JSON.stringify({ prefers_video: prefersVideo } as VideoToggleRequest),
    });
  }

  deleteSession(sessionId: string) {
    return this.request<DeleteSessionResponse>(API_ENDPOINTS.SESSIONS_DELETE(sessionId), {
      method: 'DELETE',
    });
  }

  renameSession(sessionId: string, title: string) {
    return this.request<RenameSessionResponse>(API_ENDPOINTS.SESSIONS_TITLE(sessionId), {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    });
  }

  pinSession(sessionId: string, pinned: boolean) {
    return this.request<{ session_id: string; pinned_at: string | null }>(
      API_ENDPOINTS.SESSIONS_PIN(sessionId),
      { method: 'PATCH', body: JSON.stringify({ pinned }) }
    );
  }

  archiveSession(sessionId: string, archived: boolean) {
    return this.request<{ session_id: string; archived_at: string | null }>(
      API_ENDPOINTS.SESSIONS_ARCHIVE(sessionId),
      { method: 'PATCH', body: JSON.stringify({ archived }) }
    );
  }

  // ─── Lecturer ────────────────────────────────────────────────────────────
  // Every one of these is ownership-checked server-side; the UI showing a
  // course is never what authorises access to it.

  /** The level vocabulary, served so the dropdown cannot drift from the
   *  CHECK constraint or the teaching prompts. */
  listAcademicLevels() {
    return this.request<{ levels: AcademicLevelOption[] }>(
      '/lecturer/courses/academic-levels'
    );
  }

  listLecturerCourses() {
    return this.request<{ courses: LecturerCourse[] }>('/lecturer/courses');
  }

  createLecturerCourse(body: LecturerCourseCreate) {
    return this.request<{ course: LecturerCourse }>('/lecturer/courses', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  getLecturerCourse(courseId: string) {
    return this.request<{ course: LecturerCourse }>(`/lecturer/courses/${courseId}`);
  }

  updateLecturerCourse(courseId: string, body: Partial<LecturerCourseCreate>) {
    return this.request<{ course: LecturerCourse }>(`/lecturer/courses/${courseId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  }

  listKnowledge(courseId: string) {
    return this.request<{ documents: KnowledgeFile[] }>(
      `/lecturer/courses/${courseId}/knowledge`
    );
  }

  /** Uploads land as DRAFT — publish only after a test query looks right. */
  uploadKnowledge(courseId: string, file: File, opts: KnowledgeUploadOptions = {}) {
    const params = new URLSearchParams({
      doc_type: opts.docType ?? 'knowledge',
      default_mode: opts.defaultMode ?? 'learn',
      // 'basic', not 'beginner' — documents_difficulty_check allows exactly
      // basic|intermediate|advanced, and 'beginner' 500'd every upload that
      // did not name a difficulty until the server started translating it.
      difficulty: opts.difficulty ?? 'basic',
      version: opts.version ?? '1',
      is_published: String(opts.isPublished ?? false),
    });
    if (opts.targetModes?.length) params.set('target_modes', opts.targetModes.join(','));
    if (opts.topic) params.set('topic', opts.topic);
    // Review material only. The API rejects formats on a file not tagged for
    // Review rather than storing a tag that can never apply.
    if (opts.questionFormats?.length)
      params.set('question_formats', opts.questionFormats.join(','));

    const form = new FormData();
    form.append('file', file);
    return this.request<{ document_id: string; status: string }>(
      `/lecturer/courses/${courseId}/knowledge?${params.toString()}`,
      { method: 'POST', body: form }
    );
  }

  /** A lecture video: `filename` to upload one (returns a signed upload token), or `link`. */
  addVideo(
    courseId: string,
    body: {
      filename?: string;
      link?: string;
      title?: string;
      target_modes: string[];
      difficulty?: string;
      topic?: string;
    }
  ) {
    return this.request<{ document_id: string; status: string; bucket?: string; path?: string; token?: string }>(
      `/lecturer/courses/${courseId}/knowledge/videos`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  }

  videoUploaded(courseId: string, documentId: string) {
    return this.request<{ document_id: string; status: string }>(
      `/lecturer/courses/${courseId}/knowledge/${documentId}/video-uploaded`,
      { method: 'POST' }
    );
  }

  retryVideoIngestion(courseId: string, documentId: string) {
    return this.request<{ document_id: string; status: string }>(
      `/lecturer/courses/${courseId}/knowledge/${documentId}/retry-video`,
      { method: 'POST' }
    );
  }

  uploadVideoCaptions(courseId: string, documentId: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    return this.request<{ document_id: string; status: string }>(
      `/lecturer/courses/${courseId}/knowledge/${documentId}/captions`,
      { method: 'POST', body: form }
    );
  }

  /** A lecture video cited as a source, opened at `seconds`. */
  watchVideoSource(courseId: string, documentId: string, seconds: number) {
    return this.request<{ url: string }>(
      `/render/watch/${courseId}/${documentId}?t=${Math.max(0, Math.floor(seconds))}`
    );
  }

  updateKnowledge(courseId: string, documentId: string, body: KnowledgePatch) {
    return this.request<{ document_id: string }>(
      `/lecturer/courses/${courseId}/knowledge/${documentId}`,
      { method: 'PATCH', body: JSON.stringify(body) }
    );
  }

  deleteKnowledge(courseId: string, documentId: string) {
    return this.request<{ document_id: string }>(
      `/lecturer/courses/${courseId}/knowledge/${documentId}`,
      { method: 'DELETE' }
    );
  }

  /** Retrieval only, no generated answer — a fluent answer over bad retrieval
   *  is exactly what hides a problem before publishing. */
  testKnowledgeQuery(courseId: string, question: string, mode = 'learn') {
    return this.request<TestQueryResponse>(
      `/lecturer/courses/${courseId}/knowledge/test-query`,
      { method: 'POST', body: JSON.stringify({ question, mode }) }
    );
  }

  listInviteCodes(courseId: string) {
    return this.request<{ invite_codes: InviteCode[] }>(
      `/lecturer/courses/${courseId}/invite-codes`
    );
  }

  createInviteCode(courseId: string, maxUses?: number, expiresAt?: string) {
    return this.request<{ invite_code: InviteCode }>(
      `/lecturer/courses/${courseId}/invite-codes`,
      { method: 'POST', body: JSON.stringify({ max_uses: maxUses ?? null, expires_at: expiresAt ?? null }) }
    );
  }

  listCourseStudents(courseId: string, status?: string) {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request<{ students: CourseStudent[] }>(
      `/lecturer/courses/${courseId}/students${q}`
    );
  }

  addCourseStudent(courseId: string, email: string) {
    return this.request<{ enrolment_id: string }>(
      `/lecturer/courses/${courseId}/students`,
      { method: 'POST', body: JSON.stringify({ email }) }
    );
  }

  /**
   * POST .../students/import — enrol a whole class from a spreadsheet.
   *
   * Rows whose address has no account yet come back under `invited`, NOT
   * `enrolled`: they become enrolments when that person signs up. Surfacing
   * the two separately is the difference between an import that looks like it
   * did nothing and one the lecturer can trust.
   */
  importCourseStudents(courseId: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    return this.request<RosterImportResult>(
      `/lecturer/courses/${courseId}/students/import`,
      { method: 'POST', body: form }
    );
  }

  listEnrolmentInvitations(courseId: string) {
    return this.request<{ invitations: EnrolmentInvitation[]; available?: boolean }>(
      `/lecturer/courses/${courseId}/students/invitations`
    );
  }

  cancelEnrolmentInvitation(courseId: string, invitationId: string) {
    return this.request<{ invitation_id: string }>(
      `/lecturer/courses/${courseId}/students/invitations/${invitationId}`,
      { method: 'DELETE' }
    );
  }

  changeEnrolmentStatus(courseId: string, enrolmentId: string, status: string) {
    return this.request<{ new_status: string }>(
      `/lecturer/courses/${courseId}/students/${enrolmentId}`,
      { method: 'PATCH', body: JSON.stringify({ status }) }
    );
  }

  // ─── Lecturer voices ──────────────────────────────────────────────────
  //
  // A voice belongs to the LECTURER and is attached to any of their courses,
  // so recording once serves every course they teach.

  listLecturerVoices() {
    return this.request<{ voices: LecturerVoice[]; available?: boolean }>(
      '/lecturer/voices'
    );
  }

  /** Clone a voice from a browser recording. `seconds` is what the client
   *  measured — the server uses it to refuse samples too short to clone well. */
  createLecturerVoice(recording: Blob, name: string, seconds: number) {
    const form = new FormData();
    // Named so the server sees a sensible filename; MediaRecorder blobs have none.
    form.append('sample', recording, 'recording.webm');
    form.append('name', name);
    form.append('seconds', String(Math.round(seconds)));
    return this.request<{ voice: LecturerVoice }>('/lecturer/voices', {
      method: 'POST',
      body: form,
    });
  }

  /** Returns an object URL for the preview audio, or null. Caller revokes it. */
  async previewLecturerVoice(voiceId: string): Promise<string | null> {
    try {
      const res = await fetch(`${this.baseUrl}/lecturer/voices/${voiceId}/preview`, {
        method: 'POST',
        headers: this.authHeaders(),
      });
      if (!res.ok) return null;
      return URL.createObjectURL(await res.blob());
    } catch {
      return null;
    }
  }


  deleteLecturerVoice(voiceId: string) {
    return this.request<{ voice_id: string }>(`/lecturer/voices/${voiceId}`, {
      method: 'DELETE',
    });
  }

  /** Attach a voice to one course, or pass null to use the default narrator. */
  setCourseVoice(courseId: string, voiceId: string | null) {
    return this.request<{ course_id: string; voice_id: string | null }>(
      `/lecturer/courses/${courseId}/voice`,
      { method: 'PUT', body: JSON.stringify({ voice_id: voiceId }) }
    );
  }

  /**
   * POST /narration/board — audio for one lesson-board slide, in the course's
   * voice. Cached server-side by voice + text, so a cohort synthesises each
   * slide once.
   */
  narrateBoardSlide(courseId: string, source: string, chunk = 0) {
    return this.request<{ url?: string; cached?: boolean; total?: number }>('/narration/board', {
      method: 'POST',
      // `source` is the raw markdown. The server checks it against what the
      // tutor actually said and builds the spoken text itself; `chunk` picks
      // which ~1000-character piece of it to voice.
      body: JSON.stringify({ course_id: courseId, source, chunk }),
    });
  }

  getCourseAnalytics(courseId: string) {
    return this.request<CourseAnalytics>(`/lecturer/courses/${courseId}/analytics`);
  }

  /** Per-topic and per-student mastery — who needs help with what. */
  getCourseMastery(courseId: string) {
    return this.request<CourseMastery>(
      `/lecturer/courses/${courseId}/analytics/mastery`
    );
  }

  getCourseAttention(courseId: string) {
    return this.request<{ students: AttentionStudent[] }>(
      `/lecturer/courses/${courseId}/analytics/attention`
    );
  }

  getTutorActivity(courseId: string, days = 7) {
    return this.request<TutorActivity>(
      `/lecturer/courses/${courseId}/analytics/tutor-activity?days=${days}`
    );
  }

  getMisconceptions(courseId: string, days = 30) {
    return this.request<MisconceptionRadar>(
      `/lecturer/courses/${courseId}/analytics/misconceptions?days=${days}`
    );
  }

  suggestInterventions(courseId: string, body: InterventionBody) {
    return this.request<{ options: InterventionOption[] }>(
      `/lecturer/courses/${courseId}/interventions/options`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  }

  /** Drafts (does not publish) a paper for the chosen students. */
  createInterventionPractice(courseId: string, body: InterventionBody & { format: PracticeFormat }) {
    return this.request<{ assessment_id: string; title: string; questions: number; students: number }>(
      `/lecturer/courses/${courseId}/interventions/practice`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  }

  draftMiniLesson(courseId: string, body: InterventionBody) {
    return this.request<{ lesson: string; sources: RetrievedSource[] }>(
      `/lecturer/courses/${courseId}/interventions/mini-lesson/draft`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  }

  sendMiniLesson(
    courseId: string,
    body: { topic: string; lesson: string; student_ids: string[]; sources?: RetrievedSource[]; required?: boolean }
  ) {
    return this.request<{ sent: number; skipped: number }>(
      `/lecturer/courses/${courseId}/interventions/mini-lesson/send`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  }

  getStudentTimeline(courseId: string, studentId: string) {
    return this.request<StudentTimeline>(
      `/lecturer/courses/${courseId}/analytics/students/${studentId}/timeline`
    );
  }

  /** GET /render/archetypes — visual styles, and which renderer each routes to. */
  listRenderArchetypes() {
    return this.request<{ archetypes: { name: string; renderer: string }[]; unsupported: string[] }>(
      '/render/archetypes'
    );
  }

  listRenderAssets(courseId: string) {
    return this.request<{ assets: RenderAsset[] }>(`/render/course/${courseId}`);
  }

  getRenderAsset(assetId: string) {
    return this.request<{ asset: RenderAsset; preview_url: string | null }>(
      `/render/${assetId}`
    );
  }

  reviewRenderAsset(assetId: string, approved: boolean, note?: string) {
    return this.request<{ approved: boolean }>(`/render/${assetId}/review`, {
      method: 'POST',
      body: JSON.stringify({ approved, note: note ?? null }),
    });
  }

  /**
   * POST /render/{id}/regenerate — re-render a concept from an edited prompt.
   *
   * Creates a NEW asset. The video students currently see keeps serving until
   * the revision is approved, so a bad regeneration never leaves the course
   * with nothing for the minutes a re-render takes.
   */
  deleteRenderAsset(assetId: string) {
    return this.request<{ status: string; asset_id: string }>(`/render/${assetId}`, {
      method: 'DELETE',
    });
  }

  regenerateRenderAsset(assetId: string, body: RenderRegenerateBody) {
    return this.request<{ status: string; asset: RenderAsset; replaces: string }>(
      `/render/${assetId}/regenerate`,
      { method: 'POST', body: JSON.stringify(body) }
    );
  }

  requestRender(body: RenderRequestBody) {
    return this.request<{ status: string; asset: RenderAsset }>('/render', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /**
   * GET /render/concept/{course}/{key} — the approved animation for a concept.
   * `asset` is null when nothing has been rendered and approved, which is the
   * normal case, not an error.
   */
  getConceptVideo(courseId: string, conceptKey: string) {
    return this.request<{ asset: ConceptVideoAsset | null }>(
      `/render/concept/${encodeURIComponent(courseId)}/${encodeURIComponent(conceptKey)}`
    );
  }

  getConversations(sessionId: string, limit = 50, offset = 0) {
    return this.request<ConversationsResponse>(
      `${API_ENDPOINTS.SESSIONS_CONVERSATIONS(sessionId)}?limit=${limit}&offset=${offset}`
    );
  }

  getRagTaskStatus(taskId: string) {
    return this.request<TaskStatusResponse>(`/api/backend${API_ENDPOINTS.RAG_STATUS(taskId)}`);
  }

  // ─── Voice (REST, result arrives via WebSocket) ───────────────────────────

  async transcribeVoice(audioBlob: Blob) {
    const formData = new FormData();
    const extension = audioBlob.type.includes('mp4') ? 'm4a'
      : audioBlob.type.includes('ogg') ? 'ogg'
      : audioBlob.type.includes('wav') ? 'wav'
      : 'webm';
    formData.append('file', audioBlob, `recording.${extension}`);
    return this.request<{ transcript: string }>(
      API_ENDPOINTS.RAG_TRANSCRIBE,
      { method: 'POST', body: formData }
    );
  }

  // ─── User Profile ─────────────────────────────────────────────────────────
  getUserProfile() {
    return this.request<UserProfileResponse>(API_ENDPOINTS.USERS_ME);
  }

  /**
   * PATCH /users/me — edit your own profile.
   *
   * One endpoint for students, lecturers and admins. Three role-specific
   * copies would be three places for a field to be missing from one.
   */
  updateProfile(body: UpdateProfileRequest) {
    return this.request<{ status: string; profile: UserProfileResponse }>(
      API_ENDPOINTS.USERS_ME,
      { method: 'PATCH', body: JSON.stringify(body) }
    );
  }

  /**
   * POST /auth/update-password.
   *
   * The current password is required by the API, not just by the form: without
   * it a stolen access token is enough to take an account over permanently.
   */
  changePassword(body: ChangePasswordRequest) {
    return this.request<{ status: string }>(API_ENDPOINTS.AUTH_UPDATE_PASSWORD, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  selectAvatar(avatarId: string) {
    return this.request<AvatarSelectResponse>(API_ENDPOINTS.USERS_AVATAR, {
      method: 'POST',
      body: JSON.stringify({ avatar_id: avatarId } as AvatarSelectRequest),
    });
  }

  updateAvatar(avatarId: string) {
    return this.request<AvatarSelectResponse>(API_ENDPOINTS.USERS_AVATAR_UPDATE, {
      method: 'PATCH',
      body: JSON.stringify({ avatar_id: avatarId } as AvatarSelectRequest),
    });
  }

  // ─── Exams (and the retired pre/post papers) ──────────────────────────────

  createAssessment(payload: {
    course_id: string;
    kind: ExamKind;
    title: string;
    instructions?: string | null;
    time_limit_minutes?: number | null;
    pass_mark?: number | null;
    target_student_ids?: string[];
    opens_at?: string | null;
    closes_at?: string | null;
  }) {
    return this.request<{ status: string; assessment: Assessment }>('/assessments', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  updateAssessment(
    assessmentId: string,
    payload: Partial<Pick<Assessment, 'title' | 'instructions' | 'time_limit_minutes' | 'pass_mark' | 'opens_at' | 'closes_at'>> & {
      untimed?: boolean;
      clear_window?: boolean;
      /** [] = the whole course again. */
      target_student_ids?: string[];
    }
  ) {
    return this.request<{ status: string; assessment: Assessment }>(`/assessments/${assessmentId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  listAssessments(courseId: string) {
    return this.request<{ assessments: Assessment[] }>(`/assessments/course/${courseId}`);
  }

  listAssessmentQuestions(assessmentId: string) {
    return this.request<{ questions: LecturerQuestion[] }>(`/assessments/${assessmentId}/questions`);
  }

  addAssessmentQuestion(assessmentId: string, payload: QuestionCreate) {
    return this.request<{ status: string; question: AssessmentQuestion | null }>(
      `/assessments/${assessmentId}/questions`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  }

  addAssessmentQuestions(assessmentId: string, questions: QuestionCreate[]) {
    return this.request<{ status: string; added: number }>(
      `/assessments/${assessmentId}/questions/bulk`,
      { method: 'POST', body: JSON.stringify({ questions }) }
    );
  }

  /** Replace a question on a draft paper (409 once published). */
  updateAssessmentQuestion(assessmentId: string, questionId: string, payload: QuestionCreate) {
    return this.request<{ status: string; question: AssessmentQuestion }>(
      `/assessments/${assessmentId}/questions/${questionId}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    );
  }

  /** Note an exam-integrity event (left the window, left full screen, paste, copy) for the lecturer. */
  recordExamIntegrity(assessmentId: string, kind: 'left_window' | 'exited_fullscreen' | 'paste' | 'copy') {
    return this.request<{ status: string }>(`/assessments/${assessmentId}/integrity`, {
      method: 'POST', body: JSON.stringify({ kind }),
    });
  }

  deleteAssessmentQuestion(assessmentId: string, questionId: string) {
    return this.request<{ status: string }>(
      `/assessments/${assessmentId}/questions/${questionId}`,
      { method: 'DELETE' }
    );
  }

  /** Reads a PDF/Word paper into DRAFT questions; nothing is saved. */
  importAssessmentQuestions(assessmentId: string, file: File) {
    const formData = new FormData();
    formData.append('file', file, file.name);
    return this.request<{ questions: ImportedQuestion[]; needs_attention: number }>(
      `/assessments/${assessmentId}/import`,
      { method: 'POST', body: formData }
    );
  }

  publishAssessment(assessmentId: string) {
    return this.request<{ status: string; assessment_id: string; questions: number }>(
      `/assessments/${assessmentId}/publish`,
      { method: 'PATCH' }
    );
  }

  getAssessmentResults(assessmentId: string) {
    return this.request<ExamResults>(`/assessments/${assessmentId}/results`);
  }

  getMarkingQueue(assessmentId: string) {
    return this.request<{ items: MarkingItem[] }>(`/assessments/${assessmentId}/marking`);
  }

  confirmMark(attemptId: string, score: number, feedback?: string) {
    return this.request<{ status: string; score: number }>(`/assessments/attempts/${attemptId}`, {
      method: 'PATCH',
      body: JSON.stringify({ score, feedback }),
    });
  }

  releaseResults(assessmentId: string) {
    return this.request<{ status: string }>(`/assessments/${assessmentId}/release`, {
      method: 'POST',
    });
  }

  /** Cohort results for every exam on the course (analytics overview). */
  getExamsSummary(courseId: string) {
    return this.request<{ exams: ExamSummary[] }>(`/assessments/course/${courseId}/summary`);
  }

  /** Data Center: one course dataset as CSV text, for a whole-day UTC date range. */
  downloadCourseData(courseId: string, dataset: DataCenterDataset, start?: string, end?: string) {
    const qs = new URLSearchParams();
    if (start) qs.set('start', start);
    if (end) qs.set('end', end);
    return this.request<{ filename: string; rows: number; /** base64 */ xlsx: string }>(
      `/lecturer/courses/${courseId}/data/${dataset}${qs.toString() ? `?${qs}` : ''}`
    );
  }

  /** Every exam's marks as an .xlsx workbook. Saves it via a temporary link. */
  async downloadExamResults(courseId: string): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/assessments/course/${courseId}/results.xlsx`, {
        headers: this.authHeaders(),
      });
      if (!res.ok) return false;
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement('a'), {
        href: url,
        download: `${courseId}-assessment-results.xlsx`,
      });
      a.click();
      URL.revokeObjectURL(url);
      return true;
    } catch {
      return false;
    }
  }

  listAccommodations(courseId: string) {
    return this.request<{ students: Accommodation[] }>(
      `/assessments/course/${courseId}/accommodations`
    );
  }

  /** Extra minutes on one assessment; students not set here show their usual minutes. */
  listAssessmentExtraTime(assessmentId: string) {
    return this.request<{ students: Accommodation[] }>(`/assessments/${assessmentId}/extra-time`);
  }

  setAssessmentExtraTime(assessmentId: string, studentId: string, extraTimeMinutes: number) {
    return this.request<{ status: string }>(`/assessments/${assessmentId}/extra-time/${studentId}`, {
      method: 'PUT', body: JSON.stringify({ extra_time_minutes: extraTimeMinutes }),
    });
  }

  setExtraTime(courseId: string, studentId: string, extraTimeMinutes: number) {
    return this.request<{ status: string }>(
      `/assessments/course/${courseId}/accommodations/${studentId}`,
      { method: 'PUT', body: JSON.stringify({ extra_time_minutes: extraTimeMinutes }) }
    );
  }

  /** POST /events — an engagement event only the browser can see (see lib/track.ts). */
  trackEvent(body: { event_type: string; course_id: string; session_id: string | null; payload: Record<string, unknown> }) {
    return this.request<{ status: string }>('/events', { method: 'POST', body: JSON.stringify(body) });
  }

  /** Intervention Studio activities assigned to this student, and whether one locks other study. */
  listActivities(courseId: string) {
    return this.request<{ activities: import('@/store/activityStore').Activity[]; locked: boolean }>(
      `/sessions/activities/${courseId}`
    );
  }

  /** Approved concept videos (Manim/Remotion) and published lecture videos on the course. */
  getVideoLibrary(courseId: string) {
    return this.request<{
      videos: { id: string; concept_key: string; topic: string | null; duration_seconds: number | null; url: string }[];
      lectures: { document_id: string; title: string }[];
    }>(`/render/library/${courseId}`);
  }

  /** GET /assessments/available/{course} — the exams this student may sit. */
  listAvailableAssessments(courseId: string) {
    return this.request<{ assessments: AvailableAssessment[]; extra_time_minutes: number }>(
      `/assessments/available/${courseId}`
    );
  }

  /** GET /assessments/{id}/take — questions without the key; starts the clock. */
  takeAssessment(assessmentId: string) {
    return this.request<TakeAssessmentResponse>(`/assessments/${assessmentId}/take`);
  }

  submitAssessment(assessmentId: string, answers: SubmissionItem[]) {
    return this.request<SubmitAssessmentResponse>(`/assessments/${assessmentId}/submit`, {
      method: 'POST',
      body: JSON.stringify({ answers }),
    });
  }

  /** A new draft with the same questions, under this title. */
  reuseAssessment(assessmentId: string, title: string) {
    return this.request<{ assessment: Assessment }>(`/assessments/${assessmentId}/reuse`, {
      method: 'POST', body: JSON.stringify({ title }),
    });
  }

  /** Refused with 409 when students have started or submitted it, unless deleteSubmissions. */
  deleteAssessment(assessmentId: string, deleteSubmissions = false) {
    return this.request<{ status: string }>(
      `/assessments/${assessmentId}${deleteSubmissions ? '?delete_submissions=true' : ''}`,
      { method: 'DELETE' }
    );
  }

  reviewExamIntegrity(assessmentId: string, studentId: string, decision: { integrity_status: 'clear' | 'concern' | 'confirmed'; deduction: number; feedback: string }) {
    return this.request(`/assessments/${assessmentId}/students/${studentId}/integrity-review`, {
      method: 'PATCH', body: JSON.stringify(decision),
    });
  }

  getMyResult(assessmentId: string) {
    return this.request<MyResult>(`/assessments/${assessmentId}/my-result`);
  }

  // ─── Feedback ─────────────────────────────────────────────────────────────
  submitSessionSurvey(payload: SessionSurveyRequest) {
    return this.request<FeedbackResponse>(API_ENDPOINTS.FEEDBACK_SESSION_SURVEY, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  submitUserFeedback(payload: UserFeedbackRequest) {
    return this.request<FeedbackResponse>(API_ENDPOINTS.FEEDBACK_USER, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
}

export const apiClient = new ApiClient(API_BASE_URL);
