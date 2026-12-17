import { useEffect, useState, type FormEvent } from 'react';
import { Calendar, CheckCircle2, Lock, MapPin, Star, X } from 'lucide-react';
import {
  VENUES,
  type ReviewItem,
  type TutorCardData,
  type UserProfile,
} from '../shared/constants.ts';
import { apiRequest } from '../lib/api.ts';
import { TutorAvatar } from './StatusPill.tsx';

interface TutorBookingModalProps {
  tutorId: number | null;
  currentUser: UserProfile | null;
  onClose: () => void;
  onRequireAuth: () => void;
  onBooked: () => void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

function getDefaultDateString() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

export function TutorBookingModal({
  tutorId,
  currentUser,
  onClose,
  onRequireAuth,
  onBooked,
  onToast,
}: TutorBookingModalProps) {
  const [tutor, setTutor] = useState<TutorCardData | null>(null);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [loadingTutor, setLoadingTutor] = useState(false);

  const [courseCode, setCourseCode] = useState('');
  const [venue, setVenue] = useState<string>(VENUES[0]);
  const [customVenueDetail, setCustomVenueDetail] = useState('');
  const [sessionDate, setSessionDate] = useState(getDefaultDateString);
  const [notes, setNotes] = useState('');

  const [openSlots, setOpenSlots] = useState<string[]>([]);
  const [bookedSlots, setBookedSlots] = useState<string[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlots, setSelectedSlots] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!tutorId) return;
    setLoadingTutor(true);
    setError('');
    setSelectedSlots([]);
    apiRequest<{ tutor: TutorCardData; reviews: ReviewItem[] }>(`/api/tutors/${tutorId}`)
      .then((res) => {
        setTutor(res.tutor);
        setReviews(res.reviews);
        setCourseCode(res.tutor.courses[0] || '');
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoadingTutor(false));
  }, [tutorId]);

  useEffect(() => {
    if (!tutorId || !sessionDate) return;
    setLoadingSlots(true);
    setSelectedSlots([]);
    apiRequest<{ openSlots: string[]; bookedSlots: string[] }>(
      `/api/tutors/${tutorId}/slots?date=${encodeURIComponent(sessionDate)}`
    )
      .then((res) => {
        setOpenSlots(res.openSlots);
        setBookedSlots(res.bookedSlots);
      })
      .catch(() => {
        setOpenSlots([]);
        setBookedSlots([]);
      })
      .finally(() => setLoadingSlots(false));
  }, [tutorId, sessionDate]);

  if (!tutorId) return null;

  function toggleSlot(slot: string) {
    setSelectedSlots((prev) => {
      if (prev.includes(slot)) return prev.filter((s) => s !== slot);
      if (prev.length >= 4) {
        onToast('Maximum 4 hours per single booking.', 'error');
        return prev;
      }
      return [...prev, slot].sort();
    });
  }

  async function handleSubmitBooking(e: FormEvent) {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    if (!tutor) return;
    if (selectedSlots.length === 0) {
      setError('Select at least one open hourly time slot.');
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ bookingRef: string; totalCost: number }>('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          tutorId: tutor.id,
          courseCode,
          venue,
          customVenueDetail: venue === 'Custom Room' ? customVenueDetail : null,
          sessionDate,
          timeSlots: selectedSlots,
          notes,
        }),
      });
      onToast(
        `Request ${res.bookingRef} sent! Total: ₦${res.totalCost.toLocaleString()}. Waiting for tutor acceptance.`
      );
      onBooked();
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  const totalCost = tutor ? tutor.hourlyRate * selectedSlots.length : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 sm:p-4 backdrop-blur-xs">
      <div className="w-full max-w-4xl rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <h2 className="text-lg font-bold text-slate-900">Tutor Profile & Conflict-Free Booking</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close booking modal"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {loadingTutor || !tutor ? (
          <div className="p-8 space-y-4">
            <div className="h-16 w-2/3 rounded-xl bg-slate-100 animate-pulse" />
            <div className="h-40 rounded-xl bg-slate-100 animate-pulse" />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            {/* Left column: Tutor Bio, Courses, Reviews */}
            <div className="lg:col-span-5 p-6 space-y-5">
              <div className="flex items-start gap-4">
                <TutorAvatar name={tutor.fullName} photoData={tutor.photoData} size="lg" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-lg font-bold text-slate-900 truncate">{tutor.fullName}</h3>
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {tutor.department} · {tutor.level}L · {tutor.hall} Hall
                  </p>
                  <div className="mt-2 flex items-center gap-3 text-sm">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-900 tabular-nums">
                      <Star className="h-4 w-4 fill-amber-500 text-amber-500" />
                      {tutor.avgRating > 0 ? tutor.avgRating.toFixed(1) : 'New'}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-xs text-slate-600 tabular-nums">
                      {tutor.reviewCount} verified {tutor.reviewCount === 1 ? 'review' : 'reviews'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-medium text-slate-500">Hourly Session Rate</span>
                  <span className="text-xl font-bold font-mono text-slate-900 tabular-nums">
                    ₦{tutor.hourlyRate.toLocaleString()}
                    <span className="text-xs font-sans font-normal text-slate-500">/hr</span>
                  </span>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-slate-500 mb-1.5">About Tutor</h4>
                <p className="text-sm text-slate-700 leading-relaxed">{tutor.bio}</p>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-slate-500 mb-1.5">Courses Covered</h4>
                <p className="text-sm font-mono font-medium text-blue-800">
                  {tutor.courses.join(' · ')}
                </p>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-slate-500 mb-2">Student Reviews</h4>
                {reviews.length === 0 ? (
                  <p className="text-xs text-slate-500">No student reviews yet. Be the first after your session!</p>
                ) : (
                  <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                    {reviews.map((rev) => (
                      <div key={rev.id} className="rounded-xl border border-slate-200 p-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-900">
                            {rev.studentName} · {rev.studentHall} Hall
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono font-semibold text-amber-700">
                            <Star className="h-3.5 w-3.5 fill-amber-500 text-amber-500" />
                            {rev.rating}.0
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">{rev.comment}</p>
                        <p className="mt-1 text-[11px] font-mono text-slate-400">{rev.courseCode}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right column: Interactive Slot Picker & Cost Summary */}
            <form onSubmit={handleSubmitBooking} className="lg:col-span-7 p-6 space-y-4">
              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Target Course</label>
                  <select
                    value={courseCode}
                    onChange={(e) => setCourseCode(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono focus:border-blue-600 focus:outline-none"
                  >
                    {tutor.courses.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Session Date</label>
                  <div className="relative">
                    <Calendar className="h-4 w-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                    <input
                      type="date"
                      required
                      min={getDefaultDateString()}
                      value={sessionDate}
                      onChange={(e) => setSessionDate(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2.5 text-sm font-mono focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Campus Venue</label>
                  <div className="relative">
                    <MapPin className="h-4 w-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                    <select
                      value={venue}
                      onChange={(e) => setVenue(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
                    >
                      {VENUES.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {venue === 'Custom Room' ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Custom Room Details
                    </label>
                    <input
                      type="text"
                      required
                      value={customVenueDetail}
                      onChange={(e) => setCustomVenueDetail(e.target.value)}
                      placeholder="e.g. CST Lecture Theatre 2"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Topic / Note (Optional)
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. Past questions for Ch. 3"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold text-slate-700">
                    Available 1-Hour Slots ({sessionDate})
                  </label>
                  {bookedSlots.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                      <Lock className="h-3 w-3" /> {bookedSlots.length} locked by active bookings
                    </span>
                  )}
                </div>

                {loadingSlots ? (
                  <div className="grid grid-cols-4 gap-2">
                    {[1, 2, 3, 4].map((n) => (
                      <div key={n} className="h-10 rounded-lg bg-slate-100 animate-pulse" />
                    ))}
                  </div>
                ) : openSlots.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-600">
                    No open slots remaining on {sessionDate}. Try another day of the week.
                  </div>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {openSlots.map((slot) => {
                      const active = selectedSlots.includes(slot);
                      return (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => toggleSlot(slot)}
                          className={`rounded-xl border px-3 py-2.5 text-xs font-mono font-semibold transition-colors whitespace-nowrap ${
                            active
                              ? 'border-blue-700 bg-blue-700 text-white'
                              : 'border-slate-200 bg-white text-slate-800 hover:border-blue-400 hover:bg-blue-50'
                          }`}
                        >
                          {slot}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Transparent Booking Summary */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>Selected Duration</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {selectedSlots.length} {selectedSlots.length === 1 ? 'hour' : 'hours'}
                    {selectedSlots.length > 0 ? ` (${selectedSlots.join(', ')})` : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>Rate Calculation</span>
                  <span className="font-mono tabular-nums">
                    ₦{tutor.hourlyRate.toLocaleString()} × {selectedSlots.length}
                  </span>
                </div>
                <div className="border-t border-slate-200 pt-2 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">Total Session Cost</span>
                  <span className="text-lg font-bold font-mono text-blue-800 tabular-nums">
                    ₦{totalCost.toLocaleString()}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || selectedSlots.length === 0}
                className="w-full rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 transition-colors"
              >
                {currentUser
                  ? submitting
                    ? 'Locking Slots...'
                    : `Request Booking (₦${totalCost.toLocaleString()})`
                  : 'Sign In to Book Session'}
              </button>
              <p className="text-[11px] text-slate-500 text-center">
                Slots lock immediately upon request. Once the tutor accepts, you get 30 minutes to complete automated bank transfer.
              </p>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
