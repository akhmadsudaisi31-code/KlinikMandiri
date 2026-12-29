import { format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';

/**
 * Parses an ISO or SQLite UTC timestamp string into a Date object safely.
 */
export function parseWibDate(dateStr?: string): Date | null {
    if (!dateStr) return null;
    try {
        let normalizedDate = dateStr;
        if (dateStr.includes(' ') && !dateStr.includes('Z') && !dateStr.includes('+')) {
            normalizedDate = dateStr.replace(' ', 'T') + 'Z';
        } else if (dateStr.length === 10 && !dateStr.includes('T')) {
            // YYYY-MM-DD -> keep as is
        } else if (!dateStr.includes('Z') && !dateStr.includes('+') && dateStr.includes('T')) {
            normalizedDate = dateStr + 'Z';
        }
        const date = new Date(normalizedDate);
        return Number.isNaN(date.getTime()) ? null : date;
    } catch {
        return null;
    }
}

/**
 * Formats an ISO date string to Western Indonesia Time (WIB) with format: dd MMM yyyy HH:mm
 */
export function formatToWIB(dateStr?: string) {
    const date = parseWibDate(dateStr);
    if (!date) return '-';
    try {
        return new Intl.DateTimeFormat('id-ID', {
            timeZone: 'Asia/Jakarta',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        }).format(date);
    } catch {
        return '-';
    }
}

/**
 * Formats an ISO date string to Western Indonesia Time (WIB) with custom date-fns format
 */
export function formatWibSafe(dateStr: string | undefined, formatStr: string = 'dd/MM/yyyy HH:mm') {
    const date = parseWibDate(dateStr);
    if (!date) return '-';
    try {
        const jakartaTimeStr = date.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' });
        const jakartaTime = new Date(jakartaTimeStr);
        return format(jakartaTime, formatStr, { locale: localeId });
    } catch {
        return '-';
    }
}

/**
 * Gets the current date string (YYYY-MM-DD) strictly locked to WIB Timezone (Asia/Jakarta),
 * circumventing local browser timezone shifts.
 */
export function getWibCurrentDateString(): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
}

export function isLifetimeValidity(validUntil?: string): boolean {
    const date = parseWibDate(validUntil);
    return !!date && date.getFullYear() >= 2100;
}

export function formatValidUntil(validUntil?: string, formatStr: string = 'dd MMM yyyy'): string {
    const date = parseWibDate(validUntil);
    if (!date) return 'Belum diatur';
    if (isLifetimeValidity(validUntil)) return 'Aktif sangat panjang';
    return formatWibSafe(validUntil, formatStr);
}
