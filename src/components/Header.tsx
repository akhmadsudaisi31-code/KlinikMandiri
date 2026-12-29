import React, { useState, useRef, useCallback, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import toast from 'react-hot-toast';
import { Notification } from '../types';
import { startNotificationLoop, stopNotificationLoop } from '../utils/audio';
import { isDentalClinicType } from '../utils/clinic';
import { formatValidUntil, formatWibSafe } from '../utils/date';
import { broadcastPatientQueueUpdate, subscribeDataSync } from '../utils/dataSync';
import { useFeatures } from '../hooks/useFeatures';
import { useClickOutside } from '../hooks/useClickOutside';

interface BroadcastItem {
  id: string;
  message: string;
  createdAt: string;
}

interface BroadcastInboxState {
  readIds: string[];
  deletedIds: string[];
}

function Header() {
  const { user, logout } = useAuth();
  const { isFeatureEnabled } = useFeatures();
  const navigate = useNavigate();
  const location = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [isBroadcastOpen, setIsBroadcastOpen] = useState(false);
  const [selectedBroadcast, setSelectedBroadcast] = useState<BroadcastItem | null>(null);
  const [broadcasts, setBroadcasts] = useState<BroadcastItem[]>([]);
  const [inboxState, setInboxState] = useState<BroadcastInboxState>({ readIds: [], deletedIds: [] });
  const broadcastRef = useRef<HTMLDivElement>(null);
  const { theme, toggleTheme } = useTheme();
  const isDentalClinic = isDentalClinicType(user?.clinicType);
  const processedNotifs = React.useRef<Set<string>>(new Set());

  const closeBroadcast = useCallback(() => setIsBroadcastOpen(false), []);
  useClickOutside(broadcastRef, closeBroadcast);

  const storageKey = user?.uid ? `broadcast_inbox_${user.uid}` : null;

  useEffect(() => {
    if (!storageKey) return;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        setInboxState({
          readIds: Array.isArray(parsed?.readIds) ? parsed.readIds : [],
          deletedIds: Array.isArray(parsed?.deletedIds) ? parsed.deletedIds : [],
        });
      } else {
        setInboxState({ readIds: [], deletedIds: [] });
      }
    } catch {
      setInboxState({ readIds: [], deletedIds: [] });
    }
  }, [storageKey]);

  const updateInboxState = (next: BroadcastInboxState) => {
    setInboxState(next);
    if (storageKey) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Abaikan jika storage penuh
      }
    }
  };

  useEffect(() => {
    if (!user || user.isAdmin === 1) {
      setBroadcasts([]);
      return;
    }
    api.get('/broadcast')
      .then((res: any) => {
        setBroadcasts(Array.isArray(res?.items) ? res.items : []);
      })
      .catch(() => {});
  }, [user?.uid, user?.isAdmin]);

  const visibleBroadcasts = broadcasts.filter((b) => !inboxState.deletedIds.includes(b.id));
  const unreadBroadcastCount = visibleBroadcasts.filter((b) => !inboxState.readIds.includes(b.id)).length;

  const markBroadcastRead = (id: string) => {
    if (inboxState.readIds.includes(id)) return;
    updateInboxState({ ...inboxState, readIds: [...inboxState.readIds, id] });
  };

  const markAllBroadcastsRead = () => {
    const allIds = Array.from(new Set([...inboxState.readIds, ...visibleBroadcasts.map((b) => b.id)]));
    updateInboxState({ ...inboxState, readIds: allIds });
  };

  const deleteBroadcastItem = (id: string) => {
    if (inboxState.deletedIds.includes(id)) return;
    updateInboxState({ ...inboxState, deletedIds: [...inboxState.deletedIds, id] });
  };

  // Listener Notifikasi Realtime (Polling Fallback)
  const fetchNotifications = React.useCallback(async (isMounted = true) => {
    try {
      const currentRole =
        location.pathname.startsWith('/pemeriksaan')
          ? 'pemeriksa'
          : location.pathname.startsWith('/pendaftaran') || location.pathname.startsWith('/pasien')
            ? 'pendaftar'
            : null;

      const endpoint = currentRole
        ? `/notifications?toRole=${encodeURIComponent(currentRole)}`
        : '/notifications';
      const notifs = await api.get(endpoint);

      if (!isMounted) return;

      if (user && user.isAdmin !== 1) {
        api.get('/broadcast')
          .then((res: any) => {
            if (isMounted) setBroadcasts(Array.isArray(res?.items) ? res.items : []);
          })
          .catch(() => {});
      }

      // Jika tidak ada notifikasi yang belum dibaca, pastikan bunyinya berhenti
      if (notifs.length === 0) {
          stopNotificationLoop();
      }

      notifs.forEach((notif: Notification) => {
        if (processedNotifs.current.has(notif.id)) return;
        processedNotifs.current.add(notif.id);

        if (notif.type === 'CALL_PATIENT') {
            startNotificationLoop('calling');
        } else if (notif.type === 'NEW_PATIENT') {
            broadcastPatientQueueUpdate({ action: 'refresh', patientId: notif.patientId, source: 'notification' });
            startNotificationLoop('incoming');
        }

        if (notif.type === 'CALL_PATIENT') {
           toast(
             (t) => (
               <div key={notif.id} className="flex flex-col items-center w-[calc(100vw-32px)] sm:w-96 bg-white dark:bg-gray-800 p-6 rounded-3xl shadow-2xl border border-gray-100 dark:border-gray-700 animate-bounce-in">
                  <div className="relative mb-4">
                      <div className="absolute inset-0 bg-blue-400 rounded-full animate-ping opacity-20 duration-1000"></div>
                      <div className="relative bg-gradient-to-br from-blue-500 to-blue-600 p-4 rounded-full text-white shadow-lg shadow-blue-500/30 ring-4 ring-blue-50 dark:ring-blue-900/20">
                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-8 h-8">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19.114 5.636a9 9 0 010 12.728M16.463 8.288a5.25 5.25 0 010 7.424M6.75 8.25l4.72-4.72a.75.75 0 011.28.53v15.88a.75.75 0 01-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.01 9.01 0 012.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75z" />
                        </svg>
                      </div>
                  </div>
                  <div className="text-center mb-6 w-full">
                    <h3 className="text-xl font-black text-gray-900 dark:text-white mb-2 uppercase tracking-tight">Panggilan Pasien</h3>
                    <p className="text-gray-600 dark:text-gray-300 text-sm leading-relaxed px-1 font-medium">{notif.message}</p>
                  </div>
                  <button 
                      onClick={async () => {
                          stopNotificationLoop();
                          try {
                              await api.put(`/notifications/${notif.id}/read`, {});
                          } catch (e) {
                              console.error("Gagal update read status:", e);
                          }
                          toast.dismiss(t.id);
                      }}
                      className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3.5 px-4 rounded-xl hover:scale-[1.02] active:scale-95 transition-all shadow-lg shadow-blue-200 dark:shadow-none"
                  >
                      OK, SAYA MENGERTI
                  </button>
               </div>
             ),
             { duration: Infinity, id: notif.id }
           );
        } else if (notif.type === 'NEW_PATIENT') {
           toast(
             (t) => (
               <div key={notif.id} className="flex flex-col items-center w-[calc(100vw-32px)] sm:w-96 bg-white dark:bg-gray-800 p-6 rounded-3xl shadow-2xl border border-gray-100 dark:border-gray-700 animate-bounce-in">
                  <div className="relative mb-4">
                      <div className="absolute inset-0 bg-green-400 rounded-full animate-ping opacity-20 duration-1000"></div>
                      <div className="relative bg-gradient-to-br from-green-500 to-green-600 p-4 rounded-full text-white shadow-lg shadow-green-500/30 ring-4 ring-green-50 dark:ring-green-900/20">
                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-8 h-8">
                         <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                        </svg>
                      </div>
                  </div>
                  <div className="text-center mb-6 w-full">
                    <h3 className="text-xl font-black text-gray-900 dark:text-white mb-2 uppercase tracking-tight">Pasien Baru</h3>
                    <p className="text-gray-600 dark:text-gray-300 text-sm leading-relaxed px-1 font-medium">{notif.message}</p>
                  </div>
                  <button 
                      onClick={async () => {
                          stopNotificationLoop();
                          try {
                              await api.put(`/notifications/${notif.id}/read`, {});
                          } catch (e) {
                              console.error("Gagal update read status:", e);
                          }
                          toast.dismiss(t.id);
                      }}
                      className="w-full bg-green-600 hover:bg-green-700 text-white font-bold py-3.5 px-4 rounded-xl hover:scale-[1.02] active:scale-95 transition-all shadow-lg shadow-green-200 dark:shadow-none"
                  >
                      TERIMA
                  </button>
               </div>
             ),
             { duration: Infinity, id: notif.id }
           );
        }
      });
    } catch (e) {
      console.error("Gagal ambil notif:", e);
    }
  }, [location.pathname]);

  // Sync & Polling Loop
  React.useEffect(() => {
    if (!user) return;

    let isMounted = true;
    processedNotifs.current.clear();

    fetchNotifications(isMounted);

    const interval = setInterval(() => {
        if (isMounted && document.visibilityState !== 'hidden') fetchNotifications(true);
    }, 60000); // 60s for notifications (dihemat dari 30s)

    const handleWakeUp = () => {
      if (document.visibilityState === 'visible' && isMounted) {
        fetchNotifications(isMounted);
      }
    };

    const handleFocus = () => { if (isMounted) fetchNotifications(true); };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleWakeUp);
    
    const unsubscribe = subscribeDataSync(['notifications'], () => {
      if (isMounted) fetchNotifications(isMounted);
    });

    return () => {
      isMounted = false;
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleWakeUp);
      unsubscribe();
    };
  }, [user, fetchNotifications]);

  const handleLogout = async () => {
    try {
      logout();
      toast.success('Logout berhasil.');
      navigate('/login');
    } catch (error) {
      console.error('Error logging out: ', error);
      toast.error('Gagal logout.');
    }
  };

  const isActive = (path: string) => {
    return location.pathname === path
      ? "text-primary-700 bg-primary-50 font-semibold dark:bg-primary-900/30 dark:text-primary-400"
      : "text-gray-600 hover:text-primary-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-primary-400 transition-colors";
  };

  return (
    <header className="fixed w-full top-0 z-50 transition-all duration-300 px-4 pt-3">
      <nav className="glass w-full mx-auto px-4 sm:px-6 lg:px-8 rounded-2xl shadow-sm">
        <div className="flex justify-between h-16">
          <div className="flex items-center gap-8">
            {/* Logo Area */}
            <Link to="/" className="flex items-center gap-2 group">
              <div className="bg-gradient-to-br from-primary-500 to-primary-600 text-white p-2 rounded-xl shadow-glow group-hover:shadow-lg group-hover:shadow-primary-500/40 transition-all transform group-hover:scale-105 duration-300">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                </svg>
              </div>
              <span className="text-xl font-bold text-gray-800 dark:text-white tracking-tight group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors font-sans">
                KlinikMandiri
              </span>
            </Link>

            {/* Desktop Navigation */}
            {user && (user.status === 'active' || user.isAdmin === 1) && (
              <div className="hidden lg:flex gap-2 text-sm font-medium">
                <Link to="/" className={`px-4 py-2 rounded-lg transition-all ${isActive('/')}`}>
                  Dashboard
                </Link>
                {user.isAdmin === 1 && (
                  <Link to="/admin" className={`px-4 py-2 rounded-lg transition-all ${isActive('/admin')}`}>
                    Admin Panel
                  </Link>
                )}
                {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || user.role === 'DOKTER' || user.role === 'PENDAFTARAN' || !user.role || user.isAdmin === 1) && (
                  <Link to="/pendaftaran" className={`px-4 py-2 rounded-lg transition-all ${isActive('/pendaftaran')}`}>
                    Pendaftaran
                  </Link>
                )}
                {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || user.role === 'DOKTER' || !user.role || user.isAdmin === 1) && (
                  <Link to="/pemeriksaan" className={`px-4 py-2 rounded-lg transition-all ${isActive('/pemeriksaan')}`}>
                    Pemeriksaan
                  </Link>
                )}
                {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || user.role === 'APOTEKER' || !user.role || user.isAdmin === 1) && (
                  <Link to="/obat" className={`px-4 py-2 rounded-lg transition-all ${isActive('/obat')}`}>
                    Obat
                  </Link>
                )}
                {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || user.role === 'DOKTER' || !user.role || user.isAdmin === 1) && isFeatureEnabled('reports') && (
                  <Link to="/laporan" className={`px-4 py-2 rounded-lg transition-all ${isActive('/laporan')}`}>
                    Laporan
                  </Link>
                )}
                {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || !user.role || user.isAdmin === 1) && (
                  <Link to="/sks" className={`px-4 py-2 rounded-lg transition-all ${isActive('/sks')}`}>
                    Riwayat SKS
                  </Link>
                )}
                {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || !user.role || user.isAdmin === 1) && (
                  <Link to="/settings" className={`px-4 py-2 rounded-lg transition-all ${isActive('/settings')}`}>
                    Pengaturan
                  </Link>
                )}
              </div>
            )}
          </div>

          {user && (
            <div className="flex items-center gap-4">
              {/* Theme Toggle Button */}
              <button
                onClick={toggleTheme}
                className="p-2 rounded-full text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800 transition-colors"
                title={theme === 'dark' ? 'Ganti ke Mode Terang' : 'Ganti ke Mode Gelap'}
              >
                {theme === 'dark' ? (
                  /* Sun Icon */
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6 text-yellow-400">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
                  </svg>
                ) : (
                  /* Moon Icon */
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6 text-slate-600">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" />
                  </svg>
                )}
              </button>

              {/* Notification Bell (Broadcasts) */}
              {user.isAdmin !== 1 && (
                <div className="relative" ref={broadcastRef}>
                  <button
                    type="button"
                    onClick={() => {
                      const nextOpen = !isBroadcastOpen;
                      setIsBroadcastOpen(nextOpen);
                      if (nextOpen) {
                        api.get('/broadcast', { bypassCache: true })
                          .then((res: any) => setBroadcasts(Array.isArray(res?.items) ? res.items : []))
                          .catch(() => {});
                      }
                    }}
                    className={`relative p-2 rounded-full transition-colors ${
                      unreadBroadcastCount > 0
                        ? 'text-amber-500 bg-amber-50 dark:bg-amber-900/20 hover:bg-amber-100 dark:hover:bg-amber-900/40'
                        : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800'
                    }`}
                    title="Notifikasi & Pengumuman"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" className="w-6 h-6">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
                    </svg>
                    {unreadBroadcastCount > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-black text-white shadow ring-2 ring-white dark:ring-gray-900 animate-pulse">
                        {unreadBroadcastCount > 9 ? '9+' : unreadBroadcastCount}
                      </span>
                    )}
                  </button>

                  {isBroadcastOpen && (
                    <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 shadow-2xl z-[80] overflow-hidden">
                      <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
                        <div>
                          <h3 className="text-sm font-black text-gray-900 dark:text-white uppercase tracking-tight">Notifikasi</h3>
                          <p className="text-[10px] text-gray-400 font-bold">
                            {unreadBroadcastCount > 0 ? `${unreadBroadcastCount} belum dibaca` : 'Semua sudah dibaca'}
                          </p>
                        </div>
                        {unreadBroadcastCount > 0 && (
                          <button
                            type="button"
                            onClick={markAllBroadcastsRead}
                            className="text-[11px] font-bold text-primary-600 hover:text-primary-700 dark:text-primary-400"
                          >
                            Tandai semua dibaca
                          </button>
                        )}
                      </div>

                      <div className="max-h-80 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-800">
                        {visibleBroadcasts.length === 0 ? (
                          <div className="py-10 text-center text-xs text-gray-400 font-medium">
                            Tidak ada notifikasi.
                          </div>
                        ) : (
                          visibleBroadcasts.map((item) => {
                            const isRead = inboxState.readIds.includes(item.id);
                            return (
                              <div
                                key={item.id}
                                onClick={() => {
                                  markBroadcastRead(item.id);
                                  setSelectedBroadcast(item);
                                  setIsBroadcastOpen(false);
                                }}
                                className={`p-4 space-y-2 cursor-pointer transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/70 ${
                                  isRead ? 'bg-white dark:bg-gray-900 opacity-75' : 'bg-amber-50/60 dark:bg-amber-900/10'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-1.5">
                                    {!isRead && <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />}
                                    <span className="text-[10px] font-bold text-gray-400">
                                      {formatWibSafe(item.createdAt, 'dd/MM/yyyy HH:mm')} WIB
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    {!isRead && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          markBroadcastRead(item.id);
                                        }}
                                        className="text-[10px] font-bold text-primary-600 hover:underline dark:text-primary-400"
                                      >
                                        Tandai baca
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        deleteBroadcastItem(item.id);
                                      }}
                                      className="text-[10px] font-bold text-red-500 hover:underline"
                                    >
                                      Hapus
                                    </button>
                                  </div>
                                </div>
                                <p className="text-xs font-medium text-gray-800 dark:text-gray-200 leading-relaxed whitespace-pre-line line-clamp-3">
                                  {item.message}
                                </p>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* User Info (Desktop) */}
              <button
                type="button"
                onClick={() => setIsAccountModalOpen(true)}
                className="hidden lg:flex flex-col items-end rounded-xl px-3 py-2 text-right hover:bg-white/60 dark:hover:bg-gray-800/70 transition-colors"
                title="Lihat detail akun"
              >
                <span className="text-[10px] text-gray-400 dark:text-gray-500 font-bold uppercase tracking-wider">
                    {user.isAdmin === 1 ? 'Administrator Sistem' : (user.clinicType || 'Operator')}
                </span>
                <span className="text-sm text-gray-700 dark:text-gray-200 font-medium leading-none">
                  {user.displayName || user.email?.split('@')[0]}
                </span>
              </button>

              {/* Mobile Menu Button */}
              <button
                className="lg:hidden p-2 rounded-md text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
                onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                  {isMobileMenuOpen ? (
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  ) : (
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
                  )}
                </svg>
              </button>

              <div className="h-8 w-px bg-gray-200 dark:bg-gray-700 hidden lg:block"></div>

              {/* Logout Button (Desktop) */}
              <button
                onClick={handleLogout}
                className="hidden lg:block text-gray-500 hover:text-red-600 dark:text-gray-400 dark:hover:text-red-400 transition-colors p-2 rounded-full hover:bg-red-50 dark:hover:bg-red-900/20"
                title="Keluar Aplikasi"
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75" />
                </svg>
              </button>
            </div>
          )}
        </div>
      </nav>

      {/* Mobile Menu Dropdown */}
      {user && isMobileMenuOpen && (user.status === 'active' || user.isAdmin === 1) && (
        <div className="lg:hidden fixed inset-x-0 top-20 mx-4 bg-white/95 dark:bg-gray-900/95 backdrop-blur-xl border border-gray-100 dark:border-gray-800 shadow-2xl rounded-2xl animate-fade-in-down z-[60]">
          <div className="px-4 pt-2 pb-4 space-y-1">
            <Link
              to="/"
              onClick={() => setIsMobileMenuOpen(false)}
              className={`block px-3 py-2 rounded-md text-base font-medium ${location.pathname === '/' ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'}`}
            >
              Dashboard
            </Link>
            
            {user.isAdmin === 1 && (
                <Link
                to="/admin"
                onClick={() => setIsMobileMenuOpen(false)}
                className={`block px-3 py-2 rounded-md text-base font-medium ${location.pathname === '/admin' ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'}`}
              >
                Admin Panel
              </Link>
            )}
                    {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || user.role === 'DOKTER' || user.role === 'PENDAFTARAN' || !user.role || user.isAdmin === 1) && (
                      <Link
                        to="/pendaftaran"
                        onClick={() => setIsMobileMenuOpen(false)}
                        className={`block px-3 py-2 rounded-md text-base font-medium ${location.pathname === '/pendaftaran' ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'}`}
                      >
                        Pendaftaran
                      </Link>
                    )}
                    {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || user.role === 'DOKTER' || !user.role || user.isAdmin === 1) && (
                      <Link
                        to="/pemeriksaan"
                        onClick={() => setIsMobileMenuOpen(false)}
                        className={`block px-3 py-2 rounded-md text-base font-medium ${location.pathname === '/pemeriksaan' ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'}`}
                      >
                        Pemeriksaan
                      </Link>
                    )}
                    {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || user.role === 'APOTEKER' || !user.role || user.isAdmin === 1) && (
                      <Link
                        to="/obat"
                        onClick={() => setIsMobileMenuOpen(false)}
                        className={`block px-3 py-2 rounded-md text-base font-medium ${location.pathname === '/obat' ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'}`}
                      >
                        Obat
                      </Link>
                    )}
                    {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || user.role === 'DOKTER' || !user.role || user.isAdmin === 1) && isFeatureEnabled('reports') && (
                      <Link
                        to="/laporan"
                        onClick={() => setIsMobileMenuOpen(false)}
                        className={`block px-3 py-2 rounded-md text-base font-medium ${location.pathname === '/laporan' ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'}`}
                      >
                        Laporan
                      </Link>
                    )}
                    {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || !user.role || user.isAdmin === 1) && (
                      <Link
                        to="/sks"
                        onClick={() => setIsMobileMenuOpen(false)}
                        className={`block px-3 py-2 rounded-md text-base font-medium ${location.pathname === '/sks' ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'}`}
                      >
                        Riwayat SKS
                      </Link>
                    )}
                    {(user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || !user.role || user.isAdmin === 1) && (
                      <Link
                        to="/settings"
                        onClick={() => setIsMobileMenuOpen(false)}
                        className={`block px-3 py-2 rounded-md text-base font-medium ${location.pathname === '/settings' ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-400' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'}`}
                      >
                        Pengaturan
                      </Link>
                    )}
              <div className="border-t border-gray-100 dark:border-gray-800 my-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setIsAccountModalOpen(true);
                  setIsMobileMenuOpen(false);
                }}
                className="w-full px-3 py-2 text-left rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
              >
                <span className="block text-xs text-gray-500 dark:text-gray-500 font-bold uppercase">Login sebagai</span>
                <span className="block text-sm font-medium text-gray-900 dark:text-white">{user.email}</span>
              </button>
              <button
                onClick={() => {
                  handleLogout();
                  setIsMobileMenuOpen(false);
                }}
                className="w-full text-left block px-3 py-2 rounded-md text-base font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
              >
                Keluar Aplikasi
              </button>
            </div>
          </div>
        </div>
      )}

      {user && isAccountModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 px-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl border border-white/60 bg-white p-6 shadow-2xl dark:border-gray-700 dark:bg-gray-900">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.2em] text-gray-400">Detail Akun</p>
                <h3 className="mt-2 text-2xl font-black text-gray-900 dark:text-white">
                  {user.displayName || user.email?.split('@')[0]}
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{user.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsAccountModalOpen(false)}
                className="rounded-full p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800 dark:hover:text-gray-200"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className={`mt-5 rounded-2xl border p-4 ${
              isDentalClinic
                ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-900/30 dark:bg-emerald-900/10'
                : 'border-primary-100 bg-primary-50/60 dark:border-primary-900/30 dark:bg-primary-900/10'
            }`}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-widest text-gray-500">Jenis Praktik</span>
                <span className={`rounded-full px-3 py-1 text-xs font-black uppercase tracking-wide ${
                  isDentalClinic
                    ? 'bg-emerald-600 text-white'
                    : 'bg-primary-600 text-white'
                }`}>
                  {user.clinicType || '-'}
                </span>
              </div>
              <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">
                {isDentalClinic
                  ? 'Akun ini memakai tema khusus dan form pelayanan gigi (odontogram).'
                  : 'Akun ini memakai alur klinik standar sesuai jenis praktik yang tersimpan.'}
              </p>
            </div>

              <div className="mt-5 space-y-3 text-sm">
                <div className="flex items-center justify-between rounded-xl bg-gray-50 px-4 py-3 dark:bg-gray-800">
                  <span className="text-gray-500 dark:text-gray-400">Status</span>
                  <span className="font-bold text-gray-900 dark:text-white">{user.status}</span>
                </div>
                <div className="flex items-center justify-between rounded-xl bg-gray-50 px-4 py-3 dark:bg-gray-800">
                  <span className="text-gray-500 dark:text-gray-400">Paket</span>
                  <span className="font-bold text-gray-900 dark:text-white">{user.subscriptionPlan || '-'}</span>
                </div>
              <div className="flex items-center justify-between rounded-xl bg-gray-50 px-4 py-3 dark:bg-gray-800">
                <span className="text-gray-500 dark:text-gray-400">Aktif sampai</span>
                <span className="font-bold text-gray-900 dark:text-white">{formatValidUntil(user.validUntil, 'dd MMMM yyyy')}</span>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-gray-50 px-4 py-3 dark:bg-gray-800">
                <span className="text-gray-500 dark:text-gray-400">Peran</span>
                <span className="font-bold text-gray-900 dark:text-white">{user.isAdmin === 1 ? 'Administrator Sistem' : 'Operator Klinik'}</span>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap justify-end gap-2">
              {user.isAdmin !== 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setIsAccountModalOpen(false);
                    navigate('/settings');
                  }}
                  className="rounded-2xl border border-primary-600 px-4 py-3 text-sm font-black text-primary-600 hover:bg-primary-50 dark:text-primary-400 dark:hover:bg-primary-900/20"
                >
                  Kelola / Perpanjang Langganan
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsAccountModalOpen(false)}
                className="rounded-2xl bg-primary-600 px-5 py-3 text-sm font-black text-white hover:bg-primary-700"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
      {selectedBroadcast && (
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/50 px-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedBroadcast(null);
          }}
        >
          <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl dark:bg-gray-900 border border-gray-100 dark:border-gray-800 space-y-4">
            <div className="flex items-start justify-between gap-4 border-b border-gray-100 dark:border-gray-800 pb-3">
              <div>
                <h3 className="text-lg font-black text-gray-900 dark:text-white uppercase tracking-tight">Pengumuman</h3>
                <p className="text-xs font-bold text-gray-400 mt-0.5">
                  {formatWibSafe(selectedBroadcast.createdAt, 'dd/MM/yyyy HH:mm')} WIB
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedBroadcast(null)}
                className="rounded-xl p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800"
              >
                ✕
              </button>
            </div>
            <div className="max-h-[60vh] overflow-y-auto text-sm sm:text-base font-medium text-gray-800 dark:text-gray-200 leading-relaxed whitespace-pre-line">
              {selectedBroadcast.message}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100 dark:border-gray-800">
              <button
                type="button"
                onClick={() => {
                  deleteBroadcastItem(selectedBroadcast.id);
                  setSelectedBroadcast(null);
                }}
                className="rounded-2xl border border-red-200 dark:border-red-900/50 px-4 py-2.5 text-xs font-black text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 uppercase tracking-wider"
              >
                Hapus
              </button>
              <button
                type="button"
                onClick={() => setSelectedBroadcast(null)}
                className="rounded-2xl bg-primary-600 px-5 py-2.5 text-xs font-black text-white hover:bg-primary-700 uppercase tracking-wider"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

export default Header;
