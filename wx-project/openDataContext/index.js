// WeChat Mini Game Open Data Context: Friend Daily & Total Leaderboard with Circular Avatars for 快乐弹珠球
const sharedCanvas = wx.getSharedCanvas();
const ctx = sharedCanvas.getContext('2d');

let currentMode = 'daily';
let cachedFriends = [];
let hasFetchedFriends = false;
let isFetching = false;
let lastFetchAt = 0;

let selfProfile = { nickname: '我', avatarUrl: '' };
let selfDailyScore = 0;
let selfTotalScore = 0;
let selfCards = 0;

const avatarCache = {};

function parseScore(kvList, key) {
  if (!Array.isArray(kvList)) return 0;
  const item = kvList.find((k) => k.key === key);
  const val = item ? Number(item.value) : 0;
  return Number.isFinite(val) ? Math.max(0, Math.floor(val)) : 0;
}

function getOrLoadAvatar(url) {
  if (!url || typeof url !== 'string') return null;
  const existing = avatarCache[url];
  if (existing) return existing;

  const img = wx.createImage();
  const entry = { img, loaded: false, failed: false };
  avatarCache[url] = entry;
  img.onload = () => {
    entry.loaded = true;
    drawRankList();
  };
  img.onerror = () => {
    entry.failed = true;
  };
  img.src = url;
  return entry;
}

function drawAvatar(ax, cy, r, avatarUrl, nickname, isTopOne) {
  const av = getOrLoadAvatar(avatarUrl);
  ctx.save();
  ctx.beginPath();
  ctx.arc(ax, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (av && av.loaded && !av.failed) {
    ctx.drawImage(av.img, ax - r, cy - r, r * 2, r * 2);
  } else {
    ctx.fillStyle = '#334155';
    ctx.fillRect(ax - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = '#f5efe6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.max(12, Math.round(r * 1.05))}px sans-serif`;
    const initial = (nickname || '玩').slice(0, 1).toUpperCase();
    ctx.fillText(initial, ax, cy + 1);
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(ax, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = isTopOne ? 'rgba(255, 212, 59, 0.9)' : 'rgba(255, 255, 255, 0.32)';
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawRankList() {
  const W = sharedCanvas.width || 600;
  const H = sharedCanvas.height || 500;
  ctx.clearRect(0, 0, W, H);

  const key = currentMode === 'daily' ? 'dailyScore' : 'totalScore';
  let entries = cachedFriends
    .map((f) => ({
      nickname: f.nickname || f.nickName || '弹珠玩家',
      avatarUrl: f.avatarUrl || '',
      score: parseScore(f.KVDataList, key),
      cards: parseScore(f.KVDataList, 'cards'),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  // If no friend cloud entries yet (e.g. simulator or brand-new player), still render self row with avatar
  const showingSelfOnly = entries.length === 0;
  if (showingSelfOnly) {
    entries = [
      {
        nickname: selfProfile.nickname || '我',
        avatarUrl: selfProfile.avatarUrl || '',
        score: currentMode === 'daily' ? selfDailyScore : selfTotalScore,
        cards: selfCards,
      },
    ];
  }

  // Table header row so columns are immediately clear
  const headerH = Math.max(36, Math.round(H * 0.13));
  const headerFontSize = Math.max(15, Math.round(W * 0.035));
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(0, 0, W, headerH);
  ctx.fillStyle = 'rgba(255, 212, 59, 0.28)';
  ctx.fillRect(0, headerH - 2, W, 2);

  ctx.textBaseline = 'middle';
  ctx.font = `bold ${headerFontSize}px sans-serif`;
  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'center';
  ctx.fillText('排名', W * 0.075, headerH / 2);
  ctx.textAlign = 'left';
  ctx.fillText('玩家', W * 0.14, headerH / 2);
  ctx.textAlign = 'right';
  ctx.fillText(currentMode === 'daily' ? '今日获珠' : '总获珠', W * 0.79, headerH / 2);
  ctx.fillText('弹珠卡', W * 0.96, headerH / 2);

  const listTop = headerH + 4;
  const availH = Math.max(120, H - listTop);
  const rowH = Math.floor(availH / Math.max(5, entries.length));
  const fontSize = Math.max(18, Math.round(W * 0.042));
  const avatarR = Math.min(Math.floor(rowH * 0.34), Math.round(W * 0.048));

  entries.forEach((entry, idx) => {
    const y = listTop + idx * rowH;
    const cy = y + rowH / 2;
    ctx.fillStyle = idx % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.02)';
    ctx.fillRect(0, y + 2, W, rowH - 4);

    // 1. Rank number
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${fontSize}px sans-serif`;
    ctx.fillStyle = idx === 0 ? '#ffd43b' : idx === 1 ? '#e2e8f0' : idx === 2 ? '#f59f00' : '#94a3b8';
    ctx.fillText(String(idx + 1), W * 0.075, cy);

    // 2. Circular avatar
    const ax = W * 0.175;
    drawAvatar(ax, cy, avatarR, entry.avatarUrl, entry.nickname, idx === 0);

    // 3. Nickname
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f5efe6';
    ctx.font = `bold ${fontSize}px sans-serif`;
    const name = entry.nickname.length > 7 ? entry.nickname.slice(0, 7) + '…' : entry.nickname;
    ctx.fillText(name, ax + avatarR + 14, cy);

    // 4. Score & 弹珠卡
    ctx.textAlign = 'right';
    ctx.fillStyle = '#51cf66';
    ctx.fillText(`${entry.score} 珠`, W * 0.79, cy);
    ctx.fillStyle = '#ffd43b';
    ctx.font = `bold ${Math.round(fontSize * 0.84)}px sans-serif`;
    ctx.fillText(`🃏${entry.cards}`, W * 0.96, cy);
  });

  if (showingSelfOnly) {
    const tipSize = Math.max(14, Math.round(W * 0.032));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#94a3b8';
    ctx.font = `${tipSize}px sans-serif`;
    ctx.fillText('邀请好友一起玩，即可查看好友排行', W / 2, Math.max(listTop + rowH + 44, H * 0.62));
  }
}

function fetchSelfProfile() {
  if (typeof wx.getUserInfo !== 'function') return;
  wx.getUserInfo({
    openIdList: ['selfOpenId'],
    lang: 'zh_CN',
    success(res) {
      const info = res && Array.isArray(res.data) ? res.data[0] : null;
      if (info) {
        selfProfile = {
          nickname: info.nickName || info.nickname || '我',
          avatarUrl: info.avatarUrl || '',
        };
        drawRankList();
      }
    },
    fail() {
      // ignore
    },
  });
}

function fetchCloudData(force) {
  const now = Date.now();
  // Throttle cloud API calls so rapid tab switching never hits WeChat rate limits or flickers!
  if (!force && hasFetchedFriends && now - lastFetchAt < 15000) {
    return;
  }
  if (isFetching) return;
  isFetching = true;
  lastFetchAt = now;

  if (!selfProfile.avatarUrl) {
    fetchSelfProfile();
  }

  wx.getUserCloudStorage({
    keyList: ['dailyScore', 'totalScore', 'cards'],
    success(res) {
      const d = parseScore(res.KVDataList, 'dailyScore');
      const t = parseScore(res.KVDataList, 'totalScore');
      const c = parseScore(res.KVDataList, 'cards');
      if (d > selfDailyScore) selfDailyScore = d;
      if (t > selfTotalScore) selfTotalScore = t;
      if (c > selfCards) selfCards = c;
      drawRankList();
    },
    fail() {
      // keep existing scores
    },
  });

  wx.getFriendCloudStorage({
    keyList: ['dailyScore', 'totalScore', 'cards'],
    success(res) {
      isFetching = false;
      hasFetchedFriends = true;
      if (res && Array.isArray(res.data) && res.data.length > 0) {
        cachedFriends = res.data;
      }
      drawRankList();
    },
    fail() {
      isFetching = false;
      // NEVER wipe cachedFriends on transient failure!
      drawRankList();
    },
  });
}

wx.onMessage((data) => {
  if (!data || data.type !== 'SHOW_RANK') return;
  currentMode = data.mode === 'total' ? 'total' : 'daily';
  if (typeof data.selfDailyScore === 'number') {
    selfDailyScore = Math.max(selfDailyScore, data.selfDailyScore);
  }
  if (typeof data.selfTotalScore === 'number') {
    selfTotalScore = Math.max(selfTotalScore, data.selfTotalScore);
  }
  if (typeof data.selfCards === 'number') {
    selfCards = Math.max(selfCards, data.selfCards);
  }
  // Draw immediately from cache so tab switching is instant and never disappears
  drawRankList();
  // Refresh cloud data only when cache is cold or stale (>15s)
  fetchCloudData(false);
});
