// ==UserScript==
// @name         Instagram minimal
// @namespace    local.instagram.minimal
// @version      3.7
// @noframes
// @description  Calm Instagram web: following-only feed showing only the newest 5 posts, no Reels, no Explore, no notifications, no way out of the following feed. Reels shared from other apps play. Messages, profile, posts and stories stay.
// @match        https://www.instagram.com/*
// @run-at       document-start
// @grant        GM_registerMenuCommand
// @grant        GM_info
// @homepageURL  https://github.com/twysie-arc/instagram-minimal
// @updateURL    https://raw.githubusercontent.com/twysie-arc/instagram-minimal/main/Instagram-minimal.user.js
// @downloadURL  https://raw.githubusercontent.com/twysie-arc/instagram-minimal/main/Instagram-minimal.user.js
// ==/UserScript==

(function () {
  'use strict';

  // ---------- Settings ----------
  var POST_LIMIT = 5;                       // newest posts shown in the feed
  var HOME_FEED = '/?variant=following';    // feed with only accounts you follow
  var DM_HOME = '/direct/inbox/';
  var FOLLOW_REQUESTS = '/accounts/activity/?followRequests=1';

  // Paths that always redirect to your messages.
  var BLOCKED = ['/explore', '/reels', '/reel/', '/directory', '/web/search'];

  // Menu icons to hide (English + German). Home, Messages, Create and Profile stay.
  var HIDE_LABELS = [
    'search', 'explore', 'reels', 'notifications',
    'suche', 'entdecken', 'benachrichtigungen'
  ];
  // Instagram's own create button, so it is never hidden and can be reused.
  var CREATE_LABELS = ['new post', 'create', 'neuer beitrag', 'erstellen', 'beitrag erstellen'];

  // ---------- Navigation helpers ----------
  // Every page change the script makes is marked, so it never counts as "opening Instagram".
  function go(url, replace) {
    try { sessionStorage.setItem('igmin_nav', String(Date.now())); } catch (e) {}
    if (replace) location.replace(url); else location.assign(url);
  }

  function cameFromInstagram() {
    try {
      var t = parseInt(sessionStorage.getItem('igmin_nav') || '0', 10);
      if (t && Date.now() - t < 15000) return true;
    } catch (e) {}
    try {
      var nav = performance.getEntriesByType('navigation')[0];
      if (nav && (nav.type === 'reload' || nav.type === 'back_forward')) return true;
    } catch (e) {}
    try {
      if (document.referrer && new URL(document.referrer).origin === location.origin) return true;
    } catch (e) {}
    return false;
  }
  var internalArrival = cameFromInstagram();
  try { sessionStorage.removeItem('igmin_nav'); } catch (e) {}

  // ---------- Reels sent to you from outside (WhatsApp etc.) ----------
  // A reel link opened from another app may play, that one reel only.
  function reelId(path) {
    var m = path.match(/^\/reels?\/([A-Za-z0-9_-]+)/);
    if (!m || m[1] === 'audio') return null;
    return m[1];
  }
  function allowedReel() {
    try { return sessionStorage.getItem('igmin_reel'); } catch (e) { return null; }
  }
  // A reel someone sent you in a chat counts the same way: tapping it in the chat
  // plays that one reel only (swiping on to other reels is still blocked).
  function inChat(path) { return /^\/direct\/t\//.test(path || ''); }
  function cameFromChat() {
    try { return !!document.referrer && inChat(new URL(document.referrer).pathname); } catch (e) { return false; }
  }
  function allowReel(id) { try { sessionStorage.setItem('igmin_reel', id); } catch (e) {} }

  var openedReel = reelId(location.pathname);
  var sharedReel = !!openedReel && !internalArrival;
  if (openedReel && (sharedReel || cameFromChat())) allowReel(openedReel);

  // ---------- Redirects ----------
  function isBlockedPath(path) {
    var r = reelId(path);
    if (r && r === allowedReel()) return false;
    return BLOCKED.some(function (p) { return path.indexOf(p) === 0; });
  }

  function needsFollowingVariant(u) {
    return u.pathname === '/' && u.searchParams.get('variant') !== 'following';
  }

  // Stories: you pick one person from the list; the viewer may never roll on to the next person.
  function storyUser(path) {
    var m = path.match(/^\/stories\/([^\/?#]+)/);
    if (!m || m[1] === 'highlights') return null;
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }

  function storyBlocked(path) {
    var u = storyUser(path);
    if (!u) return false;
    if (typeof isCreating === 'function' && isCreating()) return false;  // your own story being made
    try { return sessionStorage.getItem('igmin_story_user') !== u; } catch (e) { return false; }
  }

  // A story you tap inside your messages (a chat, or the chat list) opens too:
  // that one person only. When the viewer tries to roll on to someone else,
  // or you close it, you land back in your messages.
  function inDirect(path) { return /^\/direct\//.test(path || ''); }
  function allowStoryFromDirect(user, from) {
    try {
      sessionStorage.setItem('igmin_story_user', user);
      sessionStorage.setItem('igmin_story_back', from);
    } catch (e) {}
  }
  // A story you tap on someone's own profile page (their picture) opens too:
  // that one person only, whether you follow them or not. When the viewer tries
  // to roll on to someone else, or you close it, you land back on that profile.
  var NOT_PROFILES = ['', 'create', 'direct', 'stories', 'explore', 'reels', 'reel', 'p', 'tv',
    'accounts', 'directory', 'web', 'about', 'legal', 'challenge', 'emails', 'session'];
  function profileOf(path) {
    var m = (path || '').match(/^\/([^\/?#]+)/);
    if (!m) return null;
    var name = m[1];
    try { name = decodeURIComponent(name); } catch (e) {}
    name = name.toLowerCase();
    return NOT_PROFILES.indexOf(name) === -1 ? name : null;
  }
  function onOwnProfile(user, path) {
    return !!user && profileOf(path) === String(user).toLowerCase();
  }
  // Where to go when the viewer tries to move to another person's stories.
  function storyExit() {
    var back = null;
    try { back = sessionStorage.getItem('igmin_story_back'); } catch (e) {}
    return back && (inDirect(back) || profileOf(back)) ? back : HOME_FEED;
  }

  // A fresh page load of a story page counts as your deliberate choice.
  try {
    var openedUser = storyUser(location.pathname);
    if (openedUser) sessionStorage.setItem('igmin_story_user', openedUser);
  } catch (e) {}
  // ...and if that page was opened from your messages, closing it leads back there.
  try {
    var refPath = document.referrer ? new URL(document.referrer).pathname : '';
    if (openedUser && (inDirect(refPath) || onOwnProfile(openedUser, refPath))) allowStoryFromDirect(openedUser, refPath);
  } catch (e) {}

  // Remembers what you tapped: a reel in a chat, a story in your messages or on
  // that person's own profile. Only that one reel or person is allowed.
  function noteMove(from, to) {
    var rid = reelId(to);
    if (rid && inChat(from)) allowReel(rid);
    var sid = storyUser(to);
    if (sid && (inDirect(from) || onOwnProfile(sid, from))) allowStoryFromDirect(sid, from);
    // Right after making a story, Instagram may show it to you: that one is yours, let it open.
    if (sid && /^\/create/.test(from || '')) allowStoryFromDirect(sid, HOME_FEED);
  }

  // While a create window (or any pop-up) is open on the following feed, Instagram may
  // briefly drop "?variant=following" from the address. Reloading then would throw away
  // the photo or video you picked, so only the address is put right, without a reload.
  function onFollowingHome() {
    return location.pathname === '/' && new URLSearchParams(location.search).get('variant') === 'following';
  }
  function busyOnHome() {
    try { return isCreating() || !!document.querySelector('[role="dialog"]'); } catch (e) { return false; }
  }
  function withFollowing(u) {
    u.searchParams.set('variant', 'following');
    return u.pathname + u.search + u.hash;
  }

  // For reports: which kind of page was sent away, and from where (no names, no links).
  function pageKind(path) {
    if (path === '/') return 'home';
    if (/^\/create/.test(path)) return 'create';
    if (inChat(path)) return 'chat';
    if (inDirect(path)) return 'messages';
    if (reelId(path)) return 'reel';
    if (/^\/stories\//.test(path)) return 'story';
    if (/^\/p\//.test(path)) return 'post';
    return profileOf(path) ? 'profile' : 'other';
  }
  function noteRedirect(from, to) {
    try { sessionStorage.setItem('igmin_bounce', pageKind(from) + ' > ' + pageKind(to)); } catch (e) {}
  }

  // Firefox may run this script apart from the page. Then the history guard below never
  // sees Instagram's own page changes, so the page you were on is remembered here as well.
  var lastPath = location.pathname;
  var cameFrom = lastPath;
  var wasFollowingHome = false;
  function check() {
    var path = location.pathname;
    if (path !== lastPath) {
      noteMove(lastPath, path);
      cameFrom = lastPath;
      lastPath = path;
    }
    var here = new URL(location.href);
    if (isBlockedPath(path) || storyBlocked(path)) noteRedirect(cameFrom, path);
    if (isBlockedPath(path)) {
      go(DM_HOME, true);
    } else if (needsFollowingVariant(here)) {
      if (wasFollowingHome && busyOnHome()) {
        try { history.replaceState(history.state, '', withFollowing(here)); }
        catch (e) { noteRedirect(cameFrom, path); go(HOME_FEED, true); }
      } else {
        noteRedirect(cameFrom, path);
        go(HOME_FEED, true);
      }
    } else if (storyBlocked(path)) {
      go(storyExit(), true);
    }
    wasFollowingHome = onFollowingHome();
  }
  check();

  // Instagram changes pages without reloading, so guard history changes too.
  ['pushState', 'replaceState'].forEach(function (name) {
    var orig = history[name];
    history[name] = function (state, title, url) {
      if (url != null) {
        try {
          var u = new URL(url, location.href);
          if (u.origin === location.origin) {
            noteMove(location.pathname, u.pathname);
            if (isBlockedPath(u.pathname) || storyBlocked(u.pathname)) noteRedirect(location.pathname, u.pathname);
            if (isBlockedPath(u.pathname)) { go(DM_HOME, true); return; }
            if (needsFollowingVariant(u)) {
              if (onFollowingHome() && busyOnHome()) {
                var args = Array.prototype.slice.call(arguments);
                args[2] = withFollowing(u);
                return orig.apply(this, args);
              }
              noteRedirect(location.pathname, u.pathname);
              go(HOME_FEED, false); return;
            }
            if (storyBlocked(u.pathname)) { go(storyExit(), true); return; }
          }
        } catch (e) {}
      }
      return orig.apply(this, arguments);
    };
  });
  window.addEventListener('popstate', check);
  // Runs before Instagram reacts to a tap, so the page you tapped on is always known.
  window.addEventListener('click', check, true);
  setInterval(check, 1000);

  // ---------- Black and white, calm ----------
  var style = document.createElement('style');
  var FONT = 'Georgia, "Times New Roman", serif';   // one calm font for everything
  style.textContent = [
    // While you create a post or story, Instagram looks and behaves exactly as normal.
    'html:not(.igmin-create) *, html:not(.igmin-create) *::before, html:not(.igmin-create) *::after { transition: none !important; box-shadow: none !important; text-shadow: none !important; }',
    // No animations, except loading spinners, so you can see that something is still loading.
    'html:not(.igmin-create) *:not(.igmin-anim):not(.igmin-anim *):not(.igmin-anim-wrap), html:not(.igmin-create) *:not(.igmin-anim):not(.igmin-anim *):not(.igmin-anim-wrap)::before, html:not(.igmin-create) *:not(.igmin-anim):not(.igmin-anim *):not(.igmin-anim-wrap)::after { animation: none !important; }',
    // Simple look: one serif font, no underlines, square images in posts
    'html:not(.igmin-create), html:not(.igmin-create) body, html:not(.igmin-create) body *:not(svg):not(svg *) { font-family: ' + FONT + ' !important; letter-spacing: 0.01em; }',
    'a { text-decoration: none !important; }',
    'article img, article video { border-radius: 0 !important; }',
    // Stories: a row of circles with names, swipe sideways
    '#igmin-stories { display: flex; flex-direction: row; gap: 14px; overflow-x: auto; overflow-y: hidden; padding: 14px 16px; scrollbar-width: none; touch-action: pan-x; }',
    '#igmin-stories::-webkit-scrollbar { display: none; }',
    '#igmin-stories a { flex: 0 0 auto; width: 72px; display: flex; flex-direction: column; align-items: center; color: inherit !important; }',
    '#igmin-stories .igmin-ring { width: 68px; height: 68px; border-radius: 50%; box-sizing: border-box; padding: 3px; }',
    '#igmin-stories .igmin-dot { width: 100%; height: 100%; border-radius: 50%; box-sizing: border-box; background: #d4d4d4; border: 3px solid var(--igmin-bg, #fff); }',
    '#igmin-stories .igmin-name { margin-top: 6px; font-size: 12px; max-width: 72px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center; }',
    '#igmin-stories .igmin-msg { font-size: 14px; opacity: 0.6; padding: 8px 4px; align-self: center; }',
    '#igmin-stories .igmin-dot.igmin-add { display: flex; align-items: center; justify-content: center; font: 300 30px/1 system-ui, sans-serif !important; color: #555; }',
    // Create button in the bottom menu
    '#igmin-create { display: flex; align-items: center; justify-content: center; }',
    '#igmin-create a { display: flex; align-items: center; justify-content: center; padding: 10px; color: inherit !important; }',
    // Notice when an Instagram update seems to have broken something
    '#igmin-health { position: fixed; top: 8px; left: 8px; right: 8px; z-index: 2147483646; background: #222; color: #fff; font: 13px/1.45 system-ui, sans-serif !important; padding: 10px 40px 10px 12px; border-radius: 8px; }',
    '#igmin-health .igmin-close { position: absolute; top: 2px; right: 4px; background: none; border: 0; color: #fff; font: 22px/1 system-ui, sans-serif !important; padding: 8px; }',
    '#igmin-form { position: fixed; left: 12px; right: 12px; top: 20%; z-index: 2147483646; background: #fff; color: #000; border-radius: 12px; padding: 18px; font: 15px/1.4 system-ui, sans-serif !important; }',
    '#igmin-form-back { position: fixed; top: 0; left: 0; right: 0; bottom: 0; z-index: 2147483645; background: rgba(0,0,0,0.5); }',
    '#igmin-form textarea { display: block; width: 100%; box-sizing: border-box; min-height: 110px; margin: 10px 0 12px; padding: 10px; border: 1px solid #bbb; border-radius: 8px; font: 15px/1.4 system-ui, sans-serif !important; }',
    '#igmin-form button { border: 0; border-radius: 6px; padding: 10px 16px; font: 600 14px/1 system-ui, sans-serif !important; margin-right: 8px; }',
    '#igmin-form .igmin-send { background: #000; color: #fff; }',
    '#igmin-form .igmin-cancel { background: #eee; color: #000; }',
    '#igmin-health .igmin-report { display: inline-block; margin-top: 8px; background: #fff; color: #000; border: 0; border-radius: 6px; font: 600 13px/1 system-ui, sans-serif !important; padding: 9px 14px; }',
    // Reels links, Explore links, like counts
    'a[href="/reels/"], a[href$="/reels/"], a[href^="/reel/"], a[href^="/explore/"], a[href*="/liked_by/"] { display: none !important; }',
    // The pause screen before Instagram opens
    '#igmin-gate { position: fixed; top: 0; left: 0; right: 0; bottom: 0; z-index: 2147483647; background: #000; color: #d8d8d8; display: flex; align-items: center; justify-content: center; opacity: 1; transition: opacity 0.8s ease !important; }',
    '#igmin-gate .igmin-box { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 0 28px; }',
    '#igmin-gate svg { width: min(44vw, 30vh, 190px); height: auto; overflow: visible; }',
    '#igmin-gate .igmin-ask { margin-top: 34px; min-height: 1.3em; font: italic 300 clamp(26px, 7vw, 40px)/1.3 Georgia, "Times New Roman", serif !important; letter-spacing: 0.02em; opacity: 0; }',
    '#igmin-gate .igmin-quote { margin-top: 26px; max-width: 300px; font: italic 13px/1.7 Georgia, "Times New Roman", serif !important; letter-spacing: 0.08em; color: #8c8c8c; }',
    '#igmin-gate .igmin-quote span { opacity: 0; }'
  ].join('\n');
  document.documentElement.appendChild(style);

  // ---------- Pause screen: a rose opening, then "What are you here for?" ----------
  // Under the rose ("sub rosa", the old sign for what is kept secret) a quote from
  // The Kybalion drifts past one word at a time, never all readable at once.
  var GATE_SECONDS = 10;          // how long the screen stays
  var GATE_COOLDOWN_MIN = 2;      // after a finished pause, fresh opens within this time skip it
  var GATE_AWAY_MIN = 3;          // away from Instagram this long = opening it again
  var GATE_QUOTE = 'The lips of wisdom are closed, except to the ears of Understanding.';
  var GATE_TEXT = 'What are you here for?';
  var GATE_ASK_AT = 7.6;          // seconds until the question appears
  var gateEl = null;

  function gateRecentlyDone(minutes) {
    try {
      var last = parseInt(localStorage.getItem('igmin_gate') || '0', 10);
      return !!last && Date.now() - last < minutes * 60000;
    } catch (e) {
      return false;
    }
  }

  function lastActive() {
    try { return parseInt(localStorage.getItem('igmin_active') || '0', 10); } catch (e) { return 0; }
  }
  function markActive() {
    try { localStorage.setItem('igmin_active', String(Date.now())); } catch (e) {}
  }
  function awayLong() {
    return Date.now() - lastActive() >= GATE_AWAY_MIN * 60000;
  }

  // True while you are making a post or story.
  function isCreating() {
    if (location.pathname.indexOf('/create') === 0) return true;
    return !!document.querySelector('[role="dialog"] input[type="file"], [role="dialog"] canvas, [role="dialog"] textarea');
  }

  // The rose: petals fold up as a bud and open slowly. Moved by the script itself
  // (not CSS animations), so the page's "no animations" rule cannot stop it.
  var SVGNS = 'http://www.w3.org/2000/svg';
  var PETAL = 'M0 0 C -26 -12 -26 -52 0 -64 C 26 -52 26 -12 0 0 Z';
  // [angle when closed, angle when open, size when closed, size when open], back to front
  var PETALS = [[-8, -50, 0.74, 0.92], [8, 50, 0.74, 0.92], [-6, -32, 0.8, 1.0], [6, 32, 0.8, 1.0],
    [-4, -15, 0.86, 1.0], [4, 15, 0.86, 1.0], [-3, -6, 0.72, 0.84], [3, 6, 0.72, 0.84], [0, 0, 0.62, 0.66]];

  function svgEl(name, attrs) {
    var el = document.createElementNS(SVGNS, name);
    Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }

  function roseSvg() {
    var line = { fill: 'none', stroke: '#cfcfcf', 'stroke-width': '1.1', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    var svg = svgEl('svg', { viewBox: '0 0 200 260', 'aria-hidden': 'true' });
    svg.appendChild(svgEl('path', Object.assign({ d: 'M100 140 C 97 175 104 212 100 252' }, line)));
    svg.appendChild(svgEl('path', Object.assign({ d: 'M100 196 C 86 182 70 182 58 192 C 72 204 88 204 100 196 Z M100 196 C 84 194 72 193 58 192' }, line)));
    svg.appendChild(svgEl('path', Object.assign({ d: 'M101 222 C 115 208 131 208 143 218 C 129 230 113 230 101 222 Z M101 222 C 117 220 129 219 143 218' }, line)));
    svg.appendChild(svgEl('path', Object.assign({ d: 'M99 170 l -7 -4 M102 236 l 7 -3' }, line)));
    var head = svgEl('g', { transform: 'translate(100 140)' });
    var petals = PETALS.map(function () {
      var p = svgEl('path', Object.assign({ d: PETAL }, line, { fill: '#000' }));
      head.appendChild(p);
      return p;
    });
    // the tightly wound heart of the flower
    head.appendChild(svgEl('path', Object.assign({ d: 'M0 -24 C -7 -27 -9 -36 -2 -40 C 5 -43 10 -36 6 -31 C 3 -28 -1 -31 1 -34' }, line)));
    svg.appendChild(head);
    return { svg: svg, petals: petals };
  }

  function ease(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }

  function showGate() {
    if (gateEl || isCreating()) return;
    var gate = document.createElement('div');
    gate.id = 'igmin-gate';
    var box = document.createElement('div');
    box.className = 'igmin-box';
    var rose = roseSvg();
    rose.svg.style.opacity = '0';
    var ask = document.createElement('div');
    ask.className = 'igmin-ask';
    ask.textContent = GATE_TEXT;
    var quote = document.createElement('div');
    quote.className = 'igmin-quote';
    var words = GATE_QUOTE.split(' ').map(function (w, i) {
      var span = document.createElement('span');
      span.textContent = w;
      quote.appendChild(span);
      if (i < GATE_QUOTE.split(' ').length - 1) quote.appendChild(document.createTextNode(' '));
      return span;
    });
    box.appendChild(rose.svg);
    box.appendChild(ask);
    box.appendChild(quote);
    gate.appendChild(box);
    document.documentElement.appendChild(gate);
    gateEl = gate;

    var start = Date.now();
    function draw() {
      if (gateEl !== gate) return;
      var t = (Date.now() - start) / 1000;
      rose.svg.style.opacity = String(ease(t / 1.4));
      var k = ease((t - 0.3) / 7.2);   // how far the rose has opened
      rose.petals.forEach(function (p, i) {
        var v = PETALS[i];
        var a = v[0] + (v[1] - v[0]) * k, sc = v[2] + (v[3] - v[2]) * k;
        p.setAttribute('transform', 'rotate(' + a.toFixed(2) + ') scale(' + sc.toFixed(3) + ')');
      });
      // each word comes and goes: only a few are visible at any moment
      words.forEach(function (w, i) {
        var u = t - (1.6 + i * 0.4);
        var o = u < 0 ? 0 : u < 0.6 ? u / 0.6 : u < 1.4 ? 1 : u < 2.2 ? 1 - (u - 1.4) / 0.8 : 0;
        w.style.opacity = (o * 0.6).toFixed(3);
      });
      ask.style.opacity = String(ease((t - GATE_ASK_AT) / 1.2));
      requestAnimationFrame(draw);
    }
    draw();

    var timer = setInterval(function () {
      // If the page removed the screen while it should be up, put it back.
      if (!gate.isConnected && Date.now() - start < GATE_SECONDS * 1000) {
        document.documentElement.appendChild(gate);
      }
      if (Date.now() - start < GATE_SECONDS * 1000) return;
      clearInterval(timer);
      try { localStorage.setItem('igmin_gate', String(Date.now())); } catch (e) {}
      gate.style.opacity = '0';
      setTimeout(function () { gate.remove(); if (gateEl === gate) gateEl = null; }, 900);
    }, 100);
  }

  // Shown when you open Instagram, never when you move around inside it
  // (chats -> home, reloads, back button). A shared reel or a story you picked skips it.
  if (!storyUser(location.pathname) && !sharedReel) {
    if (awayLong() || (!internalArrival && !gateRecentlyDone(GATE_COOLDOWN_MIN))) showGate();
  }
  markActive();
  setInterval(function () {
    if (document.visibilityState === 'visible') markActive();
  }, 5000);

  // Coming back to Instagram after a while counts as opening it again.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    if (awayLong()) showGate();
    markActive();
  });

  // ---------- Hide menu icons ----------
  var NAV_GAP = 28;                         // px between the remaining menu icons
  var BACK_LABELS = ['back', 'zurück'];     // back arrow, hidden on the home feed only

  // The menu item sits in a "slot" that is a direct child of the menu row.
  // Hiding the slot (not just the link) is what lets the rest re-space evenly.
  function slotOf(item) {
    var node = item;
    for (var i = 0; i < 6; i++) {
      var parent = node.parentElement;
      if (!parent) return null;
      if (parent.childElementCount >= 2) return { slot: node, row: parent };
      node = parent;
    }
    return null;
  }

  // Centre the remaining icons of the bottom bar, close together.
  function respaceRow(row) {
    if (row.getBoundingClientRect().top < window.innerHeight * 0.6) return; // bottom bar only
    var cs = getComputedStyle(row);
    var kids = Array.prototype.filter.call(row.children, function (c) {
      return !c.hasAttribute('data-igmin-hidden');
    });
    if (cs.display.indexOf('flex') !== -1) {
      if (cs.flexDirection.indexOf('row') !== 0) return;
      row.style.setProperty('justify-content', 'center', 'important');
      row.style.setProperty('gap', NAV_GAP + 'px', 'important');
      kids.forEach(function (c) {
        c.style.setProperty('flex', '0 0 auto', 'important');
        c.style.setProperty('width', 'auto', 'important');
        c.style.setProperty('min-width', '56px', 'important');
      });
    } else if (cs.display.indexOf('grid') !== -1) {
      row.style.setProperty('grid-template-columns', 'repeat(' + kids.length + ', auto)', 'important');
      row.style.setProperty('justify-content', 'center', 'important');
      row.style.setProperty('column-gap', NAV_GAP + 'px', 'important');
    } else {
      return;
    }
    row.setAttribute('data-igmin-row', '1');
  }

  function hideNav() {
    var onHome = location.pathname === '/';
    var rows = [];
    document.querySelectorAll('svg[aria-label]').forEach(function (svg) {
      var label = (svg.getAttribute('aria-label') || '').trim().toLowerCase();
      var isMenu = HIDE_LABELS.indexOf(label) !== -1;
      var isBack = onHome && BACK_LABELS.indexOf(label) !== -1;
      if (!isMenu && !isBack) return;
      if (isMenu && svg.closest('main, [role="main"]')) return; // leave the content area alone
      var item = svg.closest('a, [role="link"], [role="button"], button');
      if (!item) return;
      if (isBack) {
        item.style.setProperty('display', 'none', 'important');
        return;
      }
      var found = slotOf(item);
      var slot = found ? found.slot : item;
      slot.style.setProperty('display', 'none', 'important');
      slot.setAttribute('data-igmin-hidden', '1');
      if (found && !found.row.hasAttribute('data-igmin-row') && rows.indexOf(found.row) === -1) {
        rows.push(found.row);
      }
    });
    rows.forEach(respaceRow);
    ensureCreate();
  }

  // ---------- Create button ----------
  function nativeCreate() {
    var found = null;
    document.querySelectorAll('svg[aria-label]').forEach(function (svg) {
      if (found || svg.closest('#igmin-create')) return;
      var label = (svg.getAttribute('aria-label') || '').trim().toLowerCase();
      if (CREATE_LABELS.indexOf(label) === -1) return;
      found = svg.closest('a, [role="link"], [role="button"], button');
    });
    return found;
  }

  // Opens Instagram's own create flow, exactly as normal.
  function openCreate() {
    var n = nativeCreate();
    if (n) { n.click(); return; }
    go('/create/select/', false);
  }

  function plusIcon() {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    [['width', '24'], ['height', '24'], ['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'],
     ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']].forEach(function (a) {
      svg.setAttribute(a[0], a[1]);
    });
    var rect = document.createElementNS(NS, 'rect');
    [['x', '3'], ['y', '3'], ['width', '18'], ['height', '18'], ['rx', '5']].forEach(function (a) { rect.setAttribute(a[0], a[1]); });
    svg.appendChild(rect);
    [['12', '8', '12', '16'], ['8', '12', '16', '12']].forEach(function (c) {
      var l = document.createElementNS(NS, 'line');
      l.setAttribute('x1', c[0]); l.setAttribute('y1', c[1]); l.setAttribute('x2', c[2]); l.setAttribute('y2', c[3]);
      svg.appendChild(l);
    });
    return svg;
  }

  // Puts a create button in the middle of the bottom menu if Instagram has none there.
  function ensureCreate() {
    var row = document.querySelector('[data-igmin-row]');
    if (!row || row.querySelector('#igmin-create')) return;
    var native = nativeCreate();
    if (native && row.contains(native)) return;
    var slot = document.createElement('div');
    slot.id = 'igmin-create';
    var a = document.createElement('a');
    a.href = '#';
    a.setAttribute('aria-label', 'Create');
    a.appendChild(plusIcon());
    a.addEventListener('click', function (e) { e.preventDefault(); openCreate(); });
    slot.appendChild(a);
    var kids = Array.prototype.filter.call(row.children, function (c) {
      return !c.hasAttribute('data-igmin-hidden');
    });
    row.insertBefore(slot, kids[Math.floor(kids.length / 2)] || null);
    respaceRow(row);
  }

  // ---------- Feed: the newest posts only ----------
  // Shows the first POST_LIMIT posts of the following feed, then the page ends.
  function postId(article) {
    var a = article.querySelector('a[href*="/p/"]');
    if (!a) return null;
    var m = a.getAttribute('href').match(/\/p\/([^\/?#]+)/);
    return m ? m[1] : null;
  }

  // The feed: find the block that holds all posts, and the wrapper of each post in it.
  function feedContainer() {
    var arts = document.querySelectorAll('article');
    if (arts.length < 2) return null;
    var node = arts[0].parentElement;
    while (node && !node.contains(arts[1])) node = node.parentElement;
    if (!node || node === document.body || node === document.documentElement) return null;
    return node;
  }

  function feedSlot(article, container) {
    if (!container) return article;
    var node = article;
    while (node.parentElement && node.parentElement !== container) node = node.parentElement;
    return node.parentElement === container ? node : article;
  }

  function setHidden(el, hidden) {
    if (hidden) el.style.setProperty('display', 'none', 'important');
    else if (el.style.getPropertyValue('display') === 'none') el.style.removeProperty('display');
  }

  function limitFeed() {
    if (location.pathname !== '/') return;
    var container = feedContainer();
    var shown = 0;
    var lastShown = null;

    document.querySelectorAll('article').forEach(function (article) {
      var slot = feedSlot(article, container);
      // Reels that show up in the feed never count and never show.
      if (article.querySelector('a[href*="/reel/"]')) { setHidden(slot, true); return; }
      if (shown < POST_LIMIT) {
        shown++;
        setHidden(slot, false);
        if (slot !== article) setHidden(article, false);
        lastShown = slot;
      } else {
        setHidden(slot, true);
      }
    });

    // Once the posts are there, the page simply ends: nothing after the last one
    // (more posts, loading spinner, empty space). Until then the spinner stays.
    if (container && lastShown && shown >= POST_LIMIT) {
      var next = lastShown.nextElementSibling;
      while (next) { setHidden(next, true); next = next.nextElementSibling; }
    }
  }

  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }

  // ---------- Stories: plain list of names ----------
  var apiNames = null;       // usernames from Instagram's own stories request
  var apiState = 'idle';     // idle | loading | done | failed
  var apiError = '';         // why the last stories request failed (for reports)
  var apiTries = 0;

  function cookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  // The headers Instagram's own page sends with this request.
  function storyHeaders() {
    var h = { 'X-IG-App-ID': '936619743392459', 'X-Requested-With': 'XMLHttpRequest', 'X-ASBD-ID': '129477' };
    var csrf = cookie('csrftoken');
    if (csrf) h['X-CSRFToken'] = csrf;
    var claim = '0';
    try { claim = sessionStorage.getItem('www-claim-v2') || '0'; } catch (e) {}
    h['X-IG-WWW-Claim'] = claim;
    return h;
  }

  // In Firefox the script may run apart from the page; then the page's own fetch
  // (content.fetch) sends the request exactly as Instagram would. Otherwise the normal one.
  function fetchers() {
    var list = [];
    try { if (typeof content !== 'undefined' && content && typeof content.fetch === 'function') list.push(content.fetch.bind(content)); } catch (e) {}
    list.push(fetch.bind(window));
    return list;
  }

  function getTray() {
    var fs = fetchers();
    var errors = [];
    function attempt(i) {
      if (i >= fs.length) return Promise.reject(new Error(errors.join(', ')));
      return Promise.resolve().then(function () {
        return fs[i]('/api/v1/feed/reels_tray/', { credentials: 'include', headers: storyHeaders() });
      }).then(function (r) {
        if (!r.ok) throw new Error('status ' + r.status);
        return r.text();
      }).then(function (t) {
        try { return JSON.parse(t); } catch (e) { throw new Error('not json'); }
      }).catch(function (e) {
        errors.push(String((e && e.message) || e).slice(0, 60));
        return attempt(i + 1);
      });
    }
    return attempt(0);
  }

  // The following-only feed has no stories row, so ask for the list the same way
  // Instagram's own page does (an unofficial request that may change without notice).
  function fetchStoryNames() {
    if (apiState !== 'idle') return;
    apiState = 'loading';
    apiTries++;
    getTray().then(function (data) {
      var out = [];
      var have = {};
      (data.tray || []).forEach(function (t) {
        var u = t && t.user && t.user.username;
        if (!u || t.ad_id || have[u]) return;
        have[u] = true;
        var unseen = !(t.seen && t.latest_reel_media && t.seen >= t.latest_reel_media);
        out.push({ name: u, unseen: unseen });
      });
      apiNames = out;
      apiState = 'done';
      buildStories();
    }).catch(function (e) {
      apiError = String((e && e.message) || e);
      apiState = 'failed';
      buildStories();
      // One more try a little later (Instagram is sometimes not ready yet).
      if (apiTries < 2) setTimeout(function () { apiState = 'idle'; buildStories(); }, 5000);
    });
  }

  // The whole stories row: the smallest block holding all story links, plus plain wrappers.
  function findTray(links) {
    var container = links[0];
    var coversAll = false;
    while (container.parentElement && container.parentElement !== document.body &&
           container.parentElement.tagName !== 'MAIN') {
      var p = container.parentElement;
      if (p.querySelector('article')) break;
      if (!coversAll) {
        container = p;
        coversAll = links.every(function (a) { return p.contains(a); });
        continue;
      }
      if (p.childElementCount === 1) { container = p; continue; }
      break;
    }
    return container;
  }

  function pageBackground() {
    var els = [document.body, document.documentElement];
    for (var i = 0; i < els.length; i++) {
      if (!els[i]) continue;
      var c = getComputedStyle(els[i]).backgroundColor;
      if (c && c !== 'transparent' && c !== 'rgba(0, 0, 0, 0)') return c;
    }
    return '#fff';
  }

  // "Your story": opens Instagram's normal story creation. The following feed has no
  // story button of Instagram's own, and the old story address no longer works on its own
  // (it bounced back to the feed), so Instagram's create button is used instead.
  function openStoryCreate() {
    var own = null;
    document.querySelectorAll('button, [role="button"], a').forEach(function (el) {
      if (own || el.closest('#igmin-stories')) return;
      var t = (el.textContent || '').trim().toLowerCase();
      if (t === 'your story' || t === 'deine story' || t === 'ihre story') own = el;
    });
    if (own) { own.click(); return; }
    openCreate();
  }

  function yourStoryItem() {
    var a = document.createElement('a');
    a.href = '#';
    var ring = document.createElement('div');
    ring.className = 'igmin-ring';
    ring.style.background = '#c7c7c7';
    var dot = document.createElement('div');
    dot.className = 'igmin-dot igmin-add';
    dot.textContent = '+';
    ring.appendChild(dot);
    var name = document.createElement('div');
    name.className = 'igmin-name';
    name.textContent = 'Your story';
    a.appendChild(ring);
    a.appendChild(name);
    a.addEventListener('click', function (e) { e.preventDefault(); openStoryCreate(); });
    return a;
  }

  function renderStories(list, items, message) {
    var key = message ? 'msg:' + message : items.map(function (i) { return i.name + (i.unseen ? '+' : '-'); }).join('|');
    if (list.getAttribute('data-names') === key) return;
    list.setAttribute('data-names', key);
    list.style.setProperty('--igmin-bg', pageBackground());
    while (list.firstChild) list.removeChild(list.firstChild);
    list.appendChild(yourStoryItem());
    if (message) {
      var m = document.createElement('div');
      m.className = 'igmin-msg';
      m.textContent = 'Stories: ' + message;
      list.appendChild(m);
      return;
    }
    items.forEach(function (item) {
      var a = document.createElement('a');
      a.href = '/stories/' + encodeURIComponent(item.name) + '/';
      var ring = document.createElement('div');
      ring.className = 'igmin-ring';
      ring.style.background = item.unseen
        ? 'linear-gradient(45deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888)'
        : '#c7c7c7';
      var dot = document.createElement('div');
      dot.className = 'igmin-dot';
      ring.appendChild(dot);
      var name = document.createElement('div');
      name.className = 'igmin-name';
      name.textContent = item.name;
      a.appendChild(ring);
      a.appendChild(name);
      a.addEventListener('click', function (e) {
        e.preventDefault();
        try {
          sessionStorage.setItem('igmin_story_user', item.name);
          sessionStorage.removeItem('igmin_story_back');
        } catch (x) {}
        go(a.href, false);
      });
      list.appendChild(a);
    });
  }

  function buildStories() {
    var list = document.getElementById('igmin-stories');
    if (location.pathname !== '/') {
      if (list) list.remove();
      return;
    }
    var links = Array.prototype.filter.call(document.querySelectorAll('a[href^="/stories/"]'), function (a) {
      return !a.closest('#igmin-stories') && !a.closest('article');
    });
    var items = [];
    var have = {};
    links.forEach(function (a) {
      var u = storyUser(a.getAttribute('href'));
      if (u && !have[u]) { have[u] = true; items.push({ name: u, unseen: true }); }
    });

    var anchor = null, tray = null, message = null;
    if (items.length) {
      tray = findTray(links);
      anchor = tray;
    } else {
      fetchStoryNames();
      if (apiState === 'idle' || apiState === 'loading') return;
      var container = feedContainer();
      if (!container) return;
      anchor = feedSlot(document.querySelector('article'), container);
      if (apiState === 'failed') message = 'not available right now';
      else if (!apiNames.length) message = 'none right now';
      else items = apiNames;
    }

    if (!list) {
      list = document.createElement('div');
      list.id = 'igmin-stories';
      anchor.parentNode.insertBefore(list, anchor);
    }
    renderStories(list, items, message);
    if (tray) tray.style.setProperty('display', 'none', 'important');
  }

  // ---------- Loading spinners keep spinning ----------
  var LOADING_LABEL = /^(wird geladen|l(ä|ae)dt|laden|loading)[\s.…]*$/i;
  function markSpinners() {
    document.querySelectorAll('[aria-label]:not(.igmin-anim), [role="progressbar"]:not(.igmin-anim), [data-visualcompletion="loading-state"]:not(.igmin-anim)').forEach(function (el) {
      var label = el.getAttribute('aria-label') || '';
      if (el.getAttribute('role') === 'progressbar' || el.getAttribute('data-visualcompletion') === 'loading-state' || LOADING_LABEL.test(label.trim())) {
        el.classList.add('igmin-anim');
        // The spin is sometimes set on the wrapper around the icon.
        if (el.parentElement && el.parentElement !== document.body) el.parentElement.classList.add('igmin-anim-wrap');
      }
    });
  }

  var scheduled = false;
  var observer = new MutationObserver(function () {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      document.documentElement.classList.toggle('igmin-create', isCreating());
      hideNav();
      limitFeed();
      buildStories();
      markSpinners();
    });
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  // Also tidy up every few seconds: if the page goes quiet while the menu was still
  // being laid out, the observer alone would never get a second chance.
  function tidyMenu() {
    if (document.visibilityState !== 'visible') return;
    hideNav();
  }
  setInterval(tidyMenu, 3000);
  window.addEventListener('resize', tidyMenu);

  // ---------- Update check: tells you when Instagram changed something ----------
  var HEALTH_DELAY_MS = 8000;
  var REPO = 'twysie-arc/instagram-minimal';
  var healthTimer = null;
  var lastHref = location.href;

  function scheduleHealth() {
    clearTimeout(healthTimer);
    healthTimer = setTimeout(healthCheck, HEALTH_DELAY_MS);
  }

  function currentProblems() {
    var problems = [];
    if (location.pathname !== '/') return problems;
    if (!document.querySelector('article')) problems.push('the feed');
    if (!document.querySelector('[data-igmin-row]')) problems.push('the bottom menu (hidden icons may be back)');
    if (!document.getElementById('igmin-create') && !nativeCreate()) problems.push('the create button');
    if (apiState === 'failed' && apiTries >= 2) problems.push('the stories row');
    return problems;
  }

  function healthCheck() {
    if (location.pathname !== '/') return;
    if (gateEl || document.visibilityState !== 'visible') { scheduleHealth(); return; }
    tidyMenu();               // make sure the menu had its turn before judging it
    var problems = currentProblems();
    if (!problems.length) return;
    var key = today() + ':' + problems.join(',');
    try { if (localStorage.getItem('igmin_health') === key) return; } catch (e) {}
    showHealth(problems, key);
  }

  function showHealth(problems, key) {
    if (document.getElementById('igmin-health')) return;
    var box = document.createElement('div');
    box.id = 'igmin-health';
    var msg = document.createElement('div');
    msg.textContent = 'Instagram minimal: ' + problems.join(', ') +
      ' stopped working, probably after an Instagram update.';
    box.appendChild(msg);
    var report = document.createElement('button');
    report.className = 'igmin-report';
    report.textContent = 'Report';
    report.addEventListener('click', function () {
      try { localStorage.setItem('igmin_health', key); } catch (e) {}
      window.open(reportUrl(problems), '_blank');
      box.remove();
    });
    box.appendChild(report);
    var close = document.createElement('button');
    close.className = 'igmin-close';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', function () {
      try { localStorage.setItem('igmin_health', key); } catch (e) {}
      box.remove();
    });
    box.appendChild(close);
    document.documentElement.appendChild(box);
  }

  // What Claude needs to repair the script: the page's structure, no personal data
  // (icon labels and counts only, no usernames, no links, no post content).
  function diagnostics(problems) {
    var labels = [];
    document.querySelectorAll('svg[aria-label]').forEach(function (svg) {
      var l = (svg.getAttribute('aria-label') || '').trim();
      if (l && l.length < 40 && labels.indexOf(l) === -1) labels.push(l);
    });
    // Pictures on the page and how many of them can't be seen (hidden, see-through or
    // zero size), to tell whether the script or Instagram is hiding something.
    var images = 0, imagesInvisible = 0;
    document.querySelectorAll('img, video').forEach(function (m) {
      if (m.closest('#igmin-gate, #igmin-stories, #igmin-form, #igmin-health')) return;
      images++;
      var r = m.getBoundingClientRect();
      var hidden = r.width === 0 || r.height === 0;
      for (var n = m, i = 0; n && n.nodeType === 1 && i < 8 && !hidden; n = n.parentElement, i++) {
        var cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') hidden = true;
      }
      if (hidden) imagesInvisible++;
    });
    var bar = document.querySelector('[data-igmin-row]');
    var barLabels = [];
    if (bar) bar.querySelectorAll('svg[aria-label]').forEach(function (svg) { barLabels.push(svg.getAttribute('aria-label')); });
    var lastRedirect = '';
    try { lastRedirect = sessionStorage.getItem('igmin_bounce') || ''; } catch (e) {}
    var info = {
      script: (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || 'unknown',
      problems: problems,
      lastRedirect: lastRedirect,
      page: location.pathname + location.search,
      screen: window.innerWidth + 'x' + window.innerHeight,
      articles: document.querySelectorAll('article').length,
      postLinks: document.querySelectorAll('a[href*="/p/"]').length,
      storyLinks: document.querySelectorAll('a[href^="/stories/"]').length,
      images: images,
      imagesInvisible: imagesInvisible,
      hiddenByScript: document.querySelectorAll('[data-igmin-hidden]').length,
      storiesRequest: apiState,
      storiesError: apiError,
      bottomBarFound: !!bar,
      bottomBarIcons: barLabels,
      createFound: !!nativeCreate(),
      dialogs: document.querySelectorAll('[role="dialog"]').length,
      navElements: document.querySelectorAll('nav').length,
      iconLabels: labels.slice(0, 60),
      browser: navigator.userAgent
    };
    return JSON.stringify(info, null, 1);
  }

  function reportUrl(problems, description) {
    var title = description
      ? 'Report: ' + description.replace(/\s+/g, ' ').slice(0, 70)
      : 'Auto-report: ' + problems.join(', ');
    var body = (description
      ? 'Sent from "Report a problem" in Instagram minimal.\n\nWhat Ty sees:\n' + description + '\n\n'
      : 'Sent from the Report button in Instagram minimal.\n\n') +
      '```json\n' + diagnostics(problems) + '\n```\n\nAnything else you noticed (optional):\n';
    if (body.length > 6000) body = body.slice(0, 6000);
    return 'https://github.com/' + REPO + '/issues/new?labels=auto-report&title=' +
      encodeURIComponent(title) + '&body=' + encodeURIComponent(body);
  }

  // ---------- "Report a problem" in Violentmonkey's menu ----------
  function openReportForm() {
    if (document.getElementById('igmin-form')) return;
    var back = document.createElement('div');
    back.id = 'igmin-form-back';
    var form = document.createElement('div');
    form.id = 'igmin-form';
    var title = document.createElement('div');
    title.style.fontWeight = '600';
    title.textContent = 'What is not working?';
    var hint = document.createElement('div');
    hint.style.cssText = 'font-size: 13px; opacity: 0.65; margin-top: 4px;';
    hint.textContent = 'Describe what you see. The page structure is added automatically, nothing personal.';
    var text = document.createElement('textarea');
    text.placeholder = 'e.g. posts keep loading and never appear';
    var send = document.createElement('button');
    send.className = 'igmin-send';
    send.textContent = 'Continue to GitHub';
    var cancel = document.createElement('button');
    cancel.className = 'igmin-cancel';
    cancel.textContent = 'Cancel';
    function close() { form.remove(); back.remove(); }
    send.addEventListener('click', function () {
      var d = text.value.trim();
      if (!d) { text.focus(); return; }
      window.open(reportUrl(currentProblems(), d), '_blank');
      close();
    });
    cancel.addEventListener('click', close);
    back.addEventListener('click', close);
    form.appendChild(title);
    form.appendChild(hint);
    form.appendChild(text);
    form.appendChild(send);
    form.appendChild(cancel);
    document.documentElement.appendChild(back);
    document.documentElement.appendChild(form);
    text.focus();
  }

  try {
    if (typeof GM_registerMenuCommand === 'function') {
      GM_registerMenuCommand('Report a problem', openReportForm);
      // People asking to follow you (only that list, not the notifications).
      GM_registerMenuCommand('Follow requests', function () { go(FOLLOW_REQUESTS, false); });
    }
  } catch (e) {}

  scheduleHealth();
  setInterval(function () {
    if (location.href !== lastHref) { lastHref = location.href; scheduleHealth(); }
  }, 1000);
})();
