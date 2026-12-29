import { Hono } from 'hono'
import { sign } from 'hono/jwt'
import { getEdgeCache, setEdgeCache } from '../utils/cache'

type Bindings = {
  DB: D1Database
  JWT_SECRET: string
  RESEND_API_KEY: string
  CF_API_TOKEN?: string
  CF_ACCOUNT_ID?: string
}

const admin = new Hono<{ Bindings: Bindings }>()

const getValidUntilQuery = (subscriptionPlan?: string): string => {
  if (subscriptionPlan === 'MONTHLY' || subscriptionPlan === 'MONTHLY_LAB') return "datetime('now', '+1 month')";
  if (subscriptionPlan === '2YEARS') return "datetime('now', '+2 years')";
  if (subscriptionPlan === 'LIFETIME') return "datetime('now', '+100 years')";
  return "datetime('now', '+1 year')";
}

async function sendEmail(env: Bindings, to: string, subject: string, html: string) {
  if (!env.RESEND_API_KEY) {
     console.log("Email mocked (No RESEND_API_KEY):", to, subject);
     return;
  }
  
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'Admin KlinikMandiri <onboarding@resend.dev>',
        to,
        subject,
        html
      })
    });
    const result: any = await res.json();
    if (res.ok) {
        console.log("Email sent successfully:", result.id);
    } else {
        console.error("Email send failed with Resend API Error:", result);
    }
  } catch(e) {
    console.error("Email send network/parsing error:", e);
  }
}

const getEmailTemplate = (type: 'success' | 'rejected', clinicName: string): string => {
  const isSuccess = type === 'success';
  const color = isSuccess ? '#0ea5e9' : '#f43f5e';
  const title = isSuccess ? 'Aktivasi Akun Berhasil 🎉' : 'Aktivasi Akun Ditolak ⚠️';
  const body = isSuccess 
    ? `Selamat! Akun klinik <b>${clinicName}</b> telah berhasil diaktifkan. Anda sekarang dapat masuk (login) dan menikmati seluruh fitur unggulan aplikasi KlinikMandiri.`
    : `Mohon maaf, aktivasi akun klinik <b>${clinicName}</b> saat ini tidak dapat kami setujui. Hal ini mungkin terjadi jika Anda belum mentransfer nominal yang sesuai atau bukti pembayaran tidak valid.`;
  
  const ctaText = isSuccess ? 'Masuk ke Dashboard' : 'Hubungi Dukungan CS (WA)';
  const ctaLink = isSuccess ? 'https://klinikmandiri.pages.dev/login' : 'https://wa.me/6281234567890';

  return `
    <!DOCTYPE html>
    <html>
      <head><meta charset="utf-8"></head>
      <body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: sans-serif;">
        <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color: #f1f5f9; padding: 40px 20px;">
          <tr>
            <td align="center">
              <table border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);">
                <tr><td align="center" style="padding: 40px 20px; background-color: ${color};"><h1 style="color: #ffffff; margin: 0;">KlinikMandiri</h1></td></tr>
                <tr><td style="padding: 40px 30px;"><h2>${title}</h2><p>${body}</p><a href="${ctaLink}" style="display: inline-block; padding: 14px 28px; background-color: ${color}; color: #ffffff; text-decoration: none; border-radius: 8px;">${ctaText}</a></td></tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;
}

// Middleware: Admin Only
admin.use('*', async (c, next) => {
    const payload: any = c.get('jwtPayload')
    if (payload?.isAdmin !== 1) return c.json({ error: 'Unauthorized' }, 403)
    return next()
})

const CUSTOM_PRICE_PLANS = ['MONTHLY', 'MONTHLY_LAB', 'YEARLY', '2YEARS', 'LIFETIME'] as const;

const parseCustomPrices = (raw: unknown): Record<string, number> | null => {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as Record<string, number>;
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

const serializeCustomPrices = (input: unknown): string | null => {
  if (!input || typeof input !== 'object') return null;
  const cleaned: Record<string, number> = {};
  for (const plan of CUSTOM_PRICE_PLANS) {
    const val = Number((input as Record<string, unknown>)[plan]);
    if (Number.isFinite(val) && val > 0) {
      cleaned[plan] = Math.round(val);
    }
  }
  return Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : null;
};

admin.get('/clinics', async (c) => {
    const { results } = await c.env.DB.prepare('SELECT id, name, email, phone, status, subscriptionPlan, clinicType, tier, customPrices, validUntil, createdAt FROM clinics WHERE isAdmin = 0 ORDER BY createdAt DESC').all()
    const formatted = (results || []).map((row: any) => ({
        ...row,
        customPrices: parseCustomPrices(row.customPrices)
    }));
    return c.json(formatted)
})

admin.put('/clinics/:id', async (c) => {
    const id = c.req.param('id')
    const body = await c.req.json()
    const customPricesJson = body.customPrices !== undefined ? serializeCustomPrices(body.customPrices) : undefined;
    
    // If validUntil is explicitly provided (manual edit), use it
    if (body.validUntil) {
        if (customPricesJson !== undefined) {
            await c.env.DB.prepare('UPDATE clinics SET name = ?, email = ?, phone = ?, subscriptionPlan = ?, tier = ?, customPrices = ?, validUntil = ? WHERE id = ?')
            .bind(body.name, body.email, body.phone, body.subscriptionPlan, body.tier || 'STANDARD', customPricesJson, body.validUntil, id).run()
        } else {
            await c.env.DB.prepare('UPDATE clinics SET name = ?, email = ?, phone = ?, subscriptionPlan = ?, tier = ?, validUntil = ? WHERE id = ?')
            .bind(body.name, body.email, body.phone, body.subscriptionPlan, body.tier || 'STANDARD', body.validUntil, id).run()
        }
    } else {
        // Fallback to automatic plan-based calculation if not provided
        const validUntilQuery = `validUntil = ${getValidUntilQuery(body.subscriptionPlan)}`
        if (customPricesJson !== undefined) {
            await c.env.DB.prepare(`UPDATE clinics SET name = ?, email = ?, phone = ?, subscriptionPlan = ?, tier = ?, customPrices = ?, ${validUntilQuery} WHERE id = ?`)
            .bind(body.name, body.email, body.phone, body.subscriptionPlan, body.tier || 'STANDARD', customPricesJson, id).run()
        } else {
            await c.env.DB.prepare(`UPDATE clinics SET name = ?, email = ?, phone = ?, subscriptionPlan = ?, tier = ?, ${validUntilQuery} WHERE id = ?`)
            .bind(body.name, body.email, body.phone, body.subscriptionPlan, body.tier || 'STANDARD', id).run()
        }
    }
    
    return c.json({ success: true })
})

admin.delete('/clinics/:id', async (c) => {
    const id = c.req.param('id')
    await c.env.DB.batch([
        c.env.DB.prepare('DELETE FROM examinations WHERE clinicId = ?').bind(id),
        c.env.DB.prepare('DELETE FROM visits WHERE clinicId = ?').bind(id),
        c.env.DB.prepare('DELETE FROM notifications WHERE clinicId = ?').bind(id),
        c.env.DB.prepare('DELETE FROM clinic_addons WHERE clinicId = ?').bind(id),
        c.env.DB.prepare('DELETE FROM clinic_settings WHERE clinicId = ?').bind(id),
        c.env.DB.prepare('DELETE FROM patients WHERE clinicId = ?').bind(id),
        c.env.DB.prepare('DELETE FROM medicines WHERE clinicId = ?').bind(id),
        c.env.DB.prepare('DELETE FROM clinics WHERE id = ?').bind(id)
    ])
    return c.json({ success: true })
})

admin.put('/clinics/:id/activate', async (c) => {
    const id = c.req.param('id')
    const clinic: any = await c.env.DB.prepare('SELECT email, name, subscriptionPlan FROM clinics WHERE id = ?').bind(id).first()
    if (!clinic) return c.json({ error: 'Klinik tidak ditemukan' }, 404)
    const validUntilQuery = getValidUntilQuery(clinic.subscriptionPlan)
    await c.env.DB.prepare(`UPDATE clinics SET status = "active", validUntil = ${validUntilQuery} WHERE id = ?`).bind(id).run()

    if (clinic.subscriptionPlan === 'MONTHLY_LAB') {
        const settings: any = await c.env.DB.prepare('SELECT enabledFeatures_json FROM clinic_settings WHERE clinicId = ?').bind(id).first()
        const currentFeatures = settings?.enabledFeatures_json
            ? (typeof settings.enabledFeatures_json === 'string' ? JSON.parse(settings.enabledFeatures_json) : settings.enabledFeatures_json)
            : {}
        const updatedFeatures = JSON.stringify({ ...currentFeatures, lab_upload: true })
        if (settings) {
            await c.env.DB.prepare('UPDATE clinic_settings SET enabledFeatures_json = ? WHERE clinicId = ?').bind(updatedFeatures, id).run()
        } else {
            await c.env.DB.prepare('INSERT INTO clinic_settings (clinicId, enabledFeatures_json) VALUES (?, ?)').bind(id, updatedFeatures).run()
        }
    }

    await sendEmail(c.env, clinic.email, 'Aktivasi Akun KlinikMandiri Berhasil', getEmailTemplate('success', clinic.name));
    return c.json({ success: true })
})

admin.put('/clinics/:id/reject', async (c) => {
    const id = c.req.param('id')
    const clinic: any = await c.env.DB.prepare('SELECT email, name FROM clinics WHERE id = ?').bind(id).first()
    if (!clinic) return c.json({ error: 'Klinik tidak ditemukan' }, 404)
    await c.env.DB.prepare('UPDATE clinics SET status = "rejected" WHERE id = ?').bind(id).run()
    await sendEmail(c.env, clinic.email, 'Informasi Aktivasi Akun KlinikMandiri', getEmailTemplate('rejected', clinic.name));
    return c.json({ success: true })
})

admin.get('/clinics/:id/activity', async (c) => {
    const id = c.req.param('id')
    const clinic: any = await c.env.DB.prepare('SELECT lastLoginAt FROM clinics WHERE id = ?').bind(id).first()
    if (!clinic) return c.json({ error: 'Klinik tidak ditemukan' }, 404)
    const patientsCount = await c.env.DB.prepare('SELECT COUNT(*) as c FROM patients WHERE clinicId = ?').bind(id).first()
    const medicinesCount = await c.env.DB.prepare('SELECT COUNT(*) as c FROM medicines WHERE clinicId = ?').bind(id).first()
    const examsCount = await c.env.DB.prepare('SELECT COUNT(*) as c FROM examinations WHERE clinicId = ?').bind(id).first()
    return c.json({
        lastLoginAt: clinic.lastLoginAt,
        totalPatients: (patientsCount as any)?.c || 0,
        totalMedicines: (medicinesCount as any)?.c || 0,
        totalExaminations: (examsCount as any)?.c || 0
    })
})

admin.delete('/system/reset', async (c) => {
    const body: any = await c.req.json().catch(() => ({}))
    if (body.confirmation !== 'RESET') return c.json({ error: 'Konfirmasi tidak valid' }, 400)
    await c.env.DB.batch([
        c.env.DB.prepare('DELETE FROM clinic_settings').bind(),
        c.env.DB.prepare('DELETE FROM notifications').bind(),
        c.env.DB.prepare('DELETE FROM examinations').bind(),
        c.env.DB.prepare('DELETE FROM visits').bind(),
        c.env.DB.prepare('DELETE FROM sks_records').bind(),
        c.env.DB.prepare('DELETE FROM patients').bind(),
        c.env.DB.prepare('DELETE FROM medicines').bind(),
        c.env.DB.prepare('DELETE FROM clinics WHERE isAdmin = 0').bind(),
        c.env.DB.prepare('DELETE FROM clinic_addons').bind()
    ])
    return c.json({ success: true, message: 'Semua data telah direset' })
})

/**
 * SaaS MANAGEMENT ENDPOINTS
 */

// Get all system plans
admin.get('/plans', async (c) => {
    const plans = await c.env.DB.prepare('SELECT * FROM system_plans ORDER BY price_yearly ASC').all();
    return c.json(plans.results);
});

// Get all system addons
admin.get('/addons', async (c) => {
    const addons = await c.env.DB.prepare('SELECT * FROM system_addons').all();
    return c.json(addons.results);
});

// Super Admin Feature Toggles for specific clinic
admin.get('/clinics/:id/features', async (c) => {
    const id = c.req.param('id');
    const settings: any = await c.env.DB.prepare('SELECT enabledFeatures_json FROM clinic_settings WHERE clinicId = ?').bind(id).first();
    return c.json(JSON.parse(settings?.enabledFeatures_json || '{}'));
});

admin.put('/clinics/:id/features', async (c) => {
    const id = c.req.param('id');
    const features = await c.req.json();
    await c.env.DB.prepare('UPDATE clinic_settings SET enabledFeatures_json = ? WHERE clinicId = ?')
    .bind(JSON.stringify(features), id).run();
    return c.json({ success: true });
});

admin.post('/impersonate/:id', async (c) => {
    const id = c.req.param('id')
    const user: any = await c.env.DB.prepare('SELECT id, name, email, status, isAdmin, clinicType, tier, validUntil FROM clinics WHERE id = ?').bind(id).first()
    
    if (!user) return c.json({ error: 'Klinik tidak ditemukan' }, 404)
    
    const token = await sign({ 
        uid: user.id, 
        email: user.email, 
        status: user.status,
        isAdmin: user.isAdmin,
        tier: user.tier || 'STANDARD',
        exp: Math.floor(Date.now() / 1000) + (60 * 60 * 24)
    }, c.env.JWT_SECRET)

    return c.json({ 
        token, 
        user: { 
            uid: user.id, 
            email: user.email, 
            displayName: user.name,
            status: user.status,
            isAdmin: user.isAdmin,
            clinicType: user.clinicType,
            tier: user.tier || 'STANDARD',
            validUntil: user.validUntil
        } 
    })
})

admin.get('/broadcasts', async (c) => {
    const { results } = await c.env.DB.prepare('SELECT * FROM broadcasts ORDER BY createdAt DESC').all()
    return c.json(results)
})

admin.delete('/broadcasts/:id', async (c) => {
    const id = c.req.param('id')
    await c.env.DB.prepare('DELETE FROM broadcasts WHERE id = ?').bind(id).run()
    return c.json({ success: true })
})

admin.post('/broadcast', async (c) => {
    const { message } = await c.req.json()
    if (!message) return c.json({ error: 'Message is required' }, 400)
    
    try {
        await c.env.DB.prepare('INSERT INTO broadcasts (id, message, createdAt) VALUES (?, ?, CURRENT_TIMESTAMP)')
        .bind(crypto.randomUUID(), message).run()
    } catch (e) {
        // Ensure table exists
        await c.env.DB.prepare('CREATE TABLE IF NOT EXISTS broadcasts (id TEXT PRIMARY KEY, message TEXT, createdAt DATETIME DEFAULT CURRENT_TIMESTAMP)').run()
        await c.env.DB.prepare('INSERT INTO broadcasts (id, message, createdAt) VALUES (?, ?, CURRENT_TIMESTAMP)')
        .bind(crypto.randomUUID(), message).run()
    }

    return c.json({ success: true })
})

// MONITORING KUOTA D1 RESMI DARI CLOUDFLARE GRAPHQL ANALYTICS
admin.get('/d1-metrics', async (c) => {
    const token = (c.env.CF_API_TOKEN || '').trim()
    const accountTag = (c.env.CF_ACCOUNT_ID || '35cd387a4da0ee936d60d97ad49effd5').trim()
    const databaseId = '6ac0bc4c-50cc-4600-b230-ae967d238a5f'

    if (!token) {
        return c.json({ 
            configured: false, 
            message: 'CF_API_TOKEN belum diset di Worker secret.' 
        })
    }

    const cacheKey = 'cf_d1_metrics_cache'
    const cached = getEdgeCache(cacheKey)
    if (cached !== null) return c.json(cached)

    const now = new Date()
    const dateStr = now.toISOString().slice(0, 10)

    const query = `
    query GetD1Analytics($accountTag: String!, $databaseId: String!, $date: String!) {
      viewer {
        accounts(filter: {accountTag: $accountTag}) {
          accountTotal: d1AnalyticsAdaptiveGroups(limit: 1, filter: {date_geq: $date}) {
            sum {
              readQueries
              writeQueries
              rowsRead
              rowsWritten
            }
          }
          dbSpecific: d1AnalyticsAdaptiveGroups(limit: 1, filter: {databaseId: $databaseId, date_geq: $date}) {
            sum {
              readQueries
              writeQueries
              rowsRead
              rowsWritten
            }
          }
        }
      }
    }
    `

    try {
        const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json',
                'User-Agent': 'KlinikMandiri-Worker/1.0',
            },
            body: JSON.stringify({
                query,
                variables: {
                    accountTag,
                    databaseId,
                    date: dateStr,
                }
            })
        })

        const json: any = await res.json()

        if (!res.ok || (json?.errors && json.errors.length > 0)) {
            console.error("Cloudflare GraphQL Error:", res.status, JSON.stringify(json))
            return c.json({
                configured: true,
                status: 'danger',
                error: 'Cloudflare GraphQL API error: ' + (json?.errors?.[0]?.message || `HTTP ${res.status}`),
                detail: json
            }, 502)
        }

        const accounts = json?.data?.viewer?.accounts?.[0]
        const accountSum = accounts?.accountTotal?.[0]?.sum
        const dbSum = accounts?.dbSpecific?.[0]?.sum

        const rowsRead = accountSum?.rowsRead || 0
        const rowsReadLimit = 5000000
        const rowsWritten = accountSum?.rowsWritten || 0
        const rowsWrittenLimit = 100000
        const readQueries = accountSum?.readQueries || 0
        const writeQueries = accountSum?.writeQueries || 0

        const percent = Number(((rowsRead / rowsReadLimit) * 100).toFixed(2))
        let status = 'normal'
        if (percent >= 80) status = 'danger'
        else if (percent >= 50) status = 'warning'

        const result = {
            configured: true,
            status,
            account: {
                rowsRead,
                rowsReadLimit,
                rowsReadPercent: percent,
                rowsWritten,
                rowsWrittenLimit,
                readQueries,
                writeQueries
            },
            database: {
                name: 'klinik-db',
                rowsRead: dbSum?.rowsRead || 0,
                rowsWritten: dbSum?.rowsWritten || 0,
                readQueries: dbSum?.readQueries || 0
            },
            resetTime: '07:00 WIB (00:00 UTC)',
            lastUpdated: new Date().toISOString()
        }

        setEdgeCache(cacheKey, result, 30) // cache 30 detik di RAM Worker
        return c.json(result)
    } catch (e: any) {
        return c.json({ 
            configured: true, 
            error: 'Gagal mengambil metrik Cloudflare API', 
            detail: e.message 
        }, 500)
    }
})

// --- PATIENT MUTATION AUDIT LOGS (Super Hemat Kuota: HANYA 20 Baris) ---
admin.get('/patient-mutation-logs', async (c) => {
    const page = Math.max(Number(c.req.query('page') || 1), 1)
    const limit = Math.max(Number(c.req.query('limit') || 20), 1)
    const offset = (page - 1) * limit
    const clinicId = c.req.query('clinicId') || null

    let query = `
      SELECT id, clinicId, userId, userEmail, errorMessage, metadata, createdAt 
      FROM error_logs 
      WHERE errorMessage LIKE '[AUDIT]%'
    `
    let countQuery = `
      SELECT COUNT(*) as total 
      FROM error_logs 
      WHERE errorMessage LIKE '[AUDIT]%'
    `
    const params: any[] = []

    if (clinicId) {
      query += ' AND clinicId = ?'
      countQuery += ' AND clinicId = ?'
      params.push(clinicId)
    }

    query += ' ORDER BY createdAt DESC LIMIT ? OFFSET ?'

    const totalRes: any = await c.env.DB.prepare(countQuery).bind(...params).first()
    const { results } = await c.env.DB.prepare(query).bind(...params, limit, offset).all()

    const parsedLogs = (results || []).map((row: any) => {
      let meta: any = null
      try {
        meta = row.metadata ? JSON.parse(row.metadata) : null
      } catch (e) {}
      return {
        ...row,
        parsedMetadata: meta
      }
    })

    return c.json({
      data: parsedLogs,
      pagination: {
        total: totalRes?.total || 0,
        page,
        limit,
        totalPages: Math.ceil((totalRes?.total || 0) / limit)
      }
    })
})

// Super Admin Restore Pasien dari Log Mutasi
admin.post('/patient-mutations/:logId/restore', async (c) => {
    const logId = c.req.param('logId')
    const user = c.get('jwtPayload') || {}

    const logRow: any = await c.env.DB.prepare(
      'SELECT id, clinicId, metadata FROM error_logs WHERE id = ?'
    ).bind(logId).first()

    if (!logRow || !logRow.metadata) {
      return c.json({ error: 'Catatan log tidak ditemukan atau tidak memiliki data cadangan.' }, 404)
    }

    let meta: any = {}
    try {
      meta = JSON.parse(logRow.metadata)
    } catch (e) {}

    const patientId = meta.patientId
    const clinicId = logRow.clinicId

    if (!patientId || !clinicId) {
      return c.json({ error: 'Metadata log tidak lengkap.' }, 400)
    }

    const nowIso = new Date().toISOString()

    // 1. Cek apakah ada record di tabel patients
    const existingPatient: any = await c.env.DB.prepare(
      'SELECT id, rm, name FROM patients WHERE id = ? AND clinicId = ?'
    ).bind(patientId, clinicId).first()

    let restoredName = meta.name || meta.patientName || 'Pasien'
    let restoredRm = meta.rm || '-'

    if (existingPatient) {
      restoredName = existingPatient.name
      restoredRm = existingPatient.rm
      await c.env.DB.prepare(
        'UPDATE patients SET deletedAt = NULL WHERE id = ? AND clinicId = ?'
      ).bind(patientId, clinicId).run()
    } else {
      // Pulihkan dari snapshot
      const snap = meta.snapshot || meta
      await c.env.DB.prepare(
        `INSERT INTO patients (id, clinicId, rm, name, namaSuami, gender, category, address, dob, ageYears, ageMonths, ageDisplay, poli, allergies, keluhan, createdAt, updatedAt, deletedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).bind(
        patientId,
        clinicId,
        restoredRm,
        restoredName,
        snap.namaSuami || null,
        snap.gender || null,
        snap.category || 'Umum',
        snap.address || null,
        snap.dob || null,
        snap.ageYears || null,
        snap.ageMonths || null,
        snap.ageDisplay || null,
        snap.poli || 'Pendaftaran',
        snap.allergies || null,
        snap.keluhan || null,
        snap.createdAt || nowIso,
        nowIso
      ).run()
    }

    // Catat log pemulihan
    try {
      const auditId = crypto.randomUUID()
      const metadataStr = JSON.stringify({
        action: 'RESTORE_PATIENT',
        patientId,
        rm: restoredRm,
        name: restoredName,
        restoredFromLogId: logId,
        restoredAt: nowIso
      })
      await c.env.DB.prepare(
        `INSERT INTO error_logs (id, clinicId, userId, userEmail, errorMessage, metadata, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        auditId,
        clinicId,
        user.uid || null,
        user.email || 'superadmin',
        `[AUDIT] Pasien Dipulihkan: ${restoredName} (${restoredRm})`,
        metadataStr,
        nowIso
      ).run()
    } catch (e) {}

    // Tambah kembali counter pasien di clinic_settings
    try {
      await c.env.DB.prepare('UPDATE clinic_settings SET totalPatients = COALESCE(totalPatients, 0) + 1 WHERE clinicId = ?').bind(clinicId).run()
    } catch (e) {}

    return c.json({ success: true, message: `Pasien ${restoredName} (${restoredRm}) berhasil dipulihkan.` })
})

// --- RM INTEGRITY AUDIT SCANNER ---
admin.get('/rm-audit', async (c) => {
    const clinicId = c.req.query('clinicId') || 'e516fd31-eec0-4a1c-bf58-7575e5449d56'
    
    // Ambil semua nomor RM berformat RM-xxxx untuk klinik ini
    const query = `
      SELECT rm, name, address, createdAt 
      FROM patients 
      WHERE clinicId = ? AND rm LIKE 'RM-%'
      ORDER BY CAST(SUBSTR(rm, 4) AS INTEGER) ASC
    `
    const { results } = await c.env.DB.prepare(query).bind(clinicId).all()
    const patients = (results || []) as any[]

    if (patients.length === 0) {
      return c.json({ totalPatients: 0, minRm: 0, maxRm: 0, totalGaps: 0, gaps: [] })
    }

    const rmMap = new Map<number, any>()
    let minNum = Infinity
    let maxNum = -Infinity

    for (const p of patients) {
      const num = parseInt(p.rm.replace('RM-', ''), 10)
      if (!isNaN(num)) {
        rmMap.set(num, p)
        if (num < minNum) minNum = num
        if (num > maxNum) maxNum = num
      }
    }

    const gaps: any[] = []
    for (let i = minNum; i <= maxNum; i++) {
      if (!rmMap.has(i)) {
        const prevPatient = rmMap.get(i - 1)
        const nextPatient = rmMap.get(i + 1)
        gaps.push({
          missingRm: `RM-${String(i).padStart(4, '0')}`,
          missingNumber: i,
          prevPatient: prevPatient ? { rm: prevPatient.rm, name: prevPatient.name, createdAt: prevPatient.createdAt } : null,
          nextPatient: nextPatient ? { rm: nextPatient.rm, name: nextPatient.name, createdAt: nextPatient.createdAt } : null
        })
      }
    }

    return c.json({
      totalPatients: patients.length,
      minRm: `RM-${String(minNum).padStart(4, '0')}`,
      maxRm: `RM-${String(maxNum).padStart(4, '0')}`,
      totalGaps: gaps.length,
      gaps
    })
})

export default admin
