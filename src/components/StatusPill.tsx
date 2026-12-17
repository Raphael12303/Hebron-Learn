import { CheckCircle2, Clock, CreditCard, XCircle } from 'lucide-react';
import type { AppointmentStatus } from '../shared/constants.ts';

export function StatusPill({ status }: { status: AppointmentStatus }) {
  switch (status) {
    case 'awaiting_tutor':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 border border-amber-200 whitespace-nowrap shrink-0">
          <Clock className="h-3.5 w-3.5 text-amber-600" />
          Awaiting Tutor
        </span>
      );
    case 'awaiting_payment':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 border border-blue-200 whitespace-nowrap shrink-0">
          <CreditCard className="h-3.5 w-3.5 text-blue-600" />
          Awaiting Payment
        </span>
      );
    case 'confirmed':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 border border-emerald-200 whitespace-nowrap shrink-0">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          Confirmed
        </span>
      );
    case 'declined':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800 border border-red-200 whitespace-nowrap shrink-0">
          <XCircle className="h-3.5 w-3.5 text-red-600" />
          Declined
        </span>
      );
    case 'expired':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-red-50 px-2.5 py-1 text-xs font-medium text-red-800 border border-red-200 whitespace-nowrap shrink-0">
          <XCircle className="h-3.5 w-3.5 text-red-600" />
          Expired
        </span>
      );
  }
}

const AVATAR_TONES = [
  'bg-blue-900 text-white',
  'bg-violet-900 text-white',
  'bg-slate-900 text-white',
  'bg-indigo-900 text-white',
  'bg-emerald-900 text-white',
];

export function TutorAvatar({
  name,
  photoData,
  size = 'md',
}: {
  name: string;
  photoData?: string | null;
  size?: 'sm' | 'md' | 'lg';
}) {
  const sizeClass =
    size === 'lg'
      ? 'h-16 w-16 text-lg'
      : size === 'sm'
        ? 'h-9 w-9 text-xs'
        : 'h-12 w-12 text-sm';

  if (photoData && photoData.startsWith('data:image/')) {
    return (
      <img
        src={photoData}
        alt={name}
        referrerPolicy="no-referrer"
        className={`${sizeClass} rounded-xl object-cover border border-slate-200 shrink-0`}
      />
    );
  }

  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const toneIndex =
    name.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % AVATAR_TONES.length;

  return (
    <div
      aria-label={name}
      className={`${sizeClass} ${AVATAR_TONES[toneIndex]} rounded-xl flex items-center justify-center font-display font-bold tracking-tight shrink-0`}
    >
      {initials || 'HL'}
    </div>
  );
}
