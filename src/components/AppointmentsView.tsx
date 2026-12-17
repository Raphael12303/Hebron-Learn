import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  RefreshCw,
  Star,
  Timer,
  X,
} from 'lucide-react';
import { BANK_TRANSFER_DETAILS, type AppointmentItem } from '../shared/constants.ts';
import { apiRequest } from '../lib/api.ts';
import { StatusPill, TutorAvatar } from './StatusPill.tsx';

interface AppointmentsViewProps {
  appointments: AppointmentItem[];
  loading: boolean;
  onRefresh: () => void;
  onExploreTutors: () => void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

function useCountdown(deadlineIso: string | null) {
  const [remaining, setRemaining] = useState<string>('');

  useEffect(() => {
    if (!deadlineIso) {
      setRemaining('');
      return;
    }
    const update = () => {
      const diff = new Date(deadlineIso).getTime() - Date.now();
      if (diff <= 0) {
        setRemaining('00:00');
        return;
      }
      const mins = Math.floor(diff / 60000);
      const secs = Math.floor((diff % 60000) / 1000);
      setRemaining(`${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`);
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [deadlineIso]);

  return remaining;
}

function PaymentPanel({
  appt,
  onRefresh,
  onToast,
}: {
  appt: AppointmentItem;
  onRefresh: () => void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}) {
  const countdown = useCountdown(appt.paymentDeadline);
  const [copied, setCopied] = useState(false);
  const [submittingClaim, setSubmittingClaim] = useState(false);

  if (!appt.transaction) return null;

  const bankName = appt.transaction.virtualBankName || BANK_TRANSFER_DETAILS.bankName;
  const accountNumber = appt.transaction.virtualAccountNumber || BANK_TRANSFER_DETAILS.accountNumber;
  const accountName = appt.transaction.virtualAccountName || BANK_TRANSFER_DETAILS.accountName;
  const hasSubmittedPayment = Boolean(appt.transaction.studentPaidAt);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(accountNumber);
      setCopied(true);
      onToast(`Account number ${accountNumber} copied.`);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onToast('Copy failed. Highlight account number manually.', 'error');
    }
  }

  async function handleMarkPaid() {
    setSubmittingClaim(true);
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/payments/${appt.id}/mark-paid`,
        { method: 'POST' }
      );
      onToast(res.message);
      onRefresh();
    } catch (err: any) {
      onToast(err.message, 'error');
      onRefresh();
    } finally {
      setSubmittingClaim(false);
    }
  }

  return (
    <div
      className={`mt-4 rounded-xl border p-4 ${
        hasSubmittedPayment
          ? 'border-amber-200 bg-amber-50/70'
          : 'border-blue-200 bg-blue-50/70'
      }`}
    >
      <div
        className={`flex flex-wrap items-center justify-between gap-2 pb-3 border-b ${
          hasSubmittedPayment ? 'border-amber-200/70' : 'border-blue-200/70'
        }`}
      >
        <div>
          <p className="text-xs font-bold text-slate-900">
            {hasSubmittedPayment
              ? 'Payment Submitted — Awaiting Admin Approval'
              : 'Access Bank Transfer Instructions'}
          </p>
          <p className="text-xs text-slate-700">
            {hasSubmittedPayment
              ? 'An approved admin is checking the Access Bank account and will confirm your booking shortly.'
              : 'Transfer the exact session fee to the Access Bank account below, then click "I Have Paid".'}
          </p>
        </div>
        {hasSubmittedPayment ? (
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-900 border border-amber-200">
            <Clock className="h-3.5 w-3.5 text-amber-600" />
            Pending Admin Check
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-xs font-mono font-bold text-blue-900 border border-blue-200 tabular-nums">
            <Timer className="h-3.5 w-3.5 text-blue-700" />
            {countdown || '30:00'}
          </div>
        )}
      </div>

      <div className="mt-3 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
        <div>
          <span className="text-slate-500 block">Bank Name</span>
          <span className="font-semibold text-slate-900">{bankName}</span>
        </div>
        <div>
          <span className="text-slate-500 block">Account Number</span>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
              {accountNumber}
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-blue-800 border border-blue-200 hover:bg-blue-100 whitespace-nowrap"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
        <div>
          <span className="text-slate-500 block">Account Name</span>
          <span className="font-semibold text-slate-900">{accountName}</span>
        </div>
        <div>
          <span className="text-slate-500 block">Exact Transfer Amount</span>
          <span className="font-mono text-sm font-bold text-blue-900 tabular-nums">
            ₦{appt.transaction.expectedAmount.toLocaleString()}
          </span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <span className="font-mono text-[11px] text-slate-600">
          Transfer Ref: <span className="font-semibold text-slate-900">{appt.transaction.reference}</span>
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {!hasSubmittedPayment ? (
            <button
              type="button"
              onClick={handleMarkPaid}
              disabled={submittingClaim}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {submittingClaim ? 'Submitting...' : 'I Have Paid'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition-colors whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Check Confirmation Status
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function AppointmentsView({
  appointments,
  loading,
  onRefresh,
  onExploreTutors,
  onToast,
}: AppointmentsViewProps) {
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [reviewAppt, setReviewAppt] = useState<AppointmentItem | null>(null);
  const [rating, setRating] = useState<number>(5);
  const [comment, setComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const filtered =
    filterStatus === 'all'
      ? appointments
      : appointments.filter((a) => a.status === filterStatus);

  const todayStr = new Date().toISOString().slice(0, 10);

  async function handleCancel(id: number) {
    try {
      const res = await apiRequest<{ message: string }>(`/api/appointments/${id}/cancel`, {
        method: 'POST',
      });
      onToast(res.message);
      onRefresh();
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  }

  async function handleSubmitReview(e: FormEvent) {
    e.preventDefault();
    if (!reviewAppt) return;
    setSubmittingReview(true);
    try {
      const res = await apiRequest<{ message: string }>(`/api/appointments/${reviewAppt.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ rating, comment }),
      });
      onToast(res.message);
      setReviewAppt(null);
      setComment('');
      setRating(5);
      onRefresh();
    } catch (err: any) {
      onToast(err.message, 'error');
    } finally {
      setSubmittingReview(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">My Appointments</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track tutor confirmations, submit Access Bank transfers, and rate sessions after your lecture date. Appointments clean up automatically 5 days after the lecture date.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-2 self-start rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh Status
        </button>
      </div>

      {/* Filter Bar */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1 w-full sm:w-fit">
        {[
          { key: 'all', label: 'All Bookings' },
          { key: 'awaiting_tutor', label: 'Awaiting Tutor' },
          { key: 'awaiting_payment', label: 'Awaiting Payment' },
          { key: 'confirmed', label: 'Confirmed' },
          { key: 'declined', label: 'Declined / Expired' },
        ].map((tab) => {
          const active =
            filterStatus === tab.key ||
            (tab.key === 'declined' && filterStatus === 'expired');
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilterStatus(tab.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-36 rounded-2xl border border-slate-200 bg-white animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <h3 className="text-base font-bold text-slate-900">No appointments in this view</h3>
          <p className="mt-1 text-sm text-slate-600">
            Discover top-rated peer tutors in your department and lock an hourly study slot.
          </p>
          <button
            type="button"
            onClick={onExploreTutors}
            className="mt-4 rounded-xl bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800"
          >
            Find a Campus Tutor
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((appt) => {
            const isAfterLectureDate = todayStr > appt.sessionDate;
            const canReview =
              appt.status === 'confirmed' && !appt.hasReview && isAfterLectureDate;
            const showDisabledRating =
              !appt.hasReview && !canReview && !['declined', 'expired'].includes(appt.status);

            return (
              <div
                key={appt.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 transition-colors"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3.5">
                    <TutorAvatar name={appt.tutorName} photoData={appt.tutorPhoto} size="md" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-blue-800">
                          {appt.courseCode}
                        </span>
                        <span className="text-slate-300">·</span>
                        <h3 className="text-base font-bold text-slate-900">{appt.tutorName}</h3>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        {appt.sessionDate} · {appt.timeSlots.join(', ')} ({appt.durationHours}h) ·{' '}
                        {appt.venue}
                        {appt.customVenueDetail ? ` (${appt.customVenueDetail})` : ''}
                      </p>
                      <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                        Ref: {appt.bookingRef} · ₦{appt.hourlyRateSnapshot.toLocaleString()}/hr
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:flex-col sm:items-end gap-2">
                    <StatusPill status={appt.status} />
                    <span className="text-base font-bold font-mono text-slate-900 tabular-nums">
                      ₦{appt.totalCost.toLocaleString()}
                    </span>
                  </div>
                </div>

                {appt.status === 'awaiting_payment' && (
                  <PaymentPanel appt={appt} onRefresh={onRefresh} onToast={onToast} />
                )}

                <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">
                    {appt.status === 'awaiting_tutor' &&
                      'Waiting for tutor to accept your session request.'}
                    {appt.status === 'awaiting_payment' &&
                      (appt.transaction?.studentPaidAt
                        ? 'Payment notice sent. Waiting for an admin to verify Access Bank receipt.'
                        : 'Tutor accepted! Transfer to Access Bank (18199907742) and select I Have Paid.')}
                    {appt.status === 'confirmed' &&
                      `Confirmed! Access Bank transfer approved (${appt.transaction?.reference || 'Verified'}).`}
                    {appt.status === 'declined' && 'Tutor declined this slot. Please book another time.'}
                    {appt.status === 'expired' && 'Booking expired or cancelled; slots released.'}
                  </span>

                  <div className="flex items-center gap-2">
                    {['awaiting_tutor', 'awaiting_payment'].includes(appt.status) && (
                      <button
                        type="button"
                        onClick={() => handleCancel(appt.id)}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Cancel Request
                      </button>
                    )}

                    {canReview && (
                      <button
                        type="button"
                        onClick={() => setReviewAppt(appt)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                      >
                        <Star className="h-3.5 w-3.5" />
                        Rate Tutor
                      </button>
                    )}

                    {showDisabledRating && (
                      <button
                        type="button"
                        disabled
                        title={`Rating unlocks after the lecture date (${appt.sessionDate})`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-500 cursor-not-allowed"
                      >
                        <Star className="h-3.5 w-3.5 text-slate-400" />
                        Until after lecture date
                      </button>
                    )}

                    {appt.hasReview && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Rated {appt.reviewRating}/5
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Post-Session Rating Modal */}
      {reviewAppt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">Rate Your Session</h3>
              <button
                type="button"
                onClick={() => setReviewAppt(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 mb-4">
              How was your {reviewAppt.courseCode} tutoring session with{' '}
              <span className="font-semibold text-slate-900">{reviewAppt.tutorName}</span>?
            </p>
            <form onSubmit={handleSubmitReview} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-2">Star Rating</label>
                <div className="flex items-center gap-2">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRating(star)}
                      className="rounded-lg p-1.5 hover:bg-amber-50"
                      aria-label={`${star} stars`}
                    >
                      <Star
                        className={`h-6 w-6 ${
                          star <= rating ? 'fill-amber-500 text-amber-500' : 'text-slate-300'
                        }`}
                      />
                    </button>
                  ))}
                  <span className="ml-2 text-xs font-mono font-bold text-slate-700">{rating}/5</span>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Student Review
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Share how clear the explanations and problem solving were..."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={submittingReview}
                className="w-full rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {submittingReview ? 'Submitting...' : 'Publish Review'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
