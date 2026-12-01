import fs from 'node:fs';
import path from 'node:path';

const CSV_HEADERS = [
  'timestamp',
  'jobId',
  'title',
  'company',
  'location',
  'experience',
  'status',
  'reason',
  'companyUrl',
  'url',
];

function csvEscape(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Normalize a Naukri job URL so query tracking params don't break deduplication.
 * @param {string} rawUrl
 * @returns {string}
 */
export function normalizeJobUrl(rawUrl) {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return String(rawUrl).split('?')[0].replace(/\/+$/, '');
  }
}

/**
 * Persistent application history store (JSON + CSV) with deduplication.
 */
export class ApplicationLog {
  /**
   * @param {string} jsonPath
   * @param {string} csvPath
   */
  constructor(jsonPath, csvPath) {
    this.jsonPath = jsonPath;
    this.csvPath = csvPath;
    this.records = [];
    this.seenIds = new Set();
    this.seenUrls = new Set();
    this.load();
  }

  load() {
    if (!fs.existsSync(this.jsonPath)) {
      this.records = [];
      return;
    }
    const raw = fs.readFileSync(this.jsonPath, 'utf8').trim();
    this.records = raw ? JSON.parse(raw) : [];
    for (const rec of this.records) {
      if (rec.jobId) this.seenIds.add(String(rec.jobId));
      if (rec.url) this.seenUrls.add(normalizeJobUrl(rec.url));
    }
  }

  /**
   * Check whether a job has already been processed (applied or skipped in live runs).
   * In dry-run mode, previous DRY_RUN entries do not block re-testing.
   * @param {{ jobId?: string, url?: string }} job
   * @param {{ includeDryRuns?: boolean }} [opts]
   * @returns {boolean}
   */
  hasProcessed(job, { includeDryRuns = false } = {}) {
    const normUrl = normalizeJobUrl(job.url);
    const idStr = job.jobId ? String(job.jobId) : '';
    return this.records.some((rec) => {
      if (!includeDryRuns && rec.status === 'DRY_RUN') return false;
      const matchesId = idStr && rec.jobId && String(rec.jobId) === idStr;
      const matchesUrl = normUrl && rec.url && normalizeJobUrl(rec.url) === normUrl;
      return Boolean(matchesId || matchesUrl);
    });
  }

  /**
   * Append an application outcome and persist JSON + CSV files.
   * @param {{ jobId?: string, title: string, company?: string, location?: string, experience?: string, status: string, reason?: string, url: string }} entry
   */
  record(entry) {
    const fullEntry = {
      timestamp: new Date().toISOString(),
      jobId: entry.jobId ?? '',
      title: entry.title ?? '',
      company: entry.company ?? '',
      location: entry.location ?? '',
      experience: entry.experience ?? '',
      status: entry.status,
      reason: entry.reason ?? '',
      companyUrl: entry.companyUrl ?? '',
      url: entry.url ?? '',
    };

    this.records.push(fullEntry);
    if (fullEntry.jobId) this.seenIds.add(String(fullEntry.jobId));
    if (fullEntry.url) this.seenUrls.add(normalizeJobUrl(fullEntry.url));

    fs.mkdirSync(path.dirname(this.jsonPath), { recursive: true });
    fs.writeFileSync(this.jsonPath, JSON.stringify(this.records, null, 2), 'utf8');

    fs.mkdirSync(path.dirname(this.csvPath), { recursive: true });
    const lines = [
      CSV_HEADERS.join(','),
      ...this.records.map((rec) => CSV_HEADERS.map((h) => csvEscape(rec[h])).join(',')),
    ];
    fs.writeFileSync(this.csvPath, `${lines.join('\n')}\n`, 'utf8');
    return fullEntry;
  }
}

/**
 * Normalize a screening question so minor punctuation/whitespace variations reuse learned answers.
 * @param {string} question
 * @returns {string}
 */
export function normalizeQuestionKey(question) {
  return String(question ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[?:.!]+$/, '');
}

/**
 * Persistent cache of user-provided answers for previously unseen screening questions.
 */
export class LearnedAnswersStore {
  /**
   * @param {string} filePath
   */
  constructor(filePath) {
    this.filePath = filePath;
    this.answers = {};
    this.load();
  }

  load() {
    if (!this.filePath || !fs.existsSync(this.filePath)) {
      this.answers = {};
      return;
    }
    const raw = fs.readFileSync(this.filePath, 'utf8').trim();
    this.answers = raw ? JSON.parse(raw) : {};
  }

  /**
   * Look up a saved answer for a screening question.
   * @param {string} question
   * @returns {string | null}
   */
  get(question) {
    const key = normalizeQuestionKey(question);
    return key && this.answers[key] !== undefined ? String(this.answers[key]) : null;
  }

  /**
   * Persist a user-provided answer for future applications.
   * @param {string} question
   * @param {string} answer
   */
  set(question, answer) {
    const key = normalizeQuestionKey(question);
    if (!key) return;
    this.answers[key] = String(answer);
    if (this.filePath) {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.answers, null, 2), 'utf8');
    }
  }
}
