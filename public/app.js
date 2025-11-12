// public/app.js
const $ = (s) => document.querySelector(s);
const fmt = new Intl.NumberFormat();

const themeToggle = $('#themeToggle');
const loginBtn = $('#loginBtn');
const logoutBtn = $('#logoutBtn');
const meSection = $('#meSection');
const analyticsSection = $('#analyticsSection');
const searchSection = $('#searchSection');
const recommendSection = $('#recommendSection');

const meAvatar = $('#meAvatar');
const meName = $('#meName');
const meHandle = $('#meHandle');
const meVerified = $('#meVerified');
const meCounts = $('#meCounts');
const meRateNote = $('#meRateNote');
const snapshotBtn = $('#snapshotBtn');

const tweetsDiv = $('#tweets');
const tweetsSpinner = $('#tweetsSpinner');
const chartSpinner = $('#chartSpinner');

const qInput = $('#q');
const minFollowersInput = $('#minFollowers');
const verifiedOnlyInput = $('#verifiedOnly');
const searchBtn = $('#searchBtn');
const searchResultsDiv = $('#searchResults');
const searchSpinner = $('#searchSpinner');
const searchRate = $('#searchRate');

const recommendNote = $('#recommendNote');
const recommendList = $('#recommendList');
const recommendSpinner = $('#recommendSpinner');

const tipsList = $('#tipsList');

let CSRF = null;

// THEME
themeToggle.onclick = () => {
    const root = document.documentElement;
    const curr = root.getAttribute('data-theme') || 'dark';
    root.setAttribute('data-theme', curr === 'dark' ? 'light' : 'dark');
    themeToggle.textContent = curr === 'dark' ? '☀️' : '🌙';
};

// AUTH BUTTONS
loginBtn.onclick = () => window.location.href = '/auth/login';
logoutBtn.onclick = async () => {
    await fetch('/auth/logout', { method: 'POST' }).catch(()=>{});
    location.reload();
};

// UTIL
function escapeHtml(str = '') {
    return str.replace(/[&<>"']/g, m => ({
        '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'
    }[m]));
}

async function boot() {
    // Try to load /api/me
    const meRes = await fetch('/api/me');
    await loadTips();
    if (!meRes.ok) {
        // not logged in
        logoutBtn.classList.add('hidden');
        return;
    }
    // logged in
    loginBtn.classList.add('hidden');
    meSection.classList.remove('hidden');
    analyticsSection.classList.remove('hidden');
    searchSection.classList.remove('hidden');
    recommendSection.classList.remove('hidden');

    const meJson = await meRes.json();
    CSRF = meJson.csrfToken || null;
    renderMe(meJson.me);

    // If we have cached analytics, paint instantly (then refresh)
    if (meJson.analyticsCache) {
        renderTweets(meJson.analyticsCache.tweets || []);
        drawFollowerChart(meJson.analyticsCache.series || []);
    }

    // Fresh analytics
    await loadAnalytics();

    // Recommendations & Tips
    await loadRecommendations();
}

function renderMe(p) {
    meAvatar.src = p.profile_image_url;
    meName.textContent = p.name;
    meHandle.textContent = '@' + p.username;
    meVerified.innerHTML = p.verified ? '✅ Verified' : '';
    const f = p.public_metrics || {};
    meCounts.innerHTML = `
    <span class="pill">Followers: ${fmt.format(f.followers_count || 0)}</span>
    <span class="pill">Following: ${fmt.format(f.following_count || 0)}</span>
    <span class="pill">Tweets: ${fmt.format(f.tweet_count || 0)}</span>
  `;
}

async function loadAnalytics() {
    try {
        $('#analyticsStatus').textContent = 'Refreshing...';
        tweetsSpinner.classList.remove('hidden');
        chartSpinner.classList.remove('hidden');
        const r = await fetch('/api/analytics');
        $('#analyticsStatus').textContent = '';
        tweetsSpinner.classList.add('hidden');
        chartSpinner.classList.add('hidden');

        if (r.status === 429) {
            const j = await r.json();
            meRateNote.classList.remove('hidden');
            meRateNote.textContent = 'Rate limit reached; try again later.';
            return;
        }
        if (!r.ok) return;

        const { tweets, series } = await r.json();
        renderTweets(tweets || []);
        drawFollowerChart(series || []);
    } catch {
        tweetsSpinner.classList.add('hidden');
        chartSpinner.classList.add('hidden');
    }
}

function renderTweets(tweets = []) {
    tweetsDiv.innerHTML = '';
    if (!tweets.length) {
        tweetsDiv.innerHTML = '<div class="muted small">No recent tweets found.</div>';
        return;
    }
    tweets.forEach(t => {
        const when = new Date(t.created_at).toLocaleString();
        const el = document.createElement('div');
        el.className = 'tweet';
        el.innerHTML = `
      <div>${escapeHtml(t.text)}</div>
      <div class="meta">🗓 ${when} · ❤️ ${fmt.format(t.likes||0)} · 🔁 ${fmt.format(t.retweets||0)} · 👁 ${t.impressions != null ? fmt.format(t.impressions) : '—'}</div>
    `;
        tweetsDiv.appendChild(el);
    });
}

async function drawFollowerChart(series = []) {
    const labels = series.map(s => s.date);
    const data = series.map(s => s.followers);
    const ctx = document.getElementById('followersChart').getContext('2d');
    if (window.__chart) window.__chart.destroy();
    window.__chart = new Chart(ctx, {
        type: 'line',
        data: { labels, datasets: [{ label: 'Followers', data, tension: 0.3 }] },
        options: { responsive: true, plugins: { legend: { display: false } } }
    });
}

// Snapshot button (force a “today” write via analytics fetch path)
snapshotBtn.onclick = async () => {
    await loadAnalytics();
    alert('Snapshot updated (if missing for today).');
};

// SEARCH
searchBtn.onclick = async () => {
    const q = qInput.value.trim();
    if (!q) return;
    searchSpinner.classList.remove('hidden');
    searchRate.classList.add('hidden');
    searchResultsDiv.innerHTML = '';

    const params = new URLSearchParams({
        q,
        minFollowers: minFollowersInput.value || '',
        verified: verifiedOnlyInput.checked ? 'true' : ''
    });

    const r = await fetch('/api/search?' + params.toString());
    searchSpinner.classList.add('hidden');
    if (r.status === 429) {
        searchResultsDiv.innerHTML = '<div class="muted">Rate limit hit; try later.</div>';
        return;
    }
    if (!r.ok) {
        searchResultsDiv.innerHTML = '<div class="muted">Search failed.</div>';
        return;
    }
    const j = await r.json();
    if (j.rateLimitRemaining !== undefined) {
        searchRate.classList.remove('hidden');
        searchRate.textContent = `Rate limit remaining: ${j.rateLimitRemaining}`;
    }
    renderUserList(j.users || [], searchResultsDiv, true);
};

function renderUserList(list, container, withFollowButton = false) {
    container.innerHTML = '';
    if (!list.length) {
        container.textContent = 'No results.';
        return;
    }
    list.forEach(u => {
        const el = document.createElement('div');
        el.className = 'user';
        el.innerHTML = `
      <img src="${u.profile_image_url}" alt="avatar"/>
      <div>
        <div class="title">${escapeHtml(u.name)} ${u.verified ? '✅' : ''}</div>
        <div class="meta">@${escapeHtml(u.username)}</div>
        <div class="meta">${escapeHtml(u.description || '')}</div>
        <div class="meta">Followers: ${fmt.format(u.public_metrics?.followers_count || 0)}</div>
      </div>
      <div>
        ${withFollowButton ? `<button data-id="${u.id}" class="followBtn">Follow</button>` : ''}
      </div>
    `;
        container.appendChild(el);
    });

    container.querySelectorAll('.followBtn').forEach(btn => {
        btn.onclick = async () => {
            btn.disabled = true;
            const targetId = btn.dataset.id;
            const r = await fetch(`/api/follow/${targetId}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-csrf-token': CSRF || ''
                }
            });
            if (r.status === 429) {
                alert('Rate limit reached; try later.');
            } else if (!r.ok) {
                alert('Follow failed.');
            } else {
                btn.textContent = 'Following ✔';
            }
            btn.disabled = false;
        };
    });
}

// RECOMMENDATIONS
async function loadRecommendations() {
    recommendSpinner.classList.remove('hidden');
    recommendList.innerHTML = '';
    const r = await fetch('/api/recommend');
    recommendSpinner.classList.add('hidden');
    if (!r.ok) {
        recommendNote.textContent = 'Could not load recommendations.';
        return;
    }
    const j = await r.json();
    recommendNote.textContent = j.topic ? `Based on topic: ${j.topic}` : '';
    renderUserList(j.recommended || [], recommendList, true);
}

// TIPS
async function loadTips() {
    const r = await fetch('/api/tips');
    if (!r.ok) return;
    const j = await r.json();
    tipsList.innerHTML = j.tips.map(t => `<li>${escapeHtml(t)}</li>`).join('');
}

boot();
