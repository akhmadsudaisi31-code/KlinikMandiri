import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { jwt } from 'hono/jwt'
import auth from './routes/auth'
import medical from './routes/medical'
import admin from './routes/admin'
import settings from './routes/settings'
import sks from './routes/sks'
import errorLogs from './routes/errorLogs'
import upload from './routes/upload'
import { getEdgeCache, setEdgeCache } from './utils/cache'

type Bindings = {
  DB: D1Database
  JWT_SECRET: string
  RESEND_API_KEY: string
  LAB_RESULTS: R2Bucket
}

const app = new Hono<{ Bindings: Bindings }>()

// Helper to get JWT Secret
const getSecret = (env: Bindings) => {
  if (!env.JWT_SECRET) {
      throw new Error("CRITICAL: JWT_SECRET environment variable is missing. Set it in wrangler.toml or Cloudflare dashboard.");
  }
  return env.JWT_SECRET;
}

// 1. CORS — hanya izinkan origin yang sudah disetujui
app.use('*', async (c, next) => {
  const origin = c.req.header('Origin');
  const allowedOrigins = [
      'https://satset-rm.pages.dev', 
      'https://klinikmandiri.pages.dev',
      'http://localhost:5173',
      'http://localhost:4173'
  ];

  const corsMiddleware = cors({
    origin: (origin) => {
        if (!origin) return allowedOrigins[0];
        if (allowedOrigins.includes(origin)) return origin;
        
        // Izinkan IP lokal HANYA untuk localhost/dev (bukan production Cloudflare Workers)
        // Di production Cloudflare Workers, JWT_SECRET selalu tersedia → ini sebagai guard
        const isLocalDev = !c.env.JWT_SECRET;
        if (isLocalDev && (origin.startsWith('http://192.168.') || origin.startsWith('http://10.'))) {
            return origin;
        }
        
        return allowedOrigins[0];
    },
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  });
  
  return corsMiddleware(c, next);
});

// 2. Global Error Masking
app.onError((err: any, c) => {
  console.error("Global Error Handler:", err);
  const errMsg = err?.message || String(err);
  
  // Deteksi HANYA jika Cloudflare D1 daily quota limit terlampaui secara definitif
  if (errMsg.includes("exceeded D1's free tier daily row read limit")) {
    return c.json({
      error: "Layanan sedang mengalami pemeliharaan sistem sementara. Silakan coba beberapa saat lagi.",
      isD1Limit: true,
      status: 429
    }, 429);
  }

  const status = err.status || 500;
  return c.json({ 
      error: 'Terjadi kesalahan pada server.',
      detail: err.message || String(err),
      status
  }, status);
});

// 3. Health Check
app.get('/', (c) => c.text('KlinikMandiri API is running'))

// --- PROTECTED ROUTES MIDDLEWARE ---

// 1. JWT Verification
app.use('/api/*', async (c, next) => {
  const path = c.req.path
  if (path.includes('/auth/login') || path.includes('/auth/register') || path.includes('/auth/reset-password')
    || (path.includes('/errors') && c.req.method === 'POST')) { 
    return next()
  }
  
  const secret = c.env.JWT_SECRET;
  if (!secret) {
      throw new Error("JWT_SECRET environment variable is missing. Authentication cannot function.");
  }

  const handler = jwt({
    secret,
    alg: 'HS256'
  })
  
  return handler(c, next)
})

// 3. Demo Sandboxing Middleware (Prevent writes for demo users)
app.use('/api/*', async (c, next) => {
  const method = c.req.method
  const payload: any = c.get('jwtPayload')
  
  if (['POST', 'PUT', 'DELETE'].includes(method) && payload?.uid?.startsWith('demo-')) {
    console.log(`[DEMO] Simulating ${method} request for user ${payload.uid}`);
    return c.json({ 
      success: true, 
      message: 'Mode Demo: Perubahan disimulasikan dan tidak disimpan ke server agar akun demo tetap bersih.',
      isDemo: true 
    }, 200)
  }
  return next()
})

// 2. Clinic Status & Admin Check
app.use('/api/*', async (c, next) => {
  const path = c.req.path
  if (path.includes('/auth/login') || path.includes('/auth/register') || path.includes('/auth/me') || path.includes('/auth/renew') || path.includes('/auth/reset-password') || path.includes('/auth/refresh-token')) {
    return next()
  }

  const payload: any = c.get('jwtPayload')
  if (!payload) return next(); // Should be caught by JWT middleware but just in case
  
  if (payload.isAdmin !== 1) {
    // Cek status dari JWT payload secara instan (tanpa DB Query)
    if (payload.status !== 'active') {
        return c.json({ error: 'Akun Anda belum aktif atau telah ditangguhkan.', status: payload.status || 'inactive' }, 403)
    }
    
    if (payload.validUntil && new Date(payload.validUntil).getTime() < Date.now()) {
        return c.json({ error: 'Masa aktif langganan habis.', status: 'expired', validUntil: payload.validUntil }, 403)
    }
  }
  
  return next()
})

// --- MOUNT ROUTERS ---
app.route('/api/auth', auth)
app.route('/api', medical)
app.route('/api', settings)
app.route('/api/admin', admin)
app.route('/api/sks', sks)
app.route('/api/upload', upload)
app.route('/api', errorLogs)

// Global Broadcast GET for clinic users (edge cached 60s)
app.get('/api/broadcast', async (c) => {
    const cacheKey = 'global_broadcasts';
    const cached = getEdgeCache(cacheKey);
    if (cached !== null) return c.json(cached);

    try {
        const { results } = await c.env.DB.prepare(
            "SELECT id, message, createdAt FROM broadcasts WHERE createdAt >= datetime('now', '-14 days') ORDER BY createdAt DESC LIMIT 10"
        ).all();
        const payload = { items: results || [] };
        setEdgeCache(cacheKey, payload, 60);
        return c.json(payload);
    } catch (e) {
        return c.json({ items: [] });
    }
});

export default app
