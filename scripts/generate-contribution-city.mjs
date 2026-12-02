import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USERNAME = process.env.GITHUB_USERNAME || 'Pidddd';
const FULL_NAME = process.env.GITHUB_FULL_NAME || 'Ahmad Rafid Riqkullah';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const GRAPHQL_ENDPOINT = 'https://api.github.com/graphql';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = resolve(__dirname, '..', 'dist', 'github-contribution-city.svg');

const GRAPHQL_QUERY = `
  query ContributionCityStats($login: String!) {
    user(login: $login) {
      login
      name
      repositories(privacy: PUBLIC, ownerAffiliations: OWNER) {
        totalCount
      }
      contributionsCollection {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              contributionCount
              date
            }
          }
        }
      }
    }
  }
`;

function calculateDailyStreak(days) {
  if (!days.length) return 0;
  let index = days.length - 1;
  if (days[index].contributionCount === 0 && index > 0 && days[index - 1].contributionCount > 0) {
    index -= 1;
  }

  let streak = 0;
  while (index >= 0 && days[index].contributionCount > 0) {
    streak += 1;
    index -= 1;
  }
  return streak;
}

function getDummyData(username) {
  const weeks = [];
  const pattern = [
    [0, 2, 5, 3, 1, 0, 2],
    [1, 4, 8, 6, 3, 2, 0],
    [0, 3, 6, 9, 4, 1, 2],
    [2, 5, 11, 7, 5, 3, 1],
    [1, 2, 4, 8, 12, 6, 3],
    [0, 6, 9, 14, 7, 2, 1],
    [2, 4, 7, 10, 6, 4, 2],
    [3, 8, 13, 9, 5, 1, 0],
    [1, 5, 10, 16, 11, 4, 2],
    [2, 7, 12, 8, 6, 3, 1],
    [0, 3, 6, 11, 15, 8, 3],
    [2, 6, 9, 13, 10, 5, 2],
    [4, 9, 15, 18, 12, 6, 3],
    [1, 5, 8, 11, 7, 4, 2],
    [2, 4, 10, 14, 9, 5, 1],
    [3, 7, 13, 11, 8, 6, 2],
    [1, 6, 9, 15, 12, 4, 3],
    [2, 8, 12, 17, 10, 5, 2],
    [4, 7, 11, 9, 6, 3, 4],
    [3, 6, 10, 14, 8, 5, 7],
  ];

  for (let w = 0; w < pattern.length; w += 1) {
    weeks.push({
      contributionDays: pattern[w].map((count, d) => ({
        contributionCount: count,
        date: `2026-W${String(w + 1).padStart(2, '0')}-D${d}`,
      })),
    });
  }

  const flatDays = weeks.flatMap((w) => w.contributionDays);

  return {
    username,
    fullName: FULL_NAME,
    totalContributions: 1248,
    totalRepositories: 18,
    currentStreak: calculateDailyStreak(flatDays),
    weeks,
    recentDays: flatDays.slice(-24),
  };
}

function transformGitHubData(user) {
  const calendar = user.contributionsCollection.contributionCalendar;
  const allWeeks = calendar.weeks || [];
  const allDays = allWeeks.flatMap((week) => week.contributionDays || []);
  const cityWeeks = allWeeks.slice(-20);

  while (cityWeeks.length < 20) {
    cityWeeks.unshift({
      contributionDays: Array.from({ length: 7 }, () => ({ contributionCount: 0, date: '' })),
    });
  }

  const normalizedWeeks = cityWeeks.map((week) => {
    const days = [...(week.contributionDays || [])];
    while (days.length < 7) {
      days.push({ contributionCount: 0, date: '' });
    }
    return { contributionDays: days.slice(0, 7) };
  });

  const recentDays = allDays.slice(-24);
  while (recentDays.length < 24) {
    recentDays.unshift({ contributionCount: 0, date: '' });
  }

  return {
    username: user.login || USERNAME,
    fullName: user.name || FULL_NAME,
    totalContributions: calendar.totalContributions || 0,
    totalRepositories: user.repositories?.totalCount || 0,
    currentStreak: calculateDailyStreak(allDays),
    weeks: normalizedWeeks,
    recentDays,
  };
}

async function fetchGitHubData(username, token) {
  if (!token) {
    console.warn('[city] GITHUB_TOKEN not set; using local dummy fallback data.');
    return getDummyData(username);
  }

  const response = await fetch(GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Pidddd-Contribution-City-Generator',
    },
    body: JSON.stringify({
      query: GRAPHQL_QUERY,
      variables: { login: username },
    }),
  });

  if (!response.ok) {
    throw new Error(`GitHub GraphQL request failed with HTTP ${response.status}`);
  }

  const payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(`GitHub GraphQL error: ${payload.errors.map((e) => e.message).join('; ')}`);
  }

  if (!payload.data?.user) {
    throw new Error(`GitHub user "${username}" not found.`);
  }

  return transformGitHubData(payload.data.user);
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function fmt(num) {
  return Number(num).toFixed(1);
}

function pts(coords) {
  return coords.map(([x, y]) => `${fmt(x)},${fmt(y)}`).join(' ');
}

function getBuildingColors(ratio) {
  if (ratio <= 0) {
    return { top: '#232052', left: '#18153B', right: '#12102C', glow: false };
  }
  if (ratio < 0.3) {
    return { top: '#4F46E5', left: '#312E81', right: '#1E1B4B', glow: false };
  }
  if (ratio < 0.6) {
    return { top: '#6366F1', left: '#4338CA', right: '#312E81', glow: false };
  }
  if (ratio < 0.85) {
    return { top: '#38BDF8', left: '#6366F1', right: '#3730A3', glow: true };
  }
  return { top: '#7DD3FC', left: '#38BDF8', right: '#4F46E5', glow: true };
}

function renderStars() {
  const stars = [
    { x: 245, y: 24, r: 1.3, cls: 'star-1', fill: '#E6EDF3' },
    { x: 298, y: 42, r: 1.0, cls: 'star-2', fill: '#7DD3FC' },
    { x: 356, y: 18, r: 1.4, cls: 'star-3', fill: '#FDE68A' },
    { x: 428, y: 28, r: 1.1, cls: 'star-1', fill: '#E6EDF3' },
    { x: 486, y: 19, r: 1.5, cls: 'star-2', fill: '#38BDF8' },
    { x: 534, y: 44, r: 1.2, cls: 'star-3', fill: '#E6EDF3' },
    { x: 182, y: 76, r: 1.1, cls: 'star-2', fill: '#A5B4FC' },
    { x: 96, y: 88, r: 1.3, cls: 'star-1', fill: '#E6EDF3' },
    { x: 54, y: 112, r: 1.0, cls: 'star-3', fill: '#7DD3FC' },
    { x: 518, y: 84, r: 1.2, cls: 'star-1', fill: '#FDE68A' },
    { x: 552, y: 118, r: 1.1, cls: 'star-2', fill: '#E6EDF3' },
    { x: 472, y: 66, r: 1.0, cls: 'star-3', fill: '#A5B4FC' },
  ];

  return stars
    .map((s) => `<circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="${s.fill}" class="${s.cls}"/>`)
    .join('\n    ');
}

function renderBuildingWindows(tW, tS, tE, h) {
  const floors = Math.floor((h - 10) / 8);
  if (floors <= 0) return '';

  const windows = [];
  for (let f = 0; f < floors; f += 1) {
    const dy = 6 + f * 8;
    const leftCols = [0.26, 0.64];
    for (const t of leftCols) {
      const wx = tW[0] + (tS[0] - tW[0]) * t;
      const wy = tW[1] + (tS[1] - tW[1]) * t + dy;
      const fill = (f + Math.round(t * 10)) % 3 === 0 ? '#FDE68A' : '#BAE6FD';
      windows.push(`<circle cx="${fmt(wx)}" cy="${fmt(wy)}" r="1.15" fill="${fill}" opacity="0.9"/>`);
    }

    const rx = tS[0] + (tE[0] - tS[0]) * 0.48;
    const ry = tS[1] + (tE[1] - tS[1]) * 0.48 + dy;
    windows.push(`<circle cx="${fmt(rx)}" cy="${fmt(ry)}" r="1.05" fill="#7DD3FC" opacity="0.72"/>`);
  }

  return windows.join('');
}

function renderIsometricCity(weeks) {
  const cols = weeks.length;
  const rows = 7;

  const ux = 20.0;
  const uy = 2.7;
  const vx = -13.0;
  const vy = 7.0;
  const originX = 128;
  const originY = 143;

  const project = (c, r) => [originX + c * ux + r * vx, originY + c * uy + r * vy];

  const pad = 0.62;
  const slabN = project(-pad, -pad);
  const slabE = project(cols - 1 + pad, -pad);
  const slabS = project(cols - 1 + pad, rows - 1 + pad);
  const slabW = project(-pad, rows - 1 + pad);
  const slabDepth = 9;

  const platform = `
    <polygon points="${pts([slabW, slabS, [slabS[0], slabS[1] + slabDepth], [slabW[0], slabW[1] + slabDepth]])}" fill="#17143A"/>
    <polygon points="${pts([slabS, slabE, [slabE[0], slabE[1] + slabDepth], [slabS[0], slabS[1] + slabDepth]])}" fill="#100E2B"/>
    <polygon points="${pts([slabN, slabE, slabS, slabW])}" fill="#131230" stroke="#38BDF8" stroke-opacity="0.35" stroke-width="1"/>`;

  const allCounts = weeks.flatMap((w) => w.contributionDays.map((d) => d.contributionCount || 0));
  const maxCount = Math.max(...allCounts, 1);

  const huX = ux * 0.41;
  const huY = uy * 0.41;
  const hvX = vx * 0.41;
  const hvY = vy * 0.41;

  const buildings = [];

  for (let c = 0; c < cols; c += 1) {
    for (let r = 0; r < rows; r += 1) {
      const count = weeks[c]?.contributionDays[r]?.contributionCount || 0;
      const ratio = count > 0 ? count / maxCount : 0;
      const h = count > 0 ? Math.round(7 + Math.pow(ratio, 0.85) * 65) : 2.5;
      const colors = getBuildingColors(ratio);

      const [bx, by] = project(c, r);
      const pN = [bx - huX - hvX, by - huY - hvY];
      const pE = [bx + huX - hvX, by + huY - hvY];
      const pS = [bx + huX + hvX, by + huY + hvY];
      const pW = [bx - huX + hvX, by - huY + hvY];

      const tN = [pN[0], pN[1] - h];
      const tE = [pE[0], pE[1] - h];
      const tS = [pS[0], pS[1] - h];
      const tW = [pW[0], pW[1] - h];

      const windowsMarkup = h >= 22 ? renderBuildingWindows(tW, tS, tE, h) : '';
      const beacon =
        colors.glow && h >= 48
          ? `<circle cx="${fmt(bx)}" cy="${fmt(by - h - 2.5)}" r="1.4" fill="#E0F2FE" opacity="0.9"/>`
          : '';

      buildings.push(
        `<g><polygon points="${pts([tW, tS, pS, pW])}" fill="${colors.left}"/><polygon points="${pts([tS, tE, pE, pS])}" fill="${colors.right}"/><polygon points="${pts([tN, tE, tS, tW])}" fill="${colors.top}"/>${windowsMarkup}${beacon}</g>`
      );
    }
  }

  return `${platform}\n    ${buildings.join('\n    ')}`;
}

function getHeatmapColor(count, maxCount) {
  if (count <= 0) return '#161B22';
  const ratio = count / Math.max(maxCount, 1);
  if (ratio < 0.25) return '#0E4429';
  if (ratio < 0.55) return '#2EA043';
  if (ratio < 0.8) return '#3FB950';
  return '#56D364';
}

function renderMiniHeatmap(recentDays) {
  const days = recentDays.slice(-24);
  const maxDay = Math.max(...days.map((d) => d.contributionCount || 0), 1);
  const cells = [];

  for (let i = 0; i < 24; i += 1) {
    const row = Math.floor(i / 12);
    const col = i % 12;
    const x = 594 + col * 18;
    const y = 200 + row * 16;
    const count = days[i]?.contributionCount || 0;
    const fill = getHeatmapColor(count, maxDay);
    const stroke = count <= 0 ? ' stroke="#21262D" stroke-width="1"' : '';
    cells.push(`<rect x="${x}" y="${y}" width="14" height="12" rx="3" fill="${fill}"${stroke}/>`);
  }

  return cells.join('');
}

function renderSvg(data) {
  const fullNameUpper = escapeXml(data.fullName.toUpperCase());
  const handle = escapeXml(`@${data.username}`);
  const contribFmt = escapeXml(Number(data.totalContributions || 0).toLocaleString('en-US'));
  const reposFmt = escapeXml(Number(data.totalRepositories || 0).toLocaleString('en-US'));
  const streakNum = Number(data.currentStreak || 0);
  const streakLabel = streakNum === 1 ? 'day streak' : 'days streak';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="850" height="260" viewBox="0 0 850 260" role="img" aria-label="Contribution City 3D Isometric Skyline for ${escapeXml(data.username)}">
  <defs>
    <linearGradient id="skyGrad" x1="0%" y1="0%" x2="85%" y2="100%">
      <stop offset="0%" stop-color="#0D1117"/>
      <stop offset="52%" stop-color="#14122B"/>
      <stop offset="100%" stop-color="#1E133C"/>
    </linearGradient>
    <linearGradient id="sunGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFB347"/>
      <stop offset="52%" stop-color="#FF6A6B"/>
      <stop offset="100%" stop-color="#FF3E88"/>
    </linearGradient>
    <radialGradient id="sunHalo" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FF6A6B" stop-opacity="0.34"/>
      <stop offset="55%" stop-color="#FF3E88" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#1E133C" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="cardClip">
      <rect x="1" y="1" width="848" height="258" rx="15"/>
    </clipPath>
    <clipPath id="sunClip">
      <circle cx="378" cy="144" r="76"/>
    </clipPath>
    <filter id="sunGlow" x="-25%" y="-25%" width="150%" height="150%">
      <feGaussianBlur stdDeviation="5" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>

  <style><![CDATA[
    .sans {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
    }
    .mono {
      font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, Courier, monospace;
    }
    .bold {
      font-weight: 700;
    }
    .star-1 {
      animation: twinkle 2.5s ease-in-out infinite;
    }
    .star-2 {
      animation: twinkle 3.4s ease-in-out 0.8s infinite;
    }
    .star-3 {
      animation: twinkle 4.2s ease-in-out 1.6s infinite;
    }
    .sun-breathe {
      animation: sunPulse 4.5s ease-in-out infinite;
    }
    @keyframes twinkle {
      0%, 100% { opacity: 0.22; }
      50% { opacity: 0.96; }
    }
    @keyframes sunPulse {
      0%, 100% { opacity: 0.84; }
      50% { opacity: 1; }
    }
  ]]></style>

  <rect x="0.5" y="0.5" width="849" height="259" rx="16" fill="url(#skyGrad)" stroke="#30363D" stroke-width="1"/>

  <g clip-path="url(#cardClip)">
    <g id="starfield">
      ${renderStars()}
    </g>

    <g id="sunset">
      <circle cx="378" cy="144" r="134" fill="url(#sunHalo)" class="sun-breathe"/>
      <circle cx="378" cy="144" r="76" fill="url(#sunGrad)" filter="url(#sunGlow)"/>
      <g clip-path="url(#sunClip)" fill="#181232" fill-opacity="0.72">
        <rect x="298" y="152" width="160" height="3"/>
        <rect x="298" y="163" width="160" height="4.5"/>
        <rect x="298" y="176" width="160" height="6"/>
        <rect x="298" y="191" width="160" height="8"/>
      </g>
    </g>

    <g id="isometric-city">
      ${renderIsometricCity(data.weeks)}
    </g>
  </g>

  <g id="identity-header">
    <text x="26" y="38" class="sans bold" font-size="15.5" fill="#FFFFFF" letter-spacing="1.1">${fullNameUpper}</text>
    <text x="26" y="56" class="mono bold" font-size="11.5" fill="#58A6FF" letter-spacing="0.4">${handle}</text>
  </g>

  <g id="stats-panel">
    <rect x="574" y="22" width="252" height="142" rx="12" fill="#0D1117" fill-opacity="0.8" stroke="#30363D" stroke-width="1"/>
    <text x="592" y="42" class="mono bold" font-size="9" fill="#8B949E" letter-spacing="1.2">CONTRIBUTION CITY</text>
    <line x1="592" y1="51" x2="808" y2="51" stroke="#21262D" stroke-width="1"/>

    <g transform="translate(592, 65)">
      <rect x="0" y="7" width="3" height="6" rx="1" fill="#38BDF8"/>
      <rect x="5" y="3" width="3" height="10" rx="1" fill="#6366F1"/>
      <rect x="10" y="0" width="3" height="13" rx="1" fill="#7DD3FC"/>
      <text x="22" y="11" class="mono" font-size="12"><tspan class="bold" fill="#FFFFFF">${contribFmt}</tspan><tspan fill="#8B949E"> contributions</tspan></text>
    </g>

    <g transform="translate(592, 99)">
      <rect x="1" y="1" width="11" height="12" rx="2" fill="none" stroke="#A78BFA" stroke-width="1.5"/>
      <line x1="4" y1="5" x2="9" y2="5" stroke="#A78BFA" stroke-width="1.3" stroke-linecap="round"/>
      <line x1="4" y1="8.5" x2="8" y2="8.5" stroke="#A78BFA" stroke-width="1.3" stroke-linecap="round"/>
      <text x="22" y="11" class="mono" font-size="12"><tspan class="bold" fill="#FFFFFF">${reposFmt}</tspan><tspan fill="#8B949E"> repositories</tspan></text>
    </g>

    <g transform="translate(592, 133)">
      <path d="M 7 0 L 2 8 L 6.5 8 L 5.5 14 L 11.5 5.5 L 7 5.5 Z" fill="#FFB347"/>
      <text x="22" y="11" class="mono" font-size="12"><tspan class="bold" fill="#FFFFFF">${streakNum}</tspan><tspan fill="#8B949E"> ${streakLabel}</tspan></text>
    </g>
  </g>

  <g id="mini-heatmap">
    <rect x="574" y="174" width="252" height="64" rx="12" fill="#0D1117" fill-opacity="0.8" stroke="#30363D" stroke-width="1"/>
    <text x="594" y="191" class="mono bold" font-size="8.5" fill="#8B949E" letter-spacing="1">RECENT GRID</text>
    <text x="806" y="191" text-anchor="end" class="mono bold" font-size="8" fill="#3FB950">LAST 24 DAYS</text>
    ${renderMiniHeatmap(data.recentDays)}
  </g>
</svg>
`;
}

async function main() {
  const data = await fetchGitHubData(USERNAME, GITHUB_TOKEN);
  const svg = renderSvg(data);

  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, svg, 'utf8');

  console.log(
    `[city] Generated ${OUTPUT_PATH} for ${data.username} (${data.totalContributions} contributions, ${data.totalRepositories} repos, ${data.currentStreak}d streak).`
  );
}

main().catch((error) => {
  console.error(`[city] Failed to generate card: ${error.message}`);
  process.exit(1);
});
