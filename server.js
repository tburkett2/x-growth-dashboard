// server.js
// Core server: OAuth 2.0 PKCE, session security, analytics cache, search, follow with CSRF, rate limit handling.

import express from 'express';
import helmet from 'helmet';
import cookieSession from 'cookie-session';
import fetch from 'node-fetch';
import { TwitterApi } from 'twitter-api-v2';
import { v4 as uuidv4 } from 'uuid';
import { makePkcePair } from './pkce.js';
import db, { keys } from './db.js';

const app = express();
app.set('trust proxy', 1);

// ----- ENV -----
const PORT = process.env.PORT || 3000;
const TWITTER_CLIENT_ID = process.env.TWITTER_CLIENT_ID;
const TWITTER_CALLBACK_URL = process.env.TWITTER_CALLBACK_URL; // required
const SESSION_SECRET = process.env.SESSION_SECRET || 'change-me';

// ----- SECURITY MIDDLEWARE -----
app.use(helmet());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieSession({
    name: 'sess',
    secret: SESSION_SECRET,
    httpOnly: true,
    sameSite: 'lax',
    secure: 'auto',
    maxAge: 1000 * 60 * 60 * 24 * 7
}));

// ----- STATIC -----
app.use('/public', express.static('public'));

// ----- OAUTH SCOPES -----
// We request basic read scopes + follows.write (one-click follow) + offline.access (refresh)
const SCOPES = [
    'tweet.read',
    'users.read',
    'follows.read',
    'follows.write',
    'offline.access'
].join(' ');

// Helper: create authed client; refresh token if needed
async function getAuthedClient(uid) {
    let accessToken = await db.get(keys.token(uid));
    const refreshToken = await db.get(keys.refresh(uid));

    // If no access token (or we got a 401 later), try refresh flow
    if (!accessToken && refreshToken) {
        const tokenRes = await fetch('https://api.x.com/2/oauth2/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'refresh_token',
                refresh_token: refreshToken,
                client_id: TWITTER_CLIENT_ID
            })
        });
        const tokenJson = await tokenRes.json();
        if (!tokenRes.ok) {
            throw new Error('Token refresh failed');
        }
        accessToken = tokenJson.access_token;
        await db.set(keys.token(uid), accessToken);
        if (tokenJson.refresh_token) await db.set(keys.refresh(uid), tokenJson.refresh_token);
    }

    return new TwitterApi(accessToken);
}

// Helper: require session login
function requireAuth(req, res, next) {
    if (!req.session.uid) return res.status(401).json({ error: 'Not authenticated' });
    return next();
}

// Helper: extract X rate-limit headers if available (for friendly messages)
function pickRateLimitFromError(err) {
    try {
        const headers = err?.data?.headers || err?.headers || err?.response?.headers;
        if (!headers) return null;
        const remaining = headers['x-rate-limit-remaining'] || headers.get?.('x-rate-limit-remaining');
        const reset = headers['x-rate-limit-reset'] || headers.get?.('x-rate-limit-reset');
        return { remaining, reset };
    } catch {
        return null;
    }
}

// ----- AUTH -----
// GET /auth/login => start OAuth with PKCE
app.get('/auth/login', async (req, res) => {
    try {
        if (!TWITTER_CLIENT_ID || !TWITTER_CALLBACK_URL) {
            return res.status(500).send('Missing TWITTER_CLIENT_ID or TWITTER_CALLBACK_URL.');
        }
        const { code_verifier, code_challenge } = await makePkcePair();
        const state = uuidv4();
        req.session.pkce = { code_verifier, state };

        const params = new URLSearchParams({
            response_type: 'code',
            client_id: TWITTER_CLIENT_ID,
            redirect_uri: TWITTER_CALLBACK_URL,
            scope: SCOPES,
            state,
            code_challenge,
            code_challenge_method: 'S256'
        });

        return res.redirect(`https://api.x.com/2/oauth2/authorize?${params.toString()}`);
    } catch (e) {
        console.error('Login error', e);
        return res.status(500).send('Auth init failed.');
    }
});

// GET /auth/callback => exchange code for tokens; store in session + DB
app.get('/auth/callback', async (req, res) => {
    try {
        const { code, state } = req.query;
        const pkce = req.session.pkce;
        if (!pkce || state !== pkce.state) {
            return res.status(400).send('State mismatch. Try again.');
        }

        const tokenRes = await fetch('https://api.x.com/2/oauth2/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                client_id: TWITTER_CLIENT_ID,
                code: code.toString(),
                redirect_uri: TWITTER_CALLBACK_URL,
                code_verifier: pkce.code_verifier
            })
        });

        const tokenJson = await tokenRes.json();
        if (!tokenRes.ok) {
            console.error('Token exchange failed:', tokenJson);
            return res.status(500).send('Token exchange failed.');
        }

        // With the access token, fetch the authenticated user
        const client = new TwitterApi(tokenJson.access_token);
        const me = await client.v2.me({
            'user.fields': ['name', 'username', 'profile_image_url', 'verified', 'public_metrics', 'created_at', 'description']
        });

        const uid = me.data.id;
        // Persist tokens + profile (never send tokens to client)
        await db.set(keys.token(uid), tokenJson.access_token);
        if (tokenJson.refresh_token) await db.set(keys.refresh(uid), tokenJson.refresh_token);
        await db.set(keys.profile(uid), me.data);

        // Session: only store uid and CSRF token (for POST follow)
        req.session.uid = uid;
        req.session.csrf = uuidv4(); // CSRF token used as header for follow

        return res.redirect('/');
    } catch (e) {
        console.error('Callback error', e);
        return res.status(500).send('Auth error.');
    }
});

// ----- API: /api/me => profile + cached analytics (if any) -----
// Never expose tokens. We also return the CSRF token for follow actions.
app.get('/api/me', requireAuth, async (req, res) => {
    try {
        const uid = req.session.uid;
        const profile = await db.get(keys.profile(uid));
        const cache = await db.get(keys.analyticsCache(uid)); // { ts, tweets, series }
        res.json({
            me: profile,
            analyticsCache: cache || null,
            csrfToken: req.session.csrf || null
        });
    } catch (e) {
        console.error('ME error', e);
        res.status(500).json({ error: 'Failed to load /api/me' });
    }
});

// Helper: compute analytics => last 10 tweets (likes/retweets/impressions) + follower series (7d)
async function buildAnalytics(uid) {
    const client = await getAuthedClient(uid);

    // 1) Last 10 tweets with metrics
    let tweets = [];
    try {
        const fields = ['created_at', 'public_metrics', 'non_public_metrics'];
        const rsp = await client.v2.userTimeline(uid, {
            max_results: 10,
            'tweet.fields': fields
        });
        tweets = (rsp.tweets || []).map(t => ({
            id: t.id,
            text: t.text,
            created_at: t.created_at,
            likes: t.public_metrics?.like_count ?? 0,
            retweets: t.public_metrics?.retweet_count ?? 0,
            impressions: t.non_public_metrics?.impression_count ?? null
        }));
    } catch (e) {
        // If your tier doesn’t support non_public_metrics, impressions will be null.
        // Still return public metrics.
        const rl = pickRateLimitFromError(e);
        console.warn('Timeline error', e.message, rl || '');
    }

    // 2) Follower series from Replit DB (7 daily snapshots; null where missing)
    const dates = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(now.getDate() - i);
        dates.push(d.toISOString().slice(0, 10));
    }
    const series = [];
    for (const d of dates) {
        const v = await db.get(keys.followersDaily(uid, d));
        series.push({ date: d, followers: v ?? null });
    }

    // Also, take today's snapshot if missing
    const todayKey = dates[dates.length - 1];
    const todayValue = await db.get(keys.followersDaily(uid, todayKey));
    if (todayValue == null) {
        try {
            const me = await client.v2.me({ 'user.fields': ['public_metrics'] });
            const count = me.data.public_metrics?.followers_count ?? 0;
            await db.set(keys.followersDaily(uid, todayKey), count);
            series[series.length - 1] = { date: todayKey, followers: count };
        } catch (e) {
            console.warn('Snapshot today failed:', e.message);
        }
    }

    return { tweets, series };
}

// GET /api/analytics => fetch latest analytics, cache them (TTL ~ 120s)
app.get('/api/analytics', requireAuth, async (req, res) => {
    try {
        const uid = req.session.uid;
        const cache = await db.get(keys.analyticsCache(uid));
        const now = Date.now();
        if (cache && now - cache.ts < 120000) {
            // Serve cached to avoid rate hits
            return res.json({ tweets: cache.tweets, series: cache.series, cached: true });
        }
        const data = await buildAnalytics(uid);
        await db.set(keys.analyticsCache(uid), { ts: now, ...data });
        res.json({ ...data, cached: false });
    } catch (e) {
        const rl = pickRateLimitFromError(e);
        if (e?.code === 429) {
            return res.status(429).json({
                error: 'Rate limit reached; try again later.',
                rateLimit: rl
            });
        }
        console.error('Analytics error', e);
        res.status(500).json({ error: 'Failed to build analytics' });
    }
});

// GET /api/search?q=...&minFollowers=...&verified=...
app.get('/api/search', requireAuth, async (req, res) => {
    try {
        const uid = req.session.uid;
        const q = (req.query.q || '').toString().trim();
        const minFollowers = Number(req.query.minFollowers || 0);
        const verifiedOnly = String(req.query.verified || '').toLowerCase() === 'true';
        if (!q) return res.status(400).json({ error: 'Missing q' });

        const client = await getAuthedClient(uid);
        // v2 users search endpoint
        const search = await client.v2.get('users/search', {
            q, max_results: 20,
            'user.fields': 'name,username,verified,public_metrics,profile_image_url,description'
        });

        const raw = search?.data || [];
        const filtered = raw.filter(u => {
            const followers = u.public_metrics?.followers_count ?? 0;
            const passFollowers = followers >= minFollowers;
            const passVerified = verifiedOnly ? !!u.verified : true;
            return passFollowers && passVerified;
        });

        // Rate-limit info if available on the response
        const remaining = search?.rateLimit?.remaining ?? undefined;

        res.json({ users: filtered.slice(0, 20), rateLimitRemaining: remaining });
    } catch (e) {
        const rl = pickRateLimitFromError(e);
        if (e?.code === 429) {
            return res.status(429).json({
                error: 'Rate limit reached; try later.',
                rateLimit: rl
            });
        }
        console.error('Search error', e);
        res.status(500).json({ error: 'Search failed' });
    }
});

// POST /api/follow/:id  (CSRF-protected)
// Client must send header: x-csrf-token: <token we issued in /api/me>
app.post('/api/follow/:id', requireAuth, async (req, res) => {
    try {
        const uid = req.session.uid;
        const targetId = req.params.id;
        if (!targetId) return res.status(400).json({ error: 'Missing target user id' });

        // CSRF check
        const token = req.headers['x-csrf-token'];
        if (!token || token !== req.session.csrf) {
            return res.status(403).json({ error: 'Invalid CSRF token' });
        }

        const client = await getAuthedClient(uid);
        const resp = await client.v2.follow(uid, targetId);

        // If the lib exposes rateLimit, pass down remaining for UI
        const remaining = resp?.rateLimit?.remaining ?? undefined;
        res.json({ ok: true, result: resp?.data ?? resp, rateLimitRemaining: remaining });
    } catch (e) {
        const rl = pickRateLimitFromError(e);
        if (e?.code === 429) {
            return res.status(429).json({
                error: 'Rate limit reached; try again later.',
                rateLimit: rl
            });
        }
        console.error('Follow error', e);
        res.status(500).json({ error: 'Follow failed' });
    }
});

// GET /api/recommend => naive "you may like" based on following/bio terms
app.get('/api/recommend', requireAuth, async (req, res) => {
    try {
        const uid = req.session.uid;
        const client = await getAuthedClient(uid);

        let topic = 'creators';
        try {
            // Try to use following bios to extract keywords
            const following = await client.v2.following(uid, { max_results: 25, 'user.fields': ['description'] });
            const bios = (following.data || []).map(u => u.description || '').join(' ');
            const words = Array.from(new Set(bios.toLowerCase().match(/[a-z]{4,}/g) || []));
            if (words.length) topic = words[0];
        } catch {
            // fallback: current user's bio
            const me = await client.v2.me({ 'user.fields': ['description'] });
            const bio = me.data.description || '';
            const words = Array.from(new Set(bio.toLowerCase().match(/[a-z]{4,}/g) || []));
            if (words.length) topic = words[0];
        }

        const search = await client.v2.get('users/search', {
            q: topic, max_results: 20,
            'user.fields': 'name,username,verified,public_metrics,profile_image_url,description'
        });

        const pool = search?.data || [];
        const ranked = pool.sort((a, b) => (b.public_metrics?.followers_count ?? 0) - (a.public_metrics?.followers_count ?? 0));
        res.json({ recommended: ranked.slice(0, 5), topic, rateLimitRemaining: search?.rateLimit?.remaining ?? undefined });
    } catch (e) {
        const rl = pickRateLimitFromError(e);
        if (e?.code === 429) {
            return res.status(429).json({ error: 'Rate limit hit', rateLimit: rl });
        }
        console.error('Recommend error', e);
        res.status(500).json({ error: 'Recommend failed' });
    }
});

// GET /api/tips => static tips
const GROWTH_TIPS = [
    'Tweet 1–3×/day; reply to 10 niche creators with value.',
    'Pin your best performing post; tighten your bio & CTA.',
    'Use media (carousels/shorts) to lift CTR.',
    'Join 2–3 meaningful convos daily (no link drops).',
    'Batch 7 days of posts each Sunday.'
];
app.get('/api/tips', (_, res) => res.json({ tips: GROWTH_TIPS }));

// Optional: simple "task runner" you can ping daily (UptimeRobot) to snapshot followers.
// Requires an active session cookie; unauthenticated pings skip work but keep uptime checks happy.
app.get('/tasks/run', async (req, res) => {
    try {
        const uid = req.session?.uid;
        if (!uid) return res.json({ ok: true, note: 'No active session; skipping.' });

        const client = await getAuthedClient(uid);
        const me = await client.v2.me({ 'user.fields': ['public_metrics'] });
        const count = me.data.public_metrics?.followers_count ?? 0;
        const today = new Date().toISOString().slice(0, 10);
        await db.set(keys.followersDaily(uid, today), count);

        res.json({ ok: true, date: today, followers: count });
    } catch (e) {
        console.error('Task error', e);
        res.status(500).json({ error: 'Task failed' });
    }
});

// Root -> serve frontend
app.get('/', (req, res) => res.sendFile(process.cwd() + '/public/index.html'));

app.listen(PORT, () => {
    console.log('Server listening on port', PORT);
});
