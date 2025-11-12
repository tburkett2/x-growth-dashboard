<!doctype html>
<html lang="en" data-theme="dark">
    <head>
    <meta charset="utf-8"/>
    <meta name="viewport" content="width=device-width,initial-scale=1"/>
    <title>X Growth Dashboard</title>
<link rel="stylesheet" href="/public/styles.css"/>
</head>
<body>
<header class="topbar">
    <div class="left">
        <h1>🚀 X Growth Dashboard</h1>
    </div>
    <div class="right">
        <button id="themeToggle" class="secondary">🌙</button>
        <button id="loginBtn">Login with X</button>
        <button id="logoutBtn" class="secondary">Logout</button>
    </div>
</header>

<main>
    <!-- AUTH / PROFILE -->
    <section id="meSection" class="card hidden">
        <div class="section-head">
            <h2>Your Profile</h2>
            <button id="snapshotBtn" class="secondary smallbtn">Snapshot Today</button>
        </div>
        <div class="me">
            <img id="meAvatar" alt="avatar"/>
            <div>
                <div id="meName" class="title"></div>
                <div id="meHandle" class="muted"></div>
                <div id="meVerified"></div>
                <div id="meCounts" class="counts"></div>
            </div>
        </div>
        <div id="meRateNote" class="muted small hidden"></div>
    </section>

    <!-- ANALYTICS -->
    <section id="analyticsSection" class="card hidden">
        <div class="section-head">
            <h2>Analytics</h2>
            <span id="analyticsStatus" class="muted small"></span>
        </div>

        <div id="tweetsSection">
            <h3>Recent Tweets (last 10)</h3>
            <div id="tweets" class="list"></div>
            <div id="tweetsSpinner" class="spinner hidden"></div>
        </div>

        <h3>Follower Growth (7 days)</h3>
        <canvas id="followersChart"></canvas>
        <div id="chartSpinner" class="spinner hidden"></div>
    </section>

    <!-- SEARCH -->
    <section id="searchSection" class="card hidden">
        <h2>Find Accounts in Your Niche</h2>
        <div class="row">
            <input id="q" placeholder="keyword e.g. 'web3', 'photography'"/>
            <input id="minFollowers" type="number" min="0" placeholder="Min followers"/>
            <label class="chk"><input id="verifiedOnly" type="checkbox"/> Verified only</label>
            <button id="searchBtn">Search</button>
        </div>
        <div id="searchResults" class="list"></div>
        <div id="searchSpinner" class="spinner hidden"></div>
        <div id="searchRate" class="muted small hidden"></div>
    </section>

    <!-- RECOMMEND -->
    <section id="recommendSection" class="card hidden">
        <h2>Recommended for You</h2>
        <div id="recommendNote" class="muted small"></div>
        <div id="recommendList" class="list"></div>
        <div id="recommendSpinner" class="spinner hidden"></div>
    </section>

    <!-- TIPS -->
    <section id="tipsSection" class="card">
        <div class="section-head">
            <h2>Growth Tips</h2>
        </div>
        <ul id="tipsList"></ul>
        <p class="muted small">Tip: on Replit free tier, use an external pinger (e.g., UptimeRobot) to hit <code>/tasks/run</code> daily for automated snapshots.</p>
    </section>
</main>

<script src="/public/chart.umd.js"></script>
<script src="/public/app.js" type="module"></script>
</body>
</html>
