import { useAuth } from '../context/AuthContext';
import { Navigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { PaymentInstructionBox } from '../components/PaymentInstructionBox';

function ActivationPending() {
  const { user, refreshUser, logout } = useAuth();

  if (!user) return <Navigate to="/login" replace />;
  if (user.status === 'active') return <Navigate to="/" replace />;

  const handleRefresh = async () => {
    await refreshUser();
    toast.success('Status diperbarui');
  };

  return (
    <div className="min-h-screen bg-white dark:bg-dark-bg flex items-center justify-center p-4">
      <div className="max-w-md w-full glass-card p-10 rounded-3xl shadow-2xl border border-primary-100 dark:border-dark-border text-center">
        <div className="w-20 h-20 bg-primary-100 dark:bg-primary-900/30 rounded-full flex items-center justify-center mx-auto mb-6">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-10 h-10 text-primary-600">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>

        <h2 className="text-2xl font-black text-gray-900 dark:text-white uppercase tracking-tighter mb-2">Menunggu Aktivasi</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400 font-bold mb-8 italic">Halo {user.displayName}, akun Anda sedang dalam proses verifikasi.</p>

        <div className="mb-8">
          <PaymentInstructionBox
            clinicName={user.displayName}
            planId={user.subscriptionPlan}
            tier={user.tier}
            customPrices={user.customPrices}
          />
        </div>

        <div className="space-y-3">
          <button
            onClick={handleRefresh}
            className="w-full py-4 bg-primary-600 text-white font-black rounded-2xl hover:bg-primary-700 transition-all uppercase tracking-widest text-xs shadow-lg shadow-primary-500/20"
          >
            Cek Status Aktivasi
          </button>
          <button
            onClick={logout}
            className="w-full py-3 bg-transparent text-gray-400 font-black rounded-2xl hover:text-red-500 transition-all uppercase tracking-widest text-[10px]"
          >
            Keluar / Logout
          </button>
        </div>
      </div>
    </div>
  );
}

export default ActivationPending;
