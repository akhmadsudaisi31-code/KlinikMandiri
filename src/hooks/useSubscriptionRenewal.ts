import { useState } from 'react';
import toast from 'react-hot-toast';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { getSubscriptionPlansForUser } from '../types';

export function useSubscriptionRenewal(initialPlan?: string) {
  const { user, refreshUser } = useAuth();
  const [selectedPlan, setSelectedPlan] = useState(initialPlan || 'MONTHLY');
  const [renewing, setRenewing] = useState(false);

  const availablePlans = getSubscriptionPlansForUser(user?.customPrices);
  const activePlan = availablePlans.some((p) => p.id === selectedPlan)
    ? selectedPlan
    : (availablePlans[0]?.id || 'MONTHLY');

  const submitRenewal = async () => {
    try {
      setRenewing(true);
      await api.put('/auth/renew', { subscriptionPlan: activePlan });
      await refreshUser();
      toast.success('Permintaan perpanjangan dikirim. Mengalihkan ke halaman pembayaran...');
      window.location.href = '/activation-pending';
    } catch (e: any) {
      toast.error(e?.message || 'Gagal mengajukan perpanjangan.');
    } finally {
      setRenewing(false);
    }
  };

  return {
    availablePlans,
    activePlan,
    setSelectedPlan,
    renewing,
    submitRenewal,
  };
}
