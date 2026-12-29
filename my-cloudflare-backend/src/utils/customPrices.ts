const CUSTOM_PRICE_PLANS = ['MONTHLY', 'MONTHLY_LAB', 'YEARLY', '2YEARS', 'LIFETIME'] as const;

export const parseCustomPrices = (raw: unknown): Record<string, unknown> | null => {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
};

export const serializeCustomPrices = (input: unknown): string | null => {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};
  for (const plan of CUSTOM_PRICE_PLANS) {
    const val = Number(raw[plan]);
    if (Number.isFinite(val) && val > 0) {
      cleaned[plan] = Math.round(val);
    }
  }
  if (Array.isArray(raw.hiddenPlans)) {
    const hidden = raw.hiddenPlans.filter((id): id is string => typeof id === 'string' && CUSTOM_PRICE_PLANS.includes(id as any));
    if (hidden.length > 0) {
      cleaned.hiddenPlans = Array.from(new Set(hidden));
    }
  }
  return Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : null;
};
