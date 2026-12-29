import { useEffect, useState } from 'react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';

export interface EnabledFeatures {
    anc: boolean;
    kb: boolean;
    immunization: boolean;
    dental: boolean;
    lab: boolean;
    reports: boolean;
    [key: string]: boolean;
}

/**
 * Hook to manage and check feature availability for the current clinic.
 * Features are fetched from the clinic settings controlled by Super Admin.
 */
export function useFeatures() {
    const { user } = useAuth();
    const [features, setFeatures] = useState<EnabledFeatures | undefined>(undefined);
    const [isLoading, setIsLoading] = useState(false);

    useEffect(() => {
        if (!user || user.isAdmin === 1) {
            setFeatures({} as EnabledFeatures);
            setIsLoading(false);
            return;
        }

        let cancelled = false;
        setIsLoading(true);
        api.get('/settings')
            .then((data: any) => {
                if (!cancelled) {
                    setFeatures((data?.enabledFeatures || {}) as EnabledFeatures);
                }
            })
            .catch((e) => {
                console.error("Failed to fetch features:", e);
                if (!cancelled) setFeatures({} as EnabledFeatures);
            })
            .finally(() => {
                if (!cancelled) setIsLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [user?.uid, user?.isAdmin]);

    /**
     * Check if a specific feature is enabled.
     * Super Admins always have access to all system features (for preview/impersonation purposes).
     */
    const isFeatureEnabled = (featureKey: keyof EnabledFeatures | string): boolean => {
        if (user?.isAdmin === 1) return true;
        if (!features) return false;
        return !!features[featureKey];
    };

    return {
        features,
        isLoading,
        isFeatureEnabled
    };
}
