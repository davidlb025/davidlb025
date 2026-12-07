import { writeFile } from 'node:fs/promises';
import { generateSnakeAnimation } from 'generate-snake-animation';
import {
  heroSvg,
  missionNumbers,
  roman,
  telemetrySvg,
  transmissionEndSvg,
} from './vendor/singularity/art.mjs';

const USER = 'davidlb025';
const API = 'https://api.github.com';
const ASSETS = new URL('../assets/', import.meta.url);
const MS_PER_DAY = 86_400_000;
const PALETTES = {
  light: { empty: '#e4e9f1', snake: '#1d507f', cells: ['#b2c8e8', '#7295c6', '#4c70a5', '#323b78'] },
  dark: { empty: '#171e2e', snake: '#f4b994', cells: ['#274364', '#3d6693', '#608eca', '#91bbe8'] },
};

async function request(url, headers = {}) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'davidlb025-profile', ...headers },
    signal: AbortSignal.timeout(35_000),
  });
  if (!response.ok) throw new Error(`GitHub respondió ${response.status} a ${url}`);
  return response;
}

async function api(path) {
  const headers = { Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return (await request(API + path, headers)).json();
}

async function ownedStars() {
  let total = 0;
  for (let page = 1; ; page++) {
    const repos = await api(`/users/${USER}/repos?type=owner&per_page=100&page=${page}`);
    total += repos.filter((repo) => !repo.fork).reduce((sum, repo) => sum + repo.stargazers_count, 0);
    if (repos.length < 100) return total;
  }
}

async function publicCalendar() {
  const html = await (await request(`https://github.com/users/${USER}/contributions`)).text();
  const cells = html.matchAll(/<td\b[^>]*\bdata-date="(\d{4}-\d{2}-\d{2})"[^>]*\bdata-level="([0-4])"[^>]*>\s*<\/td>\s*<tool-tip\b[^>]*>\s*(No|[\d,]+) contributions? on /g);
  const days = Array.from(cells, ([, date, level, count]) => ({
    date,
    level: Number(level),
    count: count === 'No' ? 0 : Number(count.replaceAll(',', '')),
  })).sort((a, b) => a.date.localeCompare(b.date));
  const sequential = days.slice(1).every((day, i) => Date.parse(day.date) - Date.parse(days[i].date) === MS_PER_DAY);
  if (days.length < 365 || days.length > 371 || !sequential) {
    throw new Error('El calendario público tiene días ausentes o repetidos. Se conservan las imágenes anteriores.');
  }
  return days;
}

function graphWeeks(days) {
  const levels = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];
  const weeks = [];
  for (const { date, level, count } of days) {
    const weekday = new Date(date).getUTCDay();
    if (weeks.length === 0 || weekday === 0) weeks.push({ contributionDays: [] });
    weeks.at(-1).contributionDays.push({
      date, weekday, contributionCount: count, contributionLevel: levels[level],
    });
  }
  return weeks;
}

async function snakes(days) {
  const weeks = graphWeeks(days);
  const originalFetch = globalThis.fetch;
  // Platane accepts GitHub's GraphQL shape. Feed it the public calendar already read for the cover.
  globalThis.fetch = async (url) => {
    if (url !== `${API}/graphql`) throw new Error('Petición inesperada del generador de la serpiente');
    return Response.json({ data: { user: { contributionsCollection: { contributionCalendar: { weeks } } } } });
  };
  try {
    return await generateSnakeAnimation(
      { platform: 'github', username: USER, githubToken: '' },
      Object.values(PALETTES).map(({ empty, snake, cells }) => ({
        format: 'svg',
        drawOptions: {
          colorEmpty: empty,
          colorSnake: snake,
          colorDots: Object.fromEntries(cells.map((color, i) => [i + 1, color])),
          colorDotBorder: '#00000000',
          sizeCell: 16,
          sizeDot: 12,
          sizeDotBorderRadius: 2,
        },
        animationOptions: { stepDurationMs: 115, frameByStep: 1 },
      })),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function update() {
  const [user, totalStars, days] = await Promise.all([api(`/users/${USER}`), ownedStars(), publicCalendar()]);
  const profile = {
    login: USER,
    name: 'David López',
    headline: 'OPEN SOURCE DEVELOPER',
    joinedYear: Number(user.created_at.slice(0, 4)),
    followers: user.followers,
    totalStars,
    contributions: { days, total: days.reduce((sum, day) => sum + day.count, 0) },
  };
  const missionName = 'Horizon ' + roman(missionNumbers(profile).years);
  const snakeImages = await snakes(days);
  const outputs = new Map();
  Object.keys(PALETTES).forEach((theme, index) => {
    const telemetry = telemetrySvg(profile, theme, { missionName })
      .replace(/<text[^>]+>SPECTRAL COMPOSITION<\/text>/, '')
      .replace(/<g class="seg"[^>]*>[\s\S]*?<\/g>/g, '');
    const snake = snakeImages[index]?.replace(
      '</style>',
      '@media(prefers-reduced-motion:reduce){*{animation:none!important}}</style>',
    );
    if (!snake?.startsWith('<svg') || !snake.includes('prefers-reduced-motion')) {
      throw new Error(`No se pudo generar la serpiente ${theme}`);
    }
    outputs.set(`singularity-hero-${theme}.svg`, heroSvg(profile, theme, { missionName }));
    outputs.set(`singularity-telemetry-${theme}.svg`, telemetry);
    outputs.set(`singularity-end-${theme}.svg`, transmissionEndSvg(profile, theme, { signoff: 'See you on the other side' }));
    outputs.set(`github-snake-${theme}.svg`, snake);
  });
  for (const [file, svg] of outputs) {
    await writeFile(new URL(file, ASSETS), svg, 'utf8');
  }
  console.log(`Actualizados ${outputs.size} SVG con ${profile.contributions.total} contribuciones hasta ${days.at(-1).date}.`);
}

try {
  await update();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
