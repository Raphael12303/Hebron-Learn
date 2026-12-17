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
import { mobileFetch, setMobileToken } from './src/api';

type Tab = 'Explore' | 'Bookings' | 'Tutor Hub' | 'Profile';

export default function App() {
  const [tab, setTab] = useState<Tab>('Explore');
  const [user, setUser] = useState<any>(null);
  const [tutors, setTutors] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [appointments, setAppointments] = useState<any[]>([]);
  const [hubData, setHubData] = useState<any>(null);

  // Bottom-sheet slot picker state
  const [bookingTutor, setBookingTutor] = useState<any>(null);
  const [sessionDate, setSessionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [openSlots, setOpenSlots] = useState<string[]>([]);
  const [selectedSlots, setSelectedSlots] = useState<string[]>([]);
  const [selectedCourse, setSelectedCourse] = useState('');
  const [venue, setVenue] = useState('CAF 1');

  // Auth form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  async function loadTutors() {
    try {
      const q = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const res = await mobileFetch<{ tutors: any[] }>(`/api/tutors${q}`);
      setTutors(res.tutors);
    } catch (e: any) {
      setStatusMessage(e.message);
    }
  }

  async function loadAppointments() {
    if (!user) return;
    const res = await mobileFetch<{ appointments: any[] }>('/api/appointments');
    setAppointments(res.appointments);
  }

  async function loadTutorHub() {
    if (!user?.hasTutorProfile) return;
    const res = await mobileFetch('/api/tutor/hub');
    setHubData(res);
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
    const res = await mobileFetch<{ openSlots: string[] }>(
      `/api/tutors/${tutor.id}/slots?date=${encodeURIComponent(sessionDate)}`
    );
    setOpenSlots(res.openSlots);
  }

  async function submitBooking() {
    if (!user) {
      setBookingTutor(null);
      setTab('Profile');
      setStatusMessage('Sign in with your @stu.cu.edu.ng account to book.');
      return;
    }
    try {
      await mobileFetch('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          tutorId: bookingTutor.id,
          courseCode: selectedCourse,
          venue,
          sessionDate,
          timeSlots: selectedSlots,
        }),
      });
      setBookingTutor(null);
      setTab('Bookings');
      loadAppointments();
    } catch (e: any) {
      setStatusMessage(e.message);
    }
  }

  async function simulateBankTransfer(appointmentId: number) {
    try {
      await mobileFetch(`/api/payments/${appointmentId}/simulate`, { method: 'POST' });
      loadAppointments();
    } catch (e: any) {
      setStatusMessage(e.message);
    }
  }

  async function signIn() {
    try {
      const res = await mobileFetch<{ token: string; user: any }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: email, password }),
      });
      setMobileToken(res.token);
      setUser(res.user);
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
                  <Text style={styles.cardTitle}>{a.courseCode} · {a.tutorName}</Text>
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
                        onPress={() => simulateBankTransfer(a.id)}
                      >
                        <Text style={styles.btnPrimaryText}>Simulate Transfer</Text>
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
              <Text style={styles.meta}>Sign in with a verified tutor account to manage incoming requests.</Text>
            ) : (
              hubData.appointments.map((req: any) => (
                <View key={req.id} style={styles.card}>
                  <Text style={styles.cardTitle}>{req.studentName} · {req.courseCode}</Text>
                  <Text style={styles.meta}>{req.sessionDate} · {req.timeSlots.join(', ')} · ₦{req.totalCost}</Text>
                  {req.status === 'awaiting_tutor' && (
                    <View style={styles.rowGap}>
                      <TouchableOpacity
                        style={styles.btnPrimary}
                        onPress={async () => {
                          await mobileFetch(`/api/tutor/appointments/${req.id}/respond`, {
                            method: 'POST',
                            body: JSON.stringify({ action: 'accept' }),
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
                <Text style={styles.meta}>{user.department} · {user.hall} Hall ({user.roomNumber})</Text>
                <TouchableOpacity
                  style={styles.btnSecondary}
                  onPress={() => {
                    setMobileToken(null);
                    setUser(null);
                  }}
                >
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

      {/* Bottom Sheet Slot Picker Modal */}
      <Modal visible={Boolean(bookingTutor)} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.sheet}>
            <Text style={styles.cardTitle}>Book {bookingTutor?.fullName}</Text>
            <Text style={styles.meta}>Course: {selectedCourse} · Venue: {venue} · Date: {sessionDate}</Text>
            <View style={styles.slotGrid}>
              {openSlots.map((slot) => {
                const active = selectedSlots.includes(slot);
                return (
                  <TouchableOpacity
                    key={slot}
                    style={[styles.slotBtn, active && styles.slotBtnActive]}
                    onPress={() =>
                      setSelectedSlots((p) => (p.includes(slot) ? p.filter((s) => s !== slot) : [...p, slot]))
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

      {/* Bottom Tab Navigation */}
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
  input: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 12, padding: 12, marginBottom: 12 },
  card: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 16, padding: 14, marginBottom: 12 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowGap: { flexDirection: 'row', gap: 8, marginTop: 10 },
  cardTitle: { fontSize: 15, fontWeight: '700', color: '#0F172A' },
  rate: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  meta: { fontSize: 12, color: '#64748B', marginTop: 4 },
  courses: { fontSize: 12, fontWeight: '600', color: '#1D4ED8', marginTop: 6 },
  statusTag: { fontSize: 11, fontWeight: '700', color: '#1D4ED8', textTransform: 'capitalize' },
  payBox: { marginTop: 10, padding: 10, backgroundColor: '#EFF6FF', borderRadius: 12 },
  btnPrimary: { backgroundColor: '#1D4ED8', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14, alignItems: 'center' },
  btnPrimaryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 12 },
  btnSecondary: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14, alignItems: 'center' },
  btnSecondaryText: { color: '#0F172A', fontWeight: '600', fontSize: 12 },
  modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.5)' },
  sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20 },
  slotGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 14 },
  slotBtn: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  slotBtnActive: { backgroundColor: '#1D4ED8', borderColor: '#1D4ED8' },
  tabBar: { flexDirection: 'row', borderTopWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFFFFF', height: 60 },
  tabItem: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  tabLabel: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  tabLabelActive: { color: '#1D4ED8', fontWeight: '700' },
});
