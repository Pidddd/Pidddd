import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USERNAME = process.env.GITHUB_USERNAME || 'Pidddd';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const GRAPHQL_ENDPOINT = 'https://api.github.com/graphql';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = resolve(__dirname, '..', 'dist', 'github-arcade-card.svg');

const ACCENT_PALETTE = ['#58A6FF', '#3FB950', '#D29922', '#79C0FF'];

const GRAPHQL_QUERY = `
  query ArcadeProfileStats($login: String!) {
    user(login: $login) {
      login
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
      repositories(
        first: 100
        ownerAffiliations: OWNER
        privacy: PUBLIC
        isFork: false
        orderBy: { field: PUSHED_AT, direction: DESC }
      ) {
        nodes {
          name
          stargazerCount
          pushedAt
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            edges {
              size
              node {
                name
                color
              }
            }
          }
        }
      }
    }
  }
`;

function getDummyData(username) {
  const weeklyContributions = [
    4, 9, 12, 6, 18, 22, 15, 8, 11, 27, 31, 19, 14,
    25, 34, 28, 16, 10, 19, 24, 38, 42, 29, 21, 13, 17,
    26, 33, 45, 39, 22, 18, 27, 31, 36, 40, 29, 24, 15,
    21, 35, 48, 41, 33, 27, 38, 44, 52, 37, 29, 43, 36,
  ];
  const totalContributions = weeklyContributions.reduce((sum, n) => sum + n, 0);

  return {
    username,
    totalContributions,
    weeklyContributions,
    topRepos: [
      { name: 'SI-DRIPP', stars: 18, pushedAt: '2026-11-28T10:00:00Z' },
      { name: 'SOBAT-UI', stars: 12, pushedAt: '2026-10-19T14:20:00Z' },
      { name: 'Pidddd', stars: 9, pushedAt: '2026-12-01T08:00:00Z' },
      { name: 'pbl-inventory', stars: 6, pushedAt: '2026-09-14T16:45:00Z' },
    ],
    topLanguages: [
      { name: 'PHP', percentage: 38.4 },
      { name: 'JavaScript', percentage: 26.2 },
      { name: 'Java', percentage: 20.1 },
      { name: 'CSS', percentage: 15.3 },
    ],
  };
}

function transformGitHubData(user) {
  const calendar = user.contributionsCollection.contributionCalendar;
  const rawWeeks = calendar.weeks || [];
  const weeklyContributions = rawWeeks
    .slice(-52)
    .map((week) =>
      week.contributionDays.reduce((sum, day) => sum + (day.contributionCount || 0), 0)
    );

  while (weeklyContributions.length < 52) {
    weeklyContributions.unshift(0);
  }

  const repos = (user.repositories?.nodes || []).filter(Boolean);

  const topRepos = [...repos]
    .sort((a, b) => {
      if (b.stargazerCount !== a.stargazerCount) {
        return b.stargazerCount - a.stargazerCount;
      }
      return new Date(b.pushedAt).getTime() - new Date(a.pushedAt).getTime();
    })
    .slice(0, 4)
    .map((repo) => ({
      name: repo.name,
      stars: repo.stargazerCount || 0,
      pushedAt: repo.pushedAt,
    }));

  const languageTotals = new Map();
  let grandTotalBytes = 0;

  for (const repo of repos) {
    for (const edge of repo.languages?.edges || []) {
      const langName = edge?.node?.name;
      const size = edge?.size || 0;
      if (!langName || size <= 0) continue;
      languageTotals.set(langName, (languageTotals.get(langName) || 0) + size);
      grandTotalBytes += size;
    }
  }

  const topLanguages = [...languageTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, size]) => ({
      name,
      percentage: grandTotalBytes > 0 ? Number(((size / grandTotalBytes) * 100).toFixed(1)) : 0,
    }));

  return {
    username: user.login || USERNAME,
    totalContributions: calendar.totalContributions || 0,
    weeklyContributions,
    topRepos,
    topLanguages,
  };
}

async function fetchGitHubData(username, token) {
  if (!token) {
    console.warn('[arcade] GITHUB_TOKEN not set; using local dummy fallback data.');
    return getDummyData(username);
  }

  const response = await fetch(GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Pidddd-Arcade-Card-Generator',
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
    const messages = payload.errors.map((e) => e.message).join('; ');
    throw new Error(`GitHub GraphQL error: ${messages}`);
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

function truncate(text, maxLength) {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}…`;
}

function formatNumber(num) {
  return Number(num || 0).toLocaleString('en-US');
}

function formatCompact(num) {
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(num);
}

function renderContributionBars(weeklyContributions) {
  const maxWeekly = Math.max(...weeklyContributions, 1);
  const maxLevels = 8;
  const chartBottomY = 110;
  const barStartX = 164;
  const barWidth = 3;
  const barStep = 4.35;

  const bars = weeklyContributions
    .map((count, index) => {
      const x = (barStartX + index * barStep).toFixed(1);
      if (count <= 0) {
        return `<rect x="${x}" y="${chartBottomY - 2}" width="${barWidth}" height="2" rx="0.5" fill="#21262D"/>`;
      }
      const levels = Math.max(1, Math.min(maxLevels, Math.ceil((count / maxWeekly) * maxLevels)));
      const height = levels * 5 - 2;
      const y = chartBottomY - height;
      return `<rect x="${x}" y="${y}" width="${barWidth}" height="${height}" rx="0.5" fill="url(#arcadeBarGrad)"/>`;
    })
    .join('\n      ');

  const cutouts = Array.from({ length: maxLevels - 1 }, (_, i) => {
    const y = chartBottomY - (i + 1) * 5;
    return `<rect x="162" y="${y}" width="229" height="2" fill="#0D1117"/>`;
  }).join('\n      ');

  return { bars, cutouts, peakWeekly: Math.max(...weeklyContributions, 0) };
}

function renderHiScores(topRepos) {
  if (!topRepos.length) {
    return `<text x="110" y="198" text-anchor="middle" class="mono" font-size="9.5" fill="#8B949E">NO PUBLIC REPOS</text>`;
  }

  const rankColors = ['#D29922', '#58A6FF', '#3FB950', '#8B949E'];

  return topRepos
    .slice(0, 4)
    .map((repo, index) => {
      const y = 166 + index * 22;
      const rank = String(index + 1).padStart(2, '0');
      const rankColor = rankColors[index] || '#8B949E';
      const starColor = repo.stars > 0 ? '#E6EDF3' : '#8B949E';
      const name = escapeXml(truncate(repo.name, 13));
      const stars = escapeXml(formatCompact(repo.stars));

      return `
    <g>
      <text x="27" y="${y}" class="mono bold" font-size="9" fill="${rankColor}">${rank}</text>
      <text x="44" y="${y}" class="mono bold" font-size="9.5" fill="#E6EDF3">${name}</text>
      <text x="193" y="${y}" text-anchor="end" class="mono bold" font-size="9"><tspan fill="#D29922">★</tspan><tspan fill="${starColor}"> ${stars}</tspan></text>
    </g>`;
    })
    .join('');
}

function renderPowerUps(topLanguages) {
  if (!topLanguages.length) {
    return `<text x="305" y="198" text-anchor="middle" class="mono" font-size="9.5" fill="#8B949E">NO LANG DATA</text>`;
  }

  const totalBlocks = 21;

  return topLanguages
    .slice(0, 4)
    .map((lang, index) => {
      const y = 156 + index * 22;
      const color = ACCENT_PALETTE[index % ACCENT_PALETTE.length];
      const name = escapeXml(truncate(lang.name, 12));
      const pctLabel = `${lang.percentage.toFixed(1)}%`;
      const filledBlocks =
        lang.percentage > 0
          ? Math.max(1, Math.min(totalBlocks, Math.round((lang.percentage / 100) * totalBlocks)))
          : 0;

      const blocks = Array.from({ length: totalBlocks }, (_, blockIndex) => {
        const bx = 222 + blockIndex * 8;
        const fill = blockIndex < filledBlocks ? color : '#21262D';
        return `<rect x="${bx}" y="${y + 10}" width="6" height="5" rx="1" fill="${fill}"/>`;
      }).join('');

      return `
    <g>
      <text x="222" y="${y + 7}" class="mono bold" font-size="9" fill="#E6EDF3">${name}</text>
      <text x="388" y="${y + 7}" text-anchor="end" class="mono bold" font-size="8.5" fill="${color}">${pctLabel}</text>
      <g class="power-bar">${blocks}</g>
    </g>`;
    })
    .join('');
}

function renderSvg(data) {
  const playerUpper = escapeXml(data.username.toUpperCase());
  const scoreFormatted = escapeXml(formatNumber(data.totalContributions));
  const avgWeekly = Math.round(data.totalContributions / 52);
  const { bars, cutouts, peakWeekly } = renderContributionBars(data.weeklyContributions);
  const hiScoresMarkup = renderHiScores(data.topRepos);
  const powerUpsMarkup = renderPowerUps(data.topLanguages);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="415" height="260" viewBox="0 0 415 260" role="img" aria-label="GitHub Retro Arcade Stats for ${escapeXml(data.username)}">
  <defs>
    <linearGradient id="arcadeBgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0D1117"/>
      <stop offset="55%" stop-color="#11161E"/>
      <stop offset="100%" stop-color="#161B22"/>
    </linearGradient>
    <linearGradient id="arcadeBarGrad" gradientUnits="userSpaceOnUse" x1="0" y1="110" x2="0" y2="70">
      <stop offset="0%" stop-color="#3FB950"/>
      <stop offset="55%" stop-color="#58A6FF"/>
      <stop offset="100%" stop-color="#D29922"/>
    </linearGradient>
    <pattern id="scanlines" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="2" fill="#000000" fill-opacity="0.14"/>
    </pattern>
    <clipPath id="outerClip">
      <rect x="1" y="1" width="413" height="258" rx="15"/>
    </clipPath>
    <filter id="neonGlow" x="-10%" y="-10%" width="120%" height="120%">
      <feGaussianBlur stdDeviation="1.4" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>

  <style><![CDATA[
    .mono {
      font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, Courier, monospace;
    }
    .bold {
      font-weight: 700;
    }
    .blink {
      animation: arcadeBlink 1.15s steps(2, start) infinite;
    }
    .chart-pulse {
      animation: chartGlow 3s ease-in-out infinite;
    }
    .power-bar {
      animation: barShimmer 4s ease-in-out infinite;
    }
    @keyframes arcadeBlink {
      0%, 55% { opacity: 1; }
      56%, 100% { opacity: 0.18; }
    }
    @keyframes chartGlow {
      0%, 100% { opacity: 0.88; }
      50% { opacity: 1; }
    }
    @keyframes barShimmer {
      0%, 100% { opacity: 0.92; }
      50% { opacity: 1; }
    }
  ]]></style>

  <rect x="0.5" y="0.5" width="414" height="259" rx="16" fill="url(#arcadeBgGrad)" stroke="#30363D" stroke-width="1"/>
  <rect x="1" y="1" width="413" height="258" fill="url(#scanlines)" clip-path="url(#outerClip)"/>

  <g id="arcade-header">
    <text x="18" y="31" class="mono bold" font-size="11.5" letter-spacing="1"><tspan fill="#8B949E">PLAYER: </tspan><tspan fill="#58A6FF">${playerUpper}</tspan></text>
    <g class="blink">
      <circle cx="366" cy="27" r="3" fill="#3FB950"/>
      <text x="374" y="31" class="mono bold" font-size="10.5" fill="#3FB950" letter-spacing="1">1UP</text>
    </g>
    <line x1="18" y1="42" x2="397" y2="42" stroke="#30363D" stroke-width="1"/>
  </g>

  <g id="arcade-score-wave">
    <text x="18" y="61" class="mono bold" font-size="9" fill="#D29922" letter-spacing="1.2">SCORE</text>
    <text x="18" y="90" class="mono bold" font-size="25" fill="#E6EDF3" letter-spacing="0.5">${scoreFormatted}</text>
    <text x="18" y="106" class="mono bold" font-size="8.5" fill="#3FB950">AVG ${avgWeekly}/WK</text>
    <text x="18" y="116" class="mono" font-size="7.5" fill="#8B949E">PAST 52 WEEKS</text>

    <rect x="154" y="51" width="243" height="66" rx="9" fill="#0D1117" stroke="#30363D" stroke-width="1"/>
    <text x="163" y="63" class="mono" font-size="7.5" fill="#8B949E" letter-spacing="0.8">52W ACTIVITY</text>
    <text x="389" y="63" text-anchor="end" class="mono bold" font-size="7.5" fill="#58A6FF">PEAK ${peakWeekly}</text>
    <g class="chart-pulse" filter="url(#neonGlow)">
      ${bars}
    </g>
    <g>
      ${cutouts}
    </g>
  </g>

  <g id="panel-hiscores">
    <rect x="18" y="126" width="184" height="118" rx="10" fill="#0D1117" fill-opacity="0.92" stroke="#30363D" stroke-width="1"/>
    <rect x="27" y="135" width="5" height="5" rx="1" fill="#D29922"/>
    <text x="37" y="141" class="mono bold" font-size="9.5" fill="#D29922" letter-spacing="1">HI-SCORES</text>
    <line x1="26" y1="149" x2="194" y2="149" stroke="#21262D" stroke-width="1"/>
    ${hiScoresMarkup}
  </g>

  <g id="panel-powerups">
    <rect x="213" y="126" width="184" height="118" rx="10" fill="#0D1117" fill-opacity="0.92" stroke="#30363D" stroke-width="1"/>
    <rect x="222" y="135" width="5" height="5" rx="1" fill="#3FB950"/>
    <text x="232" y="141" class="mono bold" font-size="9.5" fill="#3FB950" letter-spacing="1">POWER-UPS</text>
    <line x1="221" y1="149" x2="389" y2="149" stroke="#21262D" stroke-width="1"/>
    ${powerUpsMarkup}
  </g>
</svg>
`;
}

async function main() {
  const data = await fetchGitHubData(USERNAME, GITHUB_TOKEN);
  const svg = renderSvg(data);

  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, svg, 'utf8');

  console.log(`[arcade] Generated ${OUTPUT_PATH} for ${data.username} (${data.totalContributions} contributions).`);
}

main().catch((error) => {
  console.error(`[arcade] Failed to generate card: ${error.message}`);
  process.exit(1);
});
