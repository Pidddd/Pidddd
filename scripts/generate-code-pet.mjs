import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USERNAME = process.env.GITHUB_USERNAME || 'Pidddd';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const GRAPHQL_ENDPOINT = 'https://api.github.com/graphql';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = resolve(__dirname, '..', 'dist', 'github-code-pet.svg');

const FALLBACK_LANG_COLORS = ['#58A6FF', '#3FB950', '#D29922', '#A371F7'];

const GRAPHQL_QUERY = `
  query CodePetStats($login: String!) {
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

function getIsoWeekNumber(dateInput) {
  const date = new Date(dateInput);
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  return Math.ceil(((utc - yearStart) / 86400000 + 1) / 7);
}

function calculateWeeklyStreak(weekTotals) {
  if (!weekTotals.length) return 0;
  let index = weekTotals.length - 1;
  if (weekTotals[index] === 0 && index > 0 && weekTotals[index - 1] > 0) {
    index -= 1;
  }

  let streak = 0;
  while (index >= 0 && weekTotals[index] > 0 && streak < 52) {
    streak += 1;
    index -= 1;
  }
  return streak;
}

function getDummyData(username) {
  return {
    username,
    totalContributions: 642,
    weeklyStreak: 18,
    isActiveThisWeek: true,
    weekNumber: getIsoWeekNumber(new Date()),
    topLanguages: [
      { name: 'PHP', color: '#4F5D95' },
      { name: 'JavaScript', color: '#F1E05A' },
      { name: 'Java', color: '#B07219' },
      { name: 'CSS', color: '#563D7C' },
    ],
  };
}

function transformGitHubData(user) {
  const calendar = user.contributionsCollection.contributionCalendar;
  const recentWeeks = (calendar.weeks || []).slice(-52);

  const weekTotals = recentWeeks.map((week) =>
    week.contributionDays.reduce((sum, day) => sum + (day.contributionCount || 0), 0)
  );

  const lastWeek = recentWeeks[recentWeeks.length - 1];
  const lastDays = lastWeek?.contributionDays || [];
  const latestDate = lastDays[lastDays.length - 1]?.date || new Date().toISOString();

  const isActiveThisWeek = (weekTotals[weekTotals.length - 1] || 0) > 0;
  const weeklyStreak = calculateWeeklyStreak(weekTotals);
  const weekNumber = getIsoWeekNumber(latestDate);

  const languageMap = new Map();
  for (const repo of user.repositories?.nodes || []) {
    if (!repo) continue;
    for (const edge of repo.languages?.edges || []) {
      const name = edge?.node?.name;
      const size = edge?.size || 0;
      if (!name || size <= 0) continue;
      const existing = languageMap.get(name) || { name, color: edge.node.color || '', size: 0 };
      existing.size += size;
      if (!existing.color && edge.node.color) existing.color = edge.node.color;
      languageMap.set(name, existing);
    }
  }

  const topLanguages = [...languageMap.values()]
    .sort((a, b) => b.size - a.size)
    .slice(0, 4)
    .map((lang, idx) => ({
      name: lang.name,
      color: lang.color || FALLBACK_LANG_COLORS[idx % FALLBACK_LANG_COLORS.length],
    }));

  return {
    username: user.login || USERNAME,
    totalContributions: calendar.totalContributions || 0,
    weeklyStreak,
    isActiveThisWeek,
    weekNumber,
    topLanguages,
  };
}

async function fetchGitHubData(username, token) {
  if (!token) {
    console.warn('[code-pet] GITHUB_TOKEN not set; using local dummy fallback data.');
    return getDummyData(username);
  }

  const response = await fetch(GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'Pidddd-Code-Pet-Generator',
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

function truncate(text, maxLength) {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}…`;
}

function getStageConfig(totalContributions) {
  if (totalContributions < 100) {
    return {
      stage: 1,
      label: 'EGG / BABY',
      primary: '#58A6FF',
      secondary: '#79C0FF',
      accent: '#A5D6FF',
      nextTarget: 100,
      progress: Math.min(1, totalContributions / 100),
    };
  }
  if (totalContributions < 500) {
    return {
      stage: 2,
      label: 'JUNIOR',
      primary: '#3FB950',
      secondary: '#56D364',
      accent: '#7EE787',
      nextTarget: 500,
      progress: Math.min(1, (totalContributions - 100) / 400),
    };
  }
  return {
    stage: 3,
    label: 'VIVID ADULT',
    primary: '#A371F7',
    secondary: '#58A6FF',
    accent: '#F2CC60',
    nextTarget: null,
    progress: 1,
  };
}

function renderEyes(stage, isActive, primaryColor) {
  if (!isActive) {
    const y = stage === 1 ? 106 : 92;
    const dx = stage === 1 ? 8 : 11;
    return `
      <path d="M ${425 - dx - 5} ${y} Q ${425 - dx} ${y + 4} ${425 - dx + 5} ${y}" fill="none" stroke="${primaryColor}" stroke-width="2" stroke-linecap="round"/>
      <path d="M ${425 + dx - 5} ${y} Q ${425 + dx} ${y + 4} ${425 + dx + 5} ${y}" fill="none" stroke="${primaryColor}" stroke-width="2" stroke-linecap="round"/>
      <text x="454" y="${y - 16}" class="mono bold zzz" font-size="9" fill="${primaryColor}">z</text>
      <text x="462" y="${y - 24}" class="mono bold zzz" font-size="11" fill="${primaryColor}" opacity="0.75">Z</text>`;
  }

  if (stage === 1) {
    return `
      <circle cx="416" cy="105" r="3.4" fill="${primaryColor}"/>
      <circle cx="434" cy="105" r="3.4" fill="${primaryColor}"/>
      <circle cx="417.2" cy="103.8" r="1.1" fill="#FFFFFF"/>
      <circle cx="435.2" cy="103.8" r="1.1" fill="#FFFFFF"/>`;
  }

  if (stage === 2) {
    return `
      <rect x="410" y="87" width="8" height="8" rx="3.5" fill="${primaryColor}"/>
      <rect x="432" y="87" width="8" height="8" rx="3.5" fill="${primaryColor}"/>
      <circle cx="415.5" cy="89.5" r="1.4" fill="#FFFFFF"/>
      <circle cx="437.5" cy="89.5" r="1.4" fill="#FFFFFF"/>
      <path d="M 421 97 L 423 99 L 425 97 L 427 99 L 429 97" fill="none" stroke="${primaryColor}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  }

  return `
    <rect x="408" y="85" width="9" height="9" rx="4" fill="#58A6FF"/>
    <rect x="433" y="85" width="9" height="9" rx="4" fill="#58A6FF"/>
    <circle cx="414" cy="87.8" r="1.6" fill="#FFFFFF"/>
    <circle cx="439" cy="87.8" r="1.6" fill="#FFFFFF"/>
    <rect x="404" y="96" width="5" height="2" rx="1" fill="#A371F7" opacity="0.85"/>
    <rect x="441" y="96" width="5" height="2" rx="1" fill="#A371F7" opacity="0.85"/>
    <path d="M 421 97 L 423 99.2 L 425 97 L 427 99.2 L 429 97" fill="none" stroke="#F2CC60" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function renderMascot(stageConfig, isActive) {
  const { stage, primary, secondary, accent } = stageConfig;

  if (stage === 1) {
    return `
      <g class="pet-float">
        <line x1="425" y1="64" x2="425" y2="74" stroke="${secondary}" stroke-width="2" stroke-linecap="round"/>
        <circle cx="425" cy="61" r="3.5" fill="${accent}" filter="url(#softGlow)"/>
        <polygon points="402,86 408,71 417,80" fill="#1A2233" stroke="${primary}" stroke-width="1.5" stroke-linejoin="round"/>
        <polygon points="448,86 442,71 433,80" fill="#1A2233" stroke="${primary}" stroke-width="1.5" stroke-linejoin="round"/>
        <ellipse cx="425" cy="110" rx="29" ry="34" fill="#1A2233" stroke="${primary}" stroke-width="1.8"/>
        <path d="M 400 124 L 411 119 L 419 126 L 429 120 L 439 126 L 450 121" fill="none" stroke="${secondary}" stroke-width="1.2" opacity="0.55" stroke-linecap="round" stroke-linejoin="round"/>
        <rect x="404" y="95" width="42" height="20" rx="10" fill="#0D1117" stroke="${primary}" stroke-width="1.3"/>
        ${renderEyes(1, isActive, secondary)}
      </g>`;
  }

  if (stage === 2) {
    return `
      <g class="pet-float">
        <path d="M 446 132 Q 464 130 462 114" fill="none" stroke="${primary}" stroke-width="3" stroke-linecap="round"/>
        <circle cx="462" cy="112" r="3" fill="${accent}"/>
        <rect x="405" y="114" width="40" height="28" rx="12" fill="#18222C" stroke="${primary}" stroke-width="1.6"/>
        <rect x="398" y="121" width="7" height="12" rx="3.5" fill="#18222C" stroke="${primary}" stroke-width="1.3"/>
        <rect x="445" y="121" width="7" height="12" rx="3.5" fill="#18222C" stroke="${primary}" stroke-width="1.3"/>
        <rect x="410" y="113" width="30" height="5" rx="2.5" fill="${primary}" opacity="0.85"/>
        <circle cx="425" cy="128" r="4.5" fill="#0D1117" stroke="${secondary}" stroke-width="1.4"/>
        <circle cx="425" cy="128" r="2" fill="${accent}"/>
        <polygon points="397,81 403,58 418,73" fill="#1B2632" stroke="${primary}" stroke-width="1.6" stroke-linejoin="round"/>
        <polygon points="402,77 405,65 413,74" fill="${primary}" opacity="0.65"/>
        <polygon points="453,81 447,58 432,73" fill="#1B2632" stroke="${primary}" stroke-width="1.6" stroke-linejoin="round"/>
        <polygon points="448,77 445,65 437,74" fill="${primary}" opacity="0.65"/>
        <rect x="395" y="70" width="60" height="44" rx="18" fill="#1B2632" stroke="${primary}" stroke-width="1.8"/>
        <rect x="403" y="79" width="44" height="25" rx="11" fill="#0D1117" stroke="#30363D" stroke-width="1.2"/>
        ${renderEyes(2, isActive, secondary)}
      </g>`;
  }

  return `
    <g class="pet-float">
      <ellipse cx="425" cy="48" rx="24" ry="5" fill="none" stroke="${secondary}" stroke-width="1.4" opacity="0.85" filter="url(#softGlow)"/>
      <polygon points="415,54 417,44 422,49 425,41 428,49 433,44 435,54" fill="${accent}" filter="url(#softGlow)"/>
      <circle cx="378" cy="86" r="3" fill="${secondary}" class="star-1" filter="url(#softGlow)"/>
      <circle cx="472" cy="80" r="2.6" fill="${accent}" class="star-2" filter="url(#softGlow)"/>
      <path d="M 449 134 Q 470 132 468 111 Q 467 104 474 102" fill="none" stroke="${primary}" stroke-width="3.2" stroke-linecap="round"/>
      <circle cx="475" cy="101" r="3.6" fill="${secondary}" filter="url(#softGlow)"/>
      <rect x="402" y="114" width="46" height="30" rx="13" fill="#1A1F33" stroke="${primary}" stroke-width="1.6"/>
      <rect x="394" y="121" width="8" height="13" rx="4" fill="#1A1F33" stroke="${primary}" stroke-width="1.4"/>
      <rect x="448" y="121" width="8" height="13" rx="4" fill="#1A1F33" stroke="${primary}" stroke-width="1.4"/>
      <rect x="407" y="113" width="36" height="5" rx="2.5" fill="url(#accentGrad)"/>
      <polygon points="425,122 431,129 425,136 419,129" fill="${secondary}" opacity="0.9"/>
      <polygon points="425,125 428,129 425,133 422,129" fill="${accent}"/>
      <polygon points="394,80 400,54 418,70" fill="#1D2238" stroke="${primary}" stroke-width="1.7" stroke-linejoin="round"/>
      <polygon points="400,76 403,62 413,72" fill="${secondary}" opacity="0.75"/>
      <polygon points="456,80 450,54 432,70" fill="#1D2238" stroke="${primary}" stroke-width="1.7" stroke-linejoin="round"/>
      <polygon points="450,76 447,62 437,72" fill="${secondary}" opacity="0.75"/>
      <rect x="393" y="68" width="64" height="46" rx="19" fill="#1D2238" stroke="${primary}" stroke-width="1.8"/>
      <rect x="401" y="78" width="48" height="26" rx="11" fill="#0D1117" stroke="#30363D" stroke-width="1.2"/>
      ${renderEyes(3, isActive, secondary)}
    </g>`;
}

function renderLanguagePills(topLanguages) {
  const langs = topLanguages.slice(0, 4);
  if (!langs.length) {
    return `<text x="425" y="213" text-anchor="middle" class="mono" font-size="10.5" fill="#8B949E">NO LANGUAGES</text>`;
  }

  const gap = 8;
  const items = langs.map((lang) => {
    const label = truncate(lang.name, 11);
    const width = Math.max(58, Math.round(label.length * 6.6 + 24));
    return { label, color: lang.color, width };
  });

  const totalWidth = items.reduce((sum, item) => sum + item.width, 0) + gap * (items.length - 1);
  let cursorX = Math.round(425 - totalWidth / 2);

  return items
    .map((item) => {
      const x = cursorX;
      cursorX += item.width + gap;
      return `
      <g>
        <rect x="${x}" y="198" width="${item.width}" height="26" rx="13" fill="#0D1117" stroke="#30363D" stroke-width="1"/>
        <circle cx="${x + 12}" cy="211" r="3.5" fill="${escapeXml(item.color)}"/>
        <text x="${x + 21}" y="214.5" class="mono bold" font-size="10" fill="#E6EDF3">${escapeXml(item.label)}</text>
      </g>`;
    })
    .join('');
}

function renderStars() {
  const stars = [
    { x: 64, y: 108, r: 1.5, cls: 'star-1', fill: '#E6EDF3' },
    { x: 118, y: 84, r: 1.1, cls: 'star-2', fill: '#79C0FF' },
    { x: 176, y: 122, r: 1.4, cls: 'star-3', fill: '#E6EDF3' },
    { x: 248, y: 66, r: 1.6, cls: 'star-2', fill: '#58A6FF' },
    { x: 286, y: 132, r: 1.2, cls: 'star-1', fill: '#E6EDF3' },
    { x: 312, y: 44, r: 1.1, cls: 'star-3', fill: '#D29922' },
    { x: 540, y: 46, r: 1.3, cls: 'star-1', fill: '#79C0FF' },
    { x: 572, y: 128, r: 1.5, cls: 'star-2', fill: '#E6EDF3' },
    { x: 616, y: 74, r: 1.2, cls: 'star-3', fill: '#A371F7' },
    { x: 688, y: 110, r: 1.6, cls: 'star-1', fill: '#E6EDF3' },
    { x: 748, y: 86, r: 1.2, cls: 'star-2', fill: '#3FB950' },
    { x: 794, y: 124, r: 1.4, cls: 'star-3', fill: '#79C0FF' },
  ];

  return stars
    .map((s) => `<circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="${s.fill}" class="${s.cls}"/>`)
    .join('\n    ');
}

function renderSvg(data) {
  const stageConfig = getStageConfig(data.totalContributions);
  const weekStr = String(data.weekNumber).padStart(2, '0');
  const statusText = data.isActiveThisWeek ? 'ACTIVE' : 'SLEEPING';
  const statusColor = data.isActiveThisWeek ? '#3FB950' : '#D29922';
  const statusBadgeText = `WEEK ${weekStr} · ${statusText}`;
  const statusBadgeWidth = Math.round(statusBadgeText.length * 6.8 + 36);
  const statusBadgeX = 822 - statusBadgeWidth;

  const stageBadgeText = `STAGE ${stageConfig.stage} · ${stageConfig.label}`;
  const stageBadgeWidth = Math.round(stageBadgeText.length * 6.5 + 32);

  const totalFormatted = Number(data.totalContributions || 0).toLocaleString('en-US');
  const streakClamped = Math.max(0, Math.min(52, data.weeklyStreak || 0));
  const streakBarFill = streakClamped > 0 ? Math.max(8, Math.round((streakClamped / 52) * 168)) : 0;
  const evoBarFill = Math.max(6, Math.round(stageConfig.progress * 168));
  const nextLabel = stageConfig.nextTarget ? `NEXT ${stageConfig.nextTarget}` : 'MAX EVO';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="850" height="250" viewBox="0 0 850 250" role="img" aria-label="GitHub Code Pet for ${escapeXml(data.username)}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0D1117"/>
      <stop offset="55%" stop-color="#11161E"/>
      <stop offset="100%" stop-color="#161B22"/>
    </linearGradient>
    <radialGradient id="auraGrad" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${stageConfig.primary}" stop-opacity="0.34"/>
      <stop offset="55%" stop-color="${stageConfig.secondary}" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="${stageConfig.primary}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="capsuleGlass" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${stageConfig.secondary}" stop-opacity="0.16"/>
      <stop offset="50%" stop-color="#161B22" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="${stageConfig.primary}" stop-opacity="0.24"/>
    </linearGradient>
    <linearGradient id="accentGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${stageConfig.primary}"/>
      <stop offset="100%" stop-color="${stageConfig.secondary}"/>
    </linearGradient>
    <filter id="softGlow" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="2.2" result="blur"/>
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
    .pet-float {
      animation: petFloat 3.4s ease-in-out infinite;
    }
    .aura-breathe {
      animation: auraBreathe 3.4s ease-in-out infinite;
    }
    .status-pulse {
      animation: statusPulse 2.2s ease-in-out infinite;
    }
    .star-1 {
      animation: twinkle 2.6s ease-in-out infinite;
    }
    .star-2 {
      animation: twinkle 3.5s ease-in-out 0.9s infinite;
    }
    .star-3 {
      animation: twinkle 4.2s ease-in-out 1.7s infinite;
    }
    .zzz {
      animation: zzzFloat 2.8s ease-in-out infinite;
    }
    @keyframes petFloat {
      0%, 100% { transform: translateY(0px); }
      50% { transform: translateY(-5px); }
    }
    @keyframes auraBreathe {
      0%, 100% { opacity: 0.72; }
      50% { opacity: 1; }
    }
    @keyframes statusPulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.35; }
    }
    @keyframes twinkle {
      0%, 100% { opacity: 0.2; }
      50% { opacity: 0.95; }
    }
    @keyframes zzzFloat {
      0%, 100% { opacity: 0.35; transform: translateY(0px); }
      50% { opacity: 1; transform: translateY(-3px); }
    }
  ]]></style>

  <rect x="0.5" y="0.5" width="849" height="249" rx="16" fill="url(#bgGrad)" stroke="#30363D" stroke-width="1"/>

  <g id="starfield">
    ${renderStars()}
  </g>

  <g id="hud-guides" opacity="0.45">
    <path d="M 234 102 L 320 102 L 334 114" fill="none" stroke="#30363D" stroke-width="1"/>
    <circle cx="234" cy="102" r="2.2" fill="${stageConfig.primary}"/>
    <path d="M 616 102 L 530 102 L 516 114" fill="none" stroke="#30363D" stroke-width="1"/>
    <circle cx="616" cy="102" r="2.2" fill="${stageConfig.secondary}"/>
  </g>

  <g id="header-left">
    <text x="28" y="37" class="mono bold" font-size="11.5" letter-spacing="1.2"><tspan fill="#E6EDF3">${escapeXml(data.username.toUpperCase())}</tspan><tspan fill="#8B949E"> // CODE PET</tspan></text>
    <rect x="28" y="46" width="${stageBadgeWidth}" height="22" rx="11" fill="#0D1117" stroke="${stageConfig.primary}" stroke-opacity="0.65" stroke-width="1"/>
    <circle cx="40" cy="57" r="3" fill="${stageConfig.primary}"/>
    <text x="49" y="60.5" class="mono bold" font-size="9.5" fill="${stageConfig.secondary}" letter-spacing="0.6">${escapeXml(stageBadgeText)}</text>
  </g>

  <g id="status-badge">
    <rect x="${statusBadgeX}" y="24" width="${statusBadgeWidth}" height="26" rx="13" fill="#0D1117" stroke="${statusColor}" stroke-opacity="0.6" stroke-width="1"/>
    <circle cx="${statusBadgeX + 14}" cy="37" r="3.5" fill="${statusColor}" class="status-pulse"/>
    <text x="${statusBadgeX + 24}" y="40.5" class="mono bold" font-size="10" fill="#E6EDF3" letter-spacing="0.8">${escapeXml(statusBadgeText)}</text>
  </g>

  <g id="pet-capsule">
    <ellipse cx="425" cy="102" rx="118" ry="76" fill="url(#auraGrad)" class="aura-breathe"/>
    <ellipse cx="425" cy="166" rx="78" ry="12" fill="#0D1117" stroke="#30363D" stroke-width="1.2"/>
    <ellipse cx="425" cy="161" rx="64" ry="8.5" fill="${stageConfig.primary}" fill-opacity="0.22" stroke="${stageConfig.primary}" stroke-width="1.3" filter="url(#softGlow)"/>
    <path d="M 353 158 L 353 90 A 72 72 0 0 1 497 90 L 497 158 A 72 11 0 0 1 353 158 Z" fill="url(#capsuleGlass)" stroke="${stageConfig.primary}" stroke-opacity="0.55" stroke-width="1.4"/>
    <path d="M 366 86 A 59 59 0 0 1 402 36" fill="none" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="2.5" stroke-linecap="round"/>
    <ellipse cx="425" cy="155" rx="34" ry="4.5" fill="#0D1117" opacity="0.5"/>
    ${renderMascot(stageConfig, data.isActiveThisWeek)}
  </g>

  <g id="card-contributions">
    <rect x="28" y="152" width="196" height="74" rx="12" fill="#0D1117" fill-opacity="0.88" stroke="#30363D" stroke-width="1"/>
    <text x="42" y="170" class="mono bold" font-size="9" fill="#8B949E" letter-spacing="1">TOTAL CONTRIBUTIONS</text>
    <text x="42" y="199" class="mono bold" font-size="24" fill="#E6EDF3">${escapeXml(totalFormatted)}</text>
    <text x="210" y="197" text-anchor="end" class="mono bold" font-size="9" fill="${stageConfig.secondary}">${escapeXml(nextLabel)}</text>
    <rect x="42" y="210" width="168" height="6" rx="3" fill="#21262D"/>
    <rect x="42" y="210" width="${evoBarFill}" height="6" rx="3" fill="url(#accentGrad)"/>
  </g>

  <g id="language-pills">
    ${renderLanguagePills(data.topLanguages)}
  </g>

  <g id="card-streak">
    <rect x="626" y="152" width="196" height="74" rx="12" fill="#0D1117" fill-opacity="0.88" stroke="#30363D" stroke-width="1"/>
    <text x="640" y="170" class="mono bold" font-size="9" fill="#8B949E" letter-spacing="1">STREAK</text>
    <text x="808" y="170" text-anchor="end" class="mono bold" font-size="9" fill="${stageConfig.secondary}">${streakClamped} / 52 WKS</text>
    <text x="640" y="199" class="mono bold" font-size="22" fill="#E6EDF3">${streakClamped} <tspan font-size="11" fill="#8B949E">${streakClamped === 1 ? 'WEEK' : 'WEEKS'}</tspan></text>
    <rect x="640" y="210" width="168" height="6" rx="3" fill="#21262D"/>
    ${streakBarFill > 0 ? `<rect x="640" y="210" width="${streakBarFill}" height="6" rx="3" fill="url(#accentGrad)"/>` : ''}
    <line x1="682" y1="210" x2="682" y2="216" stroke="#0D1117" stroke-width="1"/>
    <line x1="724" y1="210" x2="724" y2="216" stroke="#0D1117" stroke-width="1"/>
    <line x1="766" y1="210" x2="766" y2="216" stroke="#0D1117" stroke-width="1"/>
  </g>
</svg>
`;
}

async function main() {
  const data = await fetchGitHubData(USERNAME, GITHUB_TOKEN);
  const svg = renderSvg(data);

  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, svg, 'utf8');

  const stage = getStageConfig(data.totalContributions);
  console.log(
    `[code-pet] Generated ${OUTPUT_PATH} for ${data.username} (${data.totalContributions} contribs, Stage ${stage.stage} ${stage.label}, ${data.weeklyStreak}w streak).`
  );
}

main().catch((error) => {
  console.error(`[code-pet] Failed to generate card: ${error.message}`);
  process.exit(1);
});
