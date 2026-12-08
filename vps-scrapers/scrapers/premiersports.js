'use strict';

const puppeteer = require('puppeteer');
const { linesFromText, dateKeyFromHeading, londonTimeToUtc } = require('./tv_guide_parser');

const BASE_URL = 'https://www.premiersports.com';
// Use the actual fixture schedule, not the channel TV guide. TV-guide slots
// begin before kick-off and were being mistaken for match start times.
const PAGE_URLS = [
  `${BASE_URL}/gb/upcoming-fixtures`
];
const DEFAULT_TIMEOUT = 45000;
let browser;

function log(message) {
  console.log(`[${new Date().toISOString()}] [PREMIERSPORTS-VPS] ${message}`);
}

async function getBrowser() {
  if (browser?.isConnected()) return browser;
  browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });
  return browser;
}

async function fetchPageText() {
  const instance = await getBrowser();
  let lastError;
  for (const url of PAGE_URLS) {
    const page = await instance.newPage();
    try {
      await page.setViewport({ width: 1365, height: 900 });
      await page.goto(url, { waitUntil: 'networkidle2', timeout: DEFAULT_TIMEOUT });
      await page.waitForSelector('body', { timeout: 10000 });
      const text = await page.evaluate(() => document.body.innerText);
      if (text.length > 500 && /premier sports|ps one|fixtures/i.test(text)) return { text, url };
    } catch (error) {
      lastError = error;
    } finally {
      await page.close();
    }
  }
  throw lastError || new Error('Premier Sports upcoming fixtures page did not return usable content');
}

const FOOTBALL_COMPETITION_PATTERN = /\b(?:LALIGA|LA\s+LIGA|LALIGA HYPERMOTION|PREMIER SPORTS CUP|SCOTTISH PREMIERSHIP|SCOTTISH CUP|SPFL|COPPA ITALIA|COPA DEL REY|ARGENTINE PRIMERA|GERMAN CUP|BRASILEIRO(?: SERIE A)?|INTERNATIONAL FOOTBALL)\b/i;

function isFixtureTeamName(value) {
  const name = String(value || '').trim();
  return name.length >= 2
    && name.length <= 70
    && !/\b(?:live|fixtures|results|watch|subscribe|sign in|on now)\b/i.test(name)
    && !/\d{1,2}[:.]\d{2}/.test(name)
    && !dateKeyFromHeading(name);
}

function parseUpcomingFixtures(text, options = {}) {
  const lines = linesFromText(text);
  const requestedDate = String(options.date || '').slice(0, 10);
  const fixtures = [];
  let dateKey = requestedDate || null;

  for (let index = 0; index < lines.length; index += 1) {
    const headingDate = dateKeyFromHeading(lines[index]);
    if (headingDate) {
      dateKey = headingDate;
      continue;
    }

    if (!dateKey || !/^(?:[01]?\d|2[0-3])[:.]\d{2}(?:\s*(?:am|pm))?$/i.test(lines[index] || '')) continue;
    if (requestedDate && dateKey !== requestedDate) continue;

    const competition = lines[index - 2] || '';
    const homeTeam = lines[index - 1] || '';
    const awayTeam = lines[index + 1] || '';
    if (!FOOTBALL_COMPETITION_PATTERN.test(competition)) continue;
    if (!isFixtureTeamName(homeTeam) || !isFixtureTeamName(awayTeam)) continue;

    const kickoffUtc = londonTimeToUtc(dateKey, lines[index]);
    if (!kickoffUtc) continue;
    fixtures.push({
      homeTeam,
      awayTeam,
      kickoffUtc,
      competition,
      channels: ['Premier Sports 1'],
      programmeType: 'live'
    });
  }
  return fixtures;
}

async function scrape(params = {}) {
  log('Fetching official Premier Sports listings');
  const { text, url } = await fetchPageText();
  let fixtures = parseUpcomingFixtures(text, { date: params.date });
  if (params.teamName) {
    const needle = params.teamName.toLowerCase();
    fixtures = fixtures.filter((fixture) => `${fixture.homeTeam} ${fixture.awayTeam}`.toLowerCase().includes(needle));
  }
  log(`Found ${fixtures.length} explicitly live football fixtures`);
  return { fixtures, source: 'premiersports', _meta: { pageUrl: url } };
}

async function healthCheck() {
  const started = Date.now();
  try {
    const { text, url } = await fetchPageText();
    const fixtures = parseUpcomingFixtures(text);
    return {
      ok: text.length > 500,
      latencyMs: Date.now() - started,
      fixtures: fixtures.length,
      title: 'Official Premier Sports fixture schedule',
      url
    };
  } catch (error) {
    return { ok: false, latencyMs: Date.now() - started, error: error.message };
  }
}

module.exports = { scrape, healthCheck, fetchPageText, parseUpcomingFixtures, PAGE_URLS, BASE_URL };
