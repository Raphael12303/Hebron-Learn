import React, { useEffect, useState } from 'react';
import {
  FlatList,
  Modal,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import bcrypt from 'bcryptjs';
import { getMobileSupabase } from './src/api';

type Tab = 'Explore' | 'Bookings' | 'Tutor Hub' | 'Profile';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const BANK_DETAILS = {
  bankName: 'Access Bank',
  accountNumber: '18199907742',
  accountName: 'Hebron Learn Campus Escrow',
};

function parseJsonSafe<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val !== 'string') return val as T;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [tab, setTab] = useState<Tab>('Explore');
  const [user, setUser] = useState<any>(null);
  const [tutors, setTutors] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [appointments, setAppointments] = useState<any[]>([]);
  const [hubData, setHubData] = useState<any>(null);

  const [bookingTutor, setBookingTutor] = useState<any>(null);
  const [sessionDate, setSessionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [openSlots, setOpenSlots] = useState<string[]>([]);
  const [selectedSlots, setSelectedSlots] = useState<string[]>([]);
  const [selectedCourse, setSelectedCourse] = useState('');
  const [venue] = useState('CAF 1');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  async function loadTutors() {
    try {
      const supabase = getMobileSupabase();
      const { data: profiles, error } = await supabase
        .from('tutor_profiles')
        .select('*')
        .eq('is_active', 1);
      if (error) throw error;
      const userIds = Array.from(new Set((profiles || []).map((p) => p.user_id)));
      const { data: users } = userIds.length
        ? await supabase
            .from('users')
            .select('id, username, full_name, email, department, level')
            .in('id', userIds)
        : { data: [] as any[] };
      const userMap = new Map((users || []).map((u) => [u.id, u]));

      let list = (profiles || [])
        .map((p) => {
          const u = userMap.get(p.user_id);
          if (!u) return null;
          return {
            id: p.id,
            userId: p.user_id,
            fullName: u.full_name,
            department: u.department,
            hall: p.hall,
            hourlyRate: Number(p.hourly_rate),
            avgRating: Number(p.avg_rating || 0),
            courses: parseJsonSafe<string[]>(p.courses_json, []),
            weeklyAvailability: parseJsonSafe<Record<string, string[]>>(
              p.weekly_availability_json,
              {}
            ),
          };
        })
        .filter(Boolean) as any[];

      const q = search.trim().toLowerCase();
      if (q) {
        list = list.filter(
          (t) =>
            t.fullName.toLowerCase().includes(q) ||
            t.department.toLowerCase().includes(q) ||
            t.courses.some((c: string) => c.toLowerCase().includes(q))
        );
      }
      setTutors(list);
    } catch (e: any) {
      setStatusMessage(e.message);
    }
  }

  async function loadAppointments() {
    if (!user) return;
    try {
      const supabase = getMobileSupabase();
      const { data: appts } = await supabase
        .from('appointments')
        .select('*')
        .eq('student_id', user.id)
        .order('created_at', { ascending: false });
      const apptIds = (appts || []).map((a) => a.id);
      const tutorIds = Array.from(new Set((appts || []).map((a) => a.tutor_id)));
      const [{ data: tps }, { data: txns }] = await Promise.all([
        tutorIds.length
          ? supabase.from('tutor_profiles').select('id, user_id').in('id', tutorIds)
          : Promise.resolve({ data: [] as any[] }),
        apptIds.length
          ? supabase.from('transactions').select('*').in('appointment_id', apptIds)
          : Promise.resolve({ data: [] as any[] }),
      ]);
      const tpUserIds = Array.from(new Set((tps || []).map((t) => t.user_id)));
      const { data: tutorUsers } = tpUserIds.length
        ? await supabase.from('users').select('id, full_name').in('id', tpUserIds)
        : { data: [] as any[] };
      const uMap = new Map((tutorUsers || []).map((u) => [u.id, u.full_name]));
      const tpMap = new Map((tps || []).map((t) => [t.id, uMap.get(t.user_id) || 'Tutor']));
      const txnMap = new Map((txns || []).map((t) => [t.appointment_id, t]));

      setAppointments(
        (appts || []).map((a) => {
          const txn = txnMap.get(a.id);
          return {
            id: a.id,
            courseCode: a.course_code,
            tutorName: tpMap.get(a.tutor_id) || 'Tutor',
            sessionDate: a.session_date,
            timeSlots: parseJsonSafe<string[]>(a.time_slots_json, []),
            totalCost: Number(a.total_cost),
            status: a.status,
            transaction: txn
              ? {
                  virtualBankName: txn.virtual_bank_name,
                  virtualAccountNumber: txn.virtual_account_number,
                  studentPaidAt: txn.student_paid_at,
                }
              : null,
          };
        })
      );
    } catch (e: any) {
      setStatusMessage(e.message);
    }
  }

  async function loadTutorHub() {
    if (!user?.hasTutorProfile || !user?.tutorProfileId) return;
    try {
      const supabase = getMobileSupabase();
      const { data: appts } = await supabase
        .from('appointments')
        .select('*')
        .eq('tutor_id', user.tutorProfileId)
        .order('created_at', { ascending: false });
      const stuIds = Array.from(new Set((appts || []).map((a) => a.student_id)));
      const { data: students } = stuIds.length
        ? await supabase.from('users').select('id, full_name').in('id', stuIds)
        : { data: [] as any[] };
      const stuMap = new Map((students || []).map((s) => [s.id, s.full_name]));
      setHubData({
        appointments: (appts || []).map((a) => ({
          id: a.id,
          bookingRef: a.booking_ref,
          studentName: stuMap.get(a.student_id) || 'Student',
          courseCode: a.course_code,
          sessionDate: a.session_date,
          timeSlots: parseJsonSafe<string[]>(a.time_slots_json, []),
          totalCost: Number(a.total_cost),
          status: a.status,
        })),
      });
    } catch (e: any) {
      setStatusMessage(e.message);
    }
  }

  useEffect(() => {
    loadTutors();
  }, [search]);

  useEffect(() => {
    if (user) {
      loadAppointments();
      loadTutorHub();
    }
  }, [user]);

  async function openSlotSheet(tutor: any) {
    setBookingTutor(tutor);
    setSelectedCourse(tutor.courses[0] || '');
    setSelectedSlots([]);
    try {
      const supabase = getMobileSupabase();
      const [{ data: override }, { data: bookings }] = await Promise.all([
        supabase
          .from('availability_overrides')
          .select('slots_json')
          .eq('tutor_id', tutor.id)
          .eq('override_date', sessionDate)
          .maybeSingle(),
        supabase
          .from('appointments')
          .select('time_slots_json')
          .eq('tutor_id', tutor.id)
          .eq('session_date', sessionDate)
          .in('status', ['awaiting_tutor', 'awaiting_payment', 'confirmed']),
      ]);
      const [y, m, d] = sessionDate.split('-').map(Number);
      const dayKey = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] || 'Mon';
      const scheduled = override
        ? parseJsonSafe<string[]>(override.slots_json, [])
        : tutor.weeklyAvailability[dayKey] || [];
      const booked = new Set<string>();
      for (const b of bookings || []) {
        for (const s of parseJsonSafe<string[]>(b.time_slots_json, [])) booked.add(s);
      }
      setOpenSlots(scheduled.filter((s: string) => !booked.has(s)));
    } catch (e: any) {
      setStatusMessage(e.message);
    }
  }

  async function submitBooking() {
    if (!user) {
      setBookingTutor(null);
      setTab('Profile');
      setStatusMessage('Sign in with your @stu.cu.edu.ng account to book.');
      return;
    }
    try {
      const supabase = getMobileSupabase();
      const bookingRef = `HL-${Date.now().toString(36).toUpperCase()}`;
      const durationHours = selectedSlots.length;
      const totalCost = bookingTutor.hourlyRate * durationHours;
      const { error } = await supabase.from('appointments').insert({
        booking_ref: bookingRef,
        student_id: user.id,
        tutor_id: bookingTutor.id,
        course_code: selectedCourse,
        venue,
        session_date: sessionDate,
        time_slots_json: JSON.stringify(selectedSlots),
        duration_hours: durationHours,
        hourly_rate_snapshot: bookingTutor.hourlyRate,
        total_cost: totalCost,
        status: 'awaiting_tutor',
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      setBookingTutor(null);
      setTab('Bookings');
      loadAppointments();
    } catch (e: any) {
      setStatusMessage(e.message);
    }
  }

  async function markTransferPaid(appointmentId: number) {
    try {
      const supabase = getMobileSupabase();
      const nowIso = new Date().toISOString();
      await supabase
        .from('transactions')
        .update({
          student_paid_at: nowIso,
          virtual_account_number: BANK_DETAILS.accountNumber,
          virtual_bank_name: BANK_DETAILS.bankName,
          virtual_account_name: BANK_DETAILS.accountName,
          gateway_provider: 'access_bank_manual',
        })
        .eq('appointment_id', appointmentId);
      await supabase
        .from('appointments')
        .update({ payment_deadline: null, updated_at: nowIso })
        .eq('id', appointmentId);
      loadAppointments();
    } catch (e: any) {
      setStatusMessage(e.message);
    }
  }

  async function signIn() {
    try {
      const supabase = getMobileSupabase();
      const id = email.trim().toLowerCase();
      const escaped = id.replace(/[\\%_]/g, '\\$&');
      const [{ data: byEmail }, { data: byUsername }] = await Promise.all([
        supabase.from('users').select('*').ilike('email', escaped).limit(5),
        supabase.from('users').select('*').ilike('username', escaped).limit(5),
      ]);
      const candidates = [...(byEmail || []), ...(byUsername || [])];
      let found: any = null;
      for (const candidate of candidates) {
        const stored = typeof candidate?.password_hash === 'string' ? candidate.password_hash.trim() : '';
        if (!stored || stored === '[REDACTED]') continue;
        const ok = stored.startsWith('$2')
          ? await bcrypt.compare(password, stored.replace(/^\$2[xy]\$/, '$2b$'))
          : password === stored;
        if (ok) {
          found = candidate;
          break;
        }
      }
      if (!found) {
        throw new Error('Invalid credentials.');
      }
      const { data: tp } = await supabase
        .from('tutor_profiles')
        .select('id')
        .eq('user_id', found.id)
        .maybeSingle();
      setUser({
        id: found.id,
        fullName: found.full_name,
        email: found.email,
        department: found.department,
        hall: found.hall,
        roomNumber: found.room_number,
        hasTutorProfile: Boolean(tp),
        tutorProfileId: tp?.id || null,
      });
      setStatusMessage('');
      setTab('Explore');
    } catch (e: any) {
      setStatusMessage(e.message);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.brand}>Hebron Learn</Text>
        <Text style={styles.subtitle}>
          {user ? `${user.hall} Hall · ${user.department}` : 'Campus Peer Tutoring'}
        </Text>
      </View>

      {!!statusMessage && <Text style={styles.banner}>{statusMessage}</Text>}

      <View style={styles.content}>
        {tab === 'Explore' && (
          <>
            <TextInput
              style={styles.input}
              placeholder="Search course (GET220, EIE221) or tutor..."
              value={search}
              onChangeText={setSearch}
            />
            <FlatList
              data={tutors}
              keyExtractor={(item) => String(item.id)}
              renderItem={({ item }) => (
                <TouchableOpacity style={styles.card} onPress={() => openSlotSheet(item)}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.cardTitle}>{item.fullName}</Text>
                    <Text style={styles.rate}>₦{item.hourlyRate}/hr</Text>
                  </View>
                  <Text style={styles.meta}>
                    {item.department} · {item.hall} Hall · ★ {item.avgRating || 'New'}
                  </Text>
                  <Text style={styles.courses}>{item.courses.join(' · ')}</Text>
                </TouchableOpacity>
              )}
            />
          </>
        )}

        {tab === 'Bookings' && (
          <ScrollView>
            {appointments.map((a) => (
              <View key={a.id} style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>
                    {a.courseCode} · {a.tutorName}
                  </Text>
                  <Text style={styles.statusTag}>{a.status.replace('_', ' ')}</Text>
                </View>
                <Text style={styles.meta}>
                  {a.sessionDate} · {a.timeSlots.join(', ')} · ₦{a.totalCost}
                </Text>
                {a.status === 'awaiting_payment' && a.transaction && (
                  <View style={styles.payBox}>
                    <Text style={styles.meta}>
                      {a.transaction.virtualBankName}: {a.transaction.virtualAccountNumber}
                    </Text>
                    <View style={styles.rowGap}>
                      <TouchableOpacity
                        style={styles.btnSecondary}
                        onPress={() => Clipboard.setStringAsync(a.transaction.virtualAccountNumber)}
                      >
                        <Text style={styles.btnSecondaryText}>Copy Account</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.btnPrimary}
                        onPress={() => markTransferPaid(a.id)}
                      >
                        <Text style={styles.btnPrimaryText}>I Have Paid</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}
              </View>
            ))}
          </ScrollView>
        )}

        {tab === 'Tutor Hub' && (
          <ScrollView>
            {!hubData ? (
              <Text style={styles.meta}>
                Sign in with a verified tutor account to manage incoming requests.
              </Text>
            ) : (
              hubData.appointments.map((req: any) => (
                <View key={req.id} style={styles.card}>
                  <Text style={styles.cardTitle}>
                    {req.studentName} · {req.courseCode}
                  </Text>
                  <Text style={styles.meta}>
                    {req.sessionDate} · {req.timeSlots.join(', ')} · ₦{req.totalCost}
                  </Text>
                  {req.status === 'awaiting_tutor' && (
                    <View style={styles.rowGap}>
                      <TouchableOpacity
                        style={styles.btnPrimary}
                        onPress={async () => {
                          const supabase = getMobileSupabase();
                          const deadline = new Date(Date.now() + 30 * 60 * 1000).toISOString();
                          await supabase
                            .from('appointments')
                            .update({
                              status: 'awaiting_payment',
                              payment_deadline: deadline,
                              updated_at: new Date().toISOString(),
                            })
                            .eq('id', req.id);
                          await supabase.from('transactions').insert({
                            appointment_id: req.id,
                            reference: `HL-PAY-${req.bookingRef}`,
                            virtual_account_number: BANK_DETAILS.accountNumber,
                            virtual_bank_name: BANK_DETAILS.bankName,
                            virtual_account_name: BANK_DETAILS.accountName,
                            expected_amount: req.totalCost,
                            paid_amount: 0,
                            status: 'pending',
                            gateway_provider: 'access_bank_manual',
                            webhook_signature_valid: 0,
                            booking_ref_snapshot: req.bookingRef,
                            course_code_snapshot: req.courseCode,
                            student_name_snapshot: req.studentName,
                            tutor_name_snapshot: user.fullName,
                          });
                          loadTutorHub();
                        }}
                      >
                        <Text style={styles.btnPrimaryText}>Accept</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              ))
            )}
          </ScrollView>
        )}

        {tab === 'Profile' && (
          <View style={styles.card}>
            {user ? (
              <>
                <Text style={styles.cardTitle}>{user.fullName}</Text>
                <Text style={styles.meta}>{user.email}</Text>
                <Text style={styles.meta}>
                  {user.department} · {user.hall} Hall ({user.roomNumber})
                </Text>
                <TouchableOpacity style={styles.btnSecondary} onPress={() => setUser(null)}>
                  <Text style={styles.btnSecondaryText}>Sign Out</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <Text style={styles.cardTitle}>Student Sign In</Text>
                <TextInput
                  style={styles.input}
                  placeholder="@stu.cu.edu.ng email"
                  autoCapitalize="none"
                  value={email}
                  onChangeText={setEmail}
                />
                <TextInput
                  style={styles.input}
                  placeholder="Password"
                  secureTextEntry
                  value={password}
                  onChangeText={setPassword}
                />
                <TouchableOpacity style={styles.btnPrimary} onPress={signIn}>
                  <Text style={styles.btnPrimaryText}>Sign In</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}
      </View>

      <Modal visible={Boolean(bookingTutor)} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.sheet}>
            <Text style={styles.cardTitle}>Book {bookingTutor?.fullName}</Text>
            <Text style={styles.meta}>
              Course: {selectedCourse} · Venue: {venue} · Date: {sessionDate}
            </Text>
            <View style={styles.slotGrid}>
              {openSlots.map((slot) => {
                const active = selectedSlots.includes(slot);
                return (
                  <TouchableOpacity
                    key={slot}
                    style={[styles.slotBtn, active && styles.slotBtnActive]}
                    onPress={() =>
                      setSelectedSlots((p) =>
                        p.includes(slot) ? p.filter((s) => s !== slot) : [...p, slot]
                      )
                    }
                  >
                    <Text style={active ? styles.btnPrimaryText : styles.btnSecondaryText}>{slot}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.rowGap}>
              <TouchableOpacity style={styles.btnSecondary} onPress={() => setBookingTutor(null)}>
                <Text style={styles.btnSecondaryText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btnPrimary} onPress={submitBooking}>
                <Text style={styles.btnPrimaryText}>
                  Book ({selectedSlots.length}h · ₦{(bookingTutor?.hourlyRate || 0) * selectedSlots.length})
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <View style={styles.tabBar}>
        {(['Explore', 'Bookings', 'Tutor Hub', 'Profile'] as Tab[]).map((t) => (
          <TouchableOpacity key={t} style={styles.tabItem} onPress={() => setTab(t)}>
            <Text style={[styles.tabLabel, tab === t && styles.tabLabelActive]}>{t}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  header: { backgroundColor: '#FFFFFF', padding: 16, borderBottomWidth: 1, borderColor: '#E2E8F0' },
  brand: { fontSize: 20, fontWeight: '800', color: '#0B5ED7' },
  subtitle: { fontSize: 12, color: '#64748B', marginTop: 2 },
  banner: { backgroundColor: '#FEF3C7', color: '#92400E', padding: 10, fontSize: 12 },
  content: { flex: 1, padding: 16 },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowGap: { flexDirection: 'row', gap: 8, marginTop: 10 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  rate: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  meta: { fontSize: 12, color: '#64748B', marginTop: 4 },
  courses: { fontSize: 12, fontWeight: '600', color: '#1D4ED8', marginTop: 6 },
  statusTag: { fontSize: 11, fontWeight: '700', color: '#1D4ED8', textTransform: 'capitalize' },
  payBox: { marginTop: 10, padding: 10, backgroundColor: '#EFF6FF', borderRadius: 12 },
  btnPrimary: {
    backgroundColor: '#1D4ED8',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  btnPrimaryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
  btnSecondary: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  btnSecondaryText: { color: '#0F172A', fontWeight: '600', fontSize: 12 },
  modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.5)' },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
  },
  slotGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 14 },
  slotBtn: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  slotBtnActive: { backgroundColor: '#1D4ED8', borderColor: '#1D4ED8' },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    height: 60,
  },
  tabItem: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  tabLabel: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  tabLabelActive: { color: '#1D4ED8', fontWeight: '700' },
});
