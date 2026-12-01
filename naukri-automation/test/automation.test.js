import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadAutomationContext } from '../src/config.js';
import { evaluateJobMatch, parseExperienceRange } from '../src/matcher.js';
import { buildNaukriSearchUrl } from '../src/naukri.js';
import { pickMatchingOption, resolveScreeningAnswer } from '../src/screening.js';
import { ApplicationLog, LearnedAnswersStore, normalizeJobUrl } from '../src/storage.js';
import {
  TelegramNotifier,
  escapeHtml,
  formatAppliedMessage,
  formatExternalJobMessage,
  formatRunSummary,
  upsertEnvVar,
} from '../src/telegram.js';

test('loadAutomationContext loads Resume JSON and applies overrides', () => {
  const { config, profile } = loadAutomationContext();
  assert.equal(profile.resolved.fullName, 'Deepika');
  assert.equal(profile.resolved.totalExperienceYears, 5);
  assert.equal(profile.resolved.currentCtcLpa, 13);
  assert.equal(profile.resolved.expectedCtcLpa, 20);
  assert.equal(profile.resolved.noticePeriodDays, 0);
  assert.equal(fs.existsSync(config.resumePath), true);
});

test('parseExperienceRange handles standard Naukri experience strings', () => {
  assert.deepEqual(parseExperienceRange('3-7 Yrs'), { min: 3, max: 7 });
  assert.deepEqual(parseExperienceRange('5+ Years'), { min: 5, max: 10 });
  assert.equal(parseExperienceRange('Not disclosed'), null);
});

test('evaluateJobMatch accepts matching full-stack/frontend jobs and rejects unrelated ones', () => {
  const { config, profile } = loadAutomationContext();

  const goodJob = {
    title: 'Senior Frontend Developer (React.js / Next.js)',
    company: 'Example Tech',
    location: 'Noida',
    experience: '4-7 Yrs',
    snippet: 'Looking for React, Next.js, TypeScript and Node.js experience',
    tags: ['React.js', 'TypeScript'],
  };
  const goodResult = evaluateJobMatch(goodJob, config, profile);
  assert.equal(goodResult.matched, true);
  assert.ok(goodResult.score > 30);

  const wrongTechJob = {
    title: 'Java Spring Boot Developer',
    company: 'Legacy Corp',
    location: 'Noida',
    experience: '4-7 Yrs',
    snippet: 'Java, Hibernate, Microservices',
  };
  assert.equal(evaluateJobMatch(wrongTechJob, config, profile).matched, false);

  const juniorJob = {
    title: 'React Frontend Intern',
    company: 'Startup',
    location: 'Delhi',
    experience: '0-1 Yrs',
  };
  assert.equal(evaluateJobMatch(juniorJob, config, profile).matched, false);
});

test('resolveScreeningAnswer resolves CTC, notice period, skills, and relocation accurately', () => {
  const { profile } = loadAutomationContext();

  const noticeDays = resolveScreeningAnswer('What is your notice period in days?', profile, { inputType: 'number' });
  assert.equal(noticeDays.matched, true);
  assert.equal(noticeDays.answer, '0');

  const noticeDropdown = resolveScreeningAnswer('Notice Period', profile, {
    options: ['Immediate', '15 Days', '30 Days', '60 Days'],
  });
  assert.equal(noticeDropdown.answer, 'Immediate');

  const currentCtc = resolveScreeningAnswer('What is your current CTC in LPA?', profile);
  assert.equal(currentCtc.answer, '13');

  const expectedCtcRupees = resolveScreeningAnswer('Enter expected annual salary in Rupees', profile);
  assert.equal(expectedCtcRupees.answer, '2000000');

  const reactYears = resolveScreeningAnswer('How many years of experience do you have in React.js?', profile);
  assert.equal(reactYears.answer, '5');

  const nodeYears = resolveScreeningAnswer('How many years of experience in Node.js?', profile);
  assert.equal(nodeYears.answer, '3');

  const relocate = resolveScreeningAnswer('Are you willing to relocate to Gurugram?', profile);
  assert.equal(relocate.answer, 'Yes');

  const unknown = resolveScreeningAnswer('What is your favorite book?', profile);
  assert.equal(unknown.matched, false);
});

test('pickMatchingOption matches exact and partial labels case-insensitively', () => {
  assert.equal(pickMatchingOption(['Yes', 'No'], ['yes']), 'Yes');
  assert.equal(pickMatchingOption(['0-15 Days', '30 Days'], ['0-15 days']), '0-15 Days');
  assert.equal(pickMatchingOption(['Apple', 'Banana'], ['Orange']), null);
});

test('buildNaukriSearchUrl creates clean Naukri search URLs', () => {
  const url = buildNaukriSearchUrl({
    role: 'Node.js Developer',
    location: 'Delhi / NCR',
    experienceYears: 5,
    freshnessDays: 7,
  });
  assert.equal(
    url,
    'https://www.naukri.com/nodejs-developer-jobs-in-delhi-ncr?experience=5&jobAge=7',
  );
});

test('ApplicationLog deduplicates live runs while allowing repeat dry-runs and writes CSV', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naukri-log-'));
  try {
    const jsonPath = path.join(tmpDir, 'applied.json');
    const csvPath = path.join(tmpDir, 'applied.csv');
    const log = new ApplicationLog(jsonPath, csvPath);

    const job = {
      jobId: '123456',
      title: 'Frontend Developer, React',
      company: 'Acme "Tech"',
      location: 'Noida',
      experience: '3-6 Yrs',
      url: 'https://www.naukri.com/job-listings-frontend-123456?src=jobsearchDesk',
    };

    assert.equal(normalizeJobUrl(job.url), 'https://www.naukri.com/job-listings-frontend-123456');

    log.record({ ...job, status: 'DRY_RUN', reason: 'Test match' });
    assert.equal(log.hasProcessed(job, { includeDryRuns: false }), false);
    assert.equal(log.hasProcessed(job, { includeDryRuns: true }), true);

    log.record({ ...job, status: 'APPLIED', reason: 'Submitted' });
    const reloaded = new ApplicationLog(jsonPath, csvPath);
    assert.equal(reloaded.hasProcessed({ url: 'https://www.naukri.com/job-listings-frontend-123456' }), true);
    assert.equal(fs.existsSync(csvPath), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Telegram formatting escapes HTML and includes applied & external job details', () => {
  assert.equal(escapeHtml('React & <Next.js>'), 'React &amp; &lt;Next.js&gt;');

  const job = {
    title: 'Senior Frontend <React> Dev',
    company: 'A&B Tech',
    location: 'Noida',
    experience: '4-6 Yrs',
    url: 'https://www.naukri.com/job-listings-123',
  };

  const appliedMsg = formatAppliedMessage(job, 'Submitted');
  assert.match(appliedMsg, /Applied on Naukri/);
  assert.match(appliedMsg, /Senior Frontend &lt;React&gt; Dev/);
  assert.match(appliedMsg, /A&amp;B Tech/);
  assert.match(appliedMsg, /Open Naukri Listing/);

  const extMsg = formatExternalJobMessage(job, 'https://careers.abtech.example/apply');
  assert.match(extMsg, /Company Career Site Apply/);
  assert.match(extMsg, /Open Company Career Page/);
  assert.match(extMsg, /https:\/\/careers\.abtech\.example\/apply/);
  assert.doesNotMatch(extMsg, /naukri\.com\/job-listings-123/);

  const summary = formatRunSummary({
    mode: 'apply',
    evaluated: 12,
    applied: 1,
    dryRunMatched: 0,
    appliedJobs: [job],
    externalJobs: [{ ...job, companyUrl: 'https://careers.abtech.example/apply' }],
    skippedAlreadyApplied: 2,
    failedQuestions: 0,
    errors: 0,
  });
  assert.match(summary, /Applied on Naukri: <b>1<\/b>/);
  assert.match(summary, /Company site \(manual apply\): <b>1<\/b>/);
  assert.match(summary, /Company Career Site Jobs to Apply:/);
  assert.match(summary, /https:\/\/careers\.abtech\.example\/apply/);
});

test('TelegramNotifier auto-discovers chatId, persists to .env, and sends messages', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naukri-tg-'));
  try {
    const envPath = path.join(tmpDir, '.env');
    fs.writeFileSync(envPath, 'TELEGRAM_BOT_TOKEN=fake-token\nTELEGRAM_CHAT_ID=\n', 'utf8');

    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/getUpdates')) {
        return {
          json: async () => ({
            ok: true,
            result: [{ message: { chat: { id: 987654321, first_name: 'Deepika' } } }],
          }),
        };
      }
      if (url.endsWith('/sendMessage')) {
        return { json: async () => ({ ok: true, result: { message_id: 42 } }) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const notifier = new TelegramNotifier(
      { enabled: true, botToken: 'fake-token', chatId: '', envPath },
      mockFetch,
    );

    const res = await notifier.notifyApplied(
      { title: 'Frontend Dev', company: 'TestCo', location: 'Noida', experience: '5 Yrs', url: 'https://naukri.com/1' },
      'Application submitted',
    );

    assert.equal(res.ok, true);
    assert.equal(notifier.chatId, '987654321');
    assert.equal(calls.length, 2);

    const updatedEnv = fs.readFileSync(envPath, 'utf8');
    assert.match(updatedEnv, /TELEGRAM_CHAT_ID=987654321/);

    upsertEnvVar(envPath, 'TELEGRAM_CHAT_ID', '111222333');
    assert.match(fs.readFileSync(envPath, 'utf8'), /TELEGRAM_CHAT_ID=111222333/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveScreeningAnswer dynamically resolves HTML, CSS, Redux, REST APIs, employment, and learned answers', () => {
  const { profile } = loadAutomationContext();

  assert.equal(resolveScreeningAnswer('How many years of experience do you have in HTML?', profile).answer, '5');
  assert.equal(resolveScreeningAnswer('How many years of experience do you have in CSS3?', profile).answer, '5');
  assert.equal(resolveScreeningAnswer('Years of experience in Redux Toolkit?', profile).answer, '5');
  assert.equal(resolveScreeningAnswer('How many years experience in RESTful APIs?', profile).answer, '3');
  assert.equal(resolveScreeningAnswer('How many years of experience do you have in Fullstack Development?', profile).answer, '5');
  assert.equal(resolveScreeningAnswer('How many years of experience do you have in Django?', profile).answer, '1');
  assert.equal(resolveScreeningAnswer('How many years of experience in NodeJS?', profile).answer, '3');
  assert.equal(resolveScreeningAnswer('How many years of experience in ReactJS?', profile).answer, '5');
  assert.equal(resolveScreeningAnswer('Do you have experience with Tailwind CSS?', profile).answer, 'Yes');
  assert.equal(resolveScreeningAnswer('What is your preferred work mode?', profile, { options: ['Remote', 'Hybrid'] }).answer, 'Hybrid');
  assert.equal(resolveScreeningAnswer('What employment type are you looking for?', profile).answer, 'Permanent');
  assert.equal(resolveScreeningAnswer('Is your expected CTC negotiable?', profile).answer, 'Yes');
  assert.equal(resolveScreeningAnswer('What is your full name?', profile).answer, 'Deepika');
  assert.equal(resolveScreeningAnswer('Are you comfortable commuting to Gurugram?', profile).answer, 'Yes');
  assert.equal(resolveScreeningAnswer('Do you have experience in Redis caching?', profile).answer, 'Yes');
  assert.equal(resolveScreeningAnswer('How many years of experience in React Native?', profile).answer, '0');
  assert.equal(resolveScreeningAnswer('Do you have experience in React Native?', profile).answer, 'No');
  assert.equal(resolveScreeningAnswer('Are you currently working?', profile).answer, 'No');
  assert.equal(resolveScreeningAnswer('What is your previous company?', profile).answer, 'NeoSoft Technology');
  assert.equal(resolveScreeningAnswer('What is your current designation?', profile).answer, 'Senior Software Engineer');
  assert.equal(resolveScreeningAnswer('Rate yourself in React out of 5', profile).answer, '4');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'naukri-learned-'));
  try {
    const storePath = path.join(tmpDir, 'learned.json');
    const store = new LearnedAnswersStore(storePath);
    store.set('What is your preferred shift?', 'Day Shift');

    const reloaded = new LearnedAnswersStore(storePath);
    const ans = resolveScreeningAnswer('What is your preferred shift', profile, { learnedStore: reloaded });
    assert.equal(ans.matched, true);
    assert.equal(ans.answer, 'Day Shift');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
