'use client';

/**
 * Write to students from the instructor's own email.
 *
 * Opens the message ready-written in their email app or Gmail rather than
 * sending it from Meraki: it comes from an address the student knows, and the
 * answer to "is anything getting in the way?" lands in the instructor's inbox.
 */

import { useState } from 'react';
import toast from 'react-hot-toast';
import { Copy, ExternalLink, Mail } from 'lucide-react';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { useUserStore } from '@/store/userStore';
import type { StudentRef } from '@/types/lecturer';

export interface EmailDraft {
  students: StudentRef[];
  /** They have stopped studying, or never started. */
  quiet: boolean;
}

// Windows hands a mailto: link over as a command line of about 2,000 characters.
const MAX_MAILTO = 2000;
const MAX_GMAIL = 8000;

const field = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-white/15 dark:bg-slate-900';
const action = 'flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10';

export function EmailStudentsDialog({ draft, courseName, onClose }: {
  draft: EmailDraft | null;
  courseName: string;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!draft} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto" data-testid="email-students">
        {draft && <Compose draft={draft} courseName={courseName} />}
      </DialogContent>
    </Dialog>
  );
}

function Compose({ draft: { students, quiet }, courseName }: { draft: EmailDraft; courseName: string }) {
  const me = useUserStore((s) => s.user);
  const addresses = students.flatMap((s) => (s.email ? [s.email] : []));
  const one = students.length === 1 ? students[0] : null;

  const [subject, setSubject] = useState(quiet ? `Checking in about ${courseName}` : `Your progress in ${courseName}`);
  const [body, setBody] = useState(() =>
    [
      one?.name ? `Hello ${one.name.split(' ')[0]},` : 'Hello,',
      quiet
        ? `I have not seen you studying ${courseName} on Meraki lately, and I wanted to check in.`
        : `I wanted to check in on how you are finding ${courseName}.`,
      'Is anything getting in the way? It could be time, internet access, or a topic that feels too hard. Reply to this email and tell me, and I will help where I can.',
      `When you are ready, you can carry on here: ${window.location.origin}/dashboard`,
      [me?.first_name, me?.last_name].filter(Boolean).join(' ') || 'Your instructor',
    ].join('\n\n')
  );

  // Several students go in Bcc, so none of them sees who else was written to.
  const to = addresses.map((a) => encodeURIComponent(a).replace('%40', '@')).join(',');
  const text = `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\n/g, '\r\n'))}`;
  const mailto = one ? `mailto:${to}?${text}` : `mailto:?bcc=${to}&${text}`;
  const gmail = `https://mail.google.com/mail/?view=cm&fs=1&${one ? 'to' : 'bcc'}=${to}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  const copy = async (value: string, what: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${what} copied`);
    } catch {
      toast.error('Could not copy. Select the text and copy it yourself.');
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Email {one ? (one.name ?? one.email ?? 'student') : `${addresses.length} students`}</DialogTitle>
        <DialogDescription>
          {one
            ? `To ${one.email}. `
            : `${students.map((s) => s.name ?? s.email).join(', ')}. They will not see each other’s addresses. `}
          This opens in your own email, so replies come to you. Nothing is sent until you send it there.
        </DialogDescription>
      </DialogHeader>
      <label className="text-sm">
        Subject
        <input value={subject} onChange={(e) => setSubject(e.target.value)} className={field} />
      </label>
      <label className="text-sm">
        Message
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={11} className={field} />
      </label>
      <div className="flex flex-wrap gap-2">
        {mailto.length <= MAX_MAILTO && (
          <a href={mailto} data-testid="email-open-app" className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700">
            <Mail className="h-4 w-4" /> Open in email app
          </a>
        )}
        {gmail.length <= MAX_GMAIL && (
          <a href={gmail} target="_blank" rel="noopener noreferrer" className={action}>
            <ExternalLink className="h-4 w-4" /> Open in Gmail
          </a>
        )}
        <button type="button" onClick={() => void copy(addresses.join(', '), one ? 'Address' : 'Addresses')} className={action}>
          <Copy className="h-4 w-4" /> Copy {one ? 'address' : 'addresses'}
        </button>
        <button type="button" onClick={() => void copy(body, 'Message')} className={action}>
          <Copy className="h-4 w-4" /> Copy message
        </button>
      </div>
      {mailto.length > MAX_MAILTO && (
        <p className="text-xs text-slate-500">
          This is too long to open straight in an email app. Copy the addresses into Bcc and paste the message.
        </p>
      )}
    </>
  );
}
