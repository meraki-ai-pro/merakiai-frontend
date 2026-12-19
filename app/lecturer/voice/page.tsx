import { redirect } from 'next/navigation';

/** "Your voice" now lives in each course's Settings tab; old links still land somewhere useful. */
export default function LecturerVoicePage() {
  redirect('/lecturer');
}
