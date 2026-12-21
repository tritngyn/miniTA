#!/usr/bin/env node
/**
 * Functional checks for the P2 flows. Each case starts from a fresh page load, so the
 * in-memory fixture is reset and the result is reproducible.
 *
 * Output: miniTA-screen-images/redesigned/docs/flow-run.json
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { jobs as fixtureJobs, magicLinkState } from '../src/data/fixtures.ts';
import { dashboardFixture } from '../src/api/mockDashboard.ts';
import { summarizeDashboard } from '../src/data/dashboardMetrics.ts';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const viteBin = [
  path.join(appRoot, 'node_modules', 'vite', 'bin', 'vite.js'),
  path.resolve(appRoot, '..', 'node_modules', 'vite', 'bin', 'vite.js'),
].find(existsSync);
if (!viteBin) throw new Error('Could not locate the installed Vite executable.');
const manifest = JSON.parse(await fs.readFile(path.join(appRoot, 'screen-manifest.json'), 'utf8'));
const imagesRoot = path.resolve(appRoot, manifest.imagesRoot);
const previewPort = process.env.FLOW_PREVIEW_PORT || '4173';
const baseUrl = `http://localhost:${previewPort}`;

const results = [];
let realApiServer = null;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function check(name, fn) {
  const filter = process.env.FLOW_FILTER?.trim().toLowerCase();
  if (filter && !name.toLowerCase().includes(filter)) return;
  try {
    await fn();
    record(name, true);
  } catch (error) {
    record(name, false, String(error?.stack ?? error).split('\n').slice(0, 4).join(' ').slice(0, 320));
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitForServer(url) {
  const startedAt = Date.now();
  for (;;) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      /* wait */
    }
    if (Date.now() - startedAt > 30000) throw new Error(`Server did not start at ${url}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

// 72-hour boundary is pure fixture logic and can be checked without a browser.
const link = { applicationId: 'test', token: 't', issuedAt: '2025-11-19T10:00:00.000Z', expiresAt: '2025-11-22T10:00:00.000Z' };
await check('magic link: valid 1ms before 72h, expired exactly at 72h', async () => {
  assert(magicLinkState(link, '2025-11-22T09:59:59.999Z') === 'valid', 'expected valid just before expiry');
  assert(magicLinkState(link, '2025-11-22T10:00:00.000Z') === 'expired', 'expected expired at the boundary');
  assert(magicLinkState(link, '2025-11-22T10:00:00.001Z') === 'expired', 'expected expired after the boundary');
});

await check('product dashboard: aggregate once per ID, use exact score boundaries and derive conversion from cohort history', async () => {
  const completed = dashboardFixture.applications.find(({ id }) => id === 'D2');
  const metrics = summarizeDashboard({
    ...dashboardFixture,
    applications: [...dashboardFixture.applications, { ...completed, history: [...completed.history, completed.history[0]] }],
  }, 'all');
  assert(metrics.total === 6, 'duplicate application IDs must count once');
  assert(Object.values(metrics.counts).join(',') === '3,1,1,1,0', 'current status counts must be separate from history');
  assert(metrics.funnel.map(({ reached }) => reached).join(',') === '5,3,2,1', 'expected stage reach 5 → 3 → 2 → 1');
  assert(metrics.funnel.slice(1).map(({ conversion }) => conversion).join(',') === [3 / 5, 2 / 3, 1 / 2].join(','),
    'expected rates of 60%, 66.7% and 50% for the same submission cohort');

  const applications = [0, 24.99, 25, 49.99, 50, 74.99, 75, 100].map((matchScore, index) => ({
    ...completed, id: `boundary-${index}`, matchScore, history: [],
  }));
  const buckets = summarizeDashboard({
    ...dashboardFixture,
    applications: [
      ...applications,
      { ...completed, id: 'unscored-pending', matchState: 'Pending', matchScore: null },
      { ...completed, id: 'unscored-failed', matchState: 'Failed', matchScore: null },
    ],
  }, 'all');
  assert(buckets.scoreBuckets.map(({ count }) => count).join(',') === '2,2,2,2', 'boundary scores must enter exactly one range');
  assert(buckets.pending === 1 && buckets.failed === 1, 'Pending and Failed must be separate from scored applications');

  const old = dashboardFixture.applications.find(({ id }) => id === 'D6');
  const lateEvents = summarizeDashboard({
    ...dashboardFixture,
    applications: [...dashboardFixture.applications, { ...old, history: completed.history }],
  }, 'all');
  assert(lateEvents.funnel.map(({ reached }) => reached).join(',') === '5,3,2,1',
    'a recent history event must not include a submission from before the cohort in the numerator');
});

const server = spawn(
  process.execPath,
  [viteBin, 'preview', '--port', previewPort, '--strictPort'],
  { cwd: appRoot, stdio: 'ignore' },
);
let apiServer = null;
await waitForServer(baseUrl);

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(10000);
const consoleErrors = [];
page.on('pageerror', (error) => consoleErrors.push(String(error)));
page.on('console', (message) => {
  if (message.type() === 'error' && !message.text().includes('404')) consoleErrors.push(message.text());
});

async function open(route) {
  if (new URL(page.url()).origin === baseUrl) {
    await page.evaluate(() => localStorage.removeItem('minita:mock-jobs:v1'));
  }
  await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('html[data-app-ready="true"]');
}

async function checkRecruiterResend(realBaseUrl) {
  const applicationId = 'APP-EMAIL-TEST';
  const applicationPath = `/applicants/${applicationId}`;
  const apiPath = `${realBaseUrl}/api/applications/${applicationId}`;
  const deliveryPath = `${apiPath}/email-delivery`;
  const sessionCookie = 'synthetic-email-session';
  const csrfToken = 'synthetic-email-csrf';

  async function withApplicant(role, run, { initialStatus = 'Failed', freezeClock = false } = {}) {
    const applicantContext = await browser.newContext();
    const delivery = { status: initialStatus, reads: [], writes: [], conflict: false, readGate: undefined, postGate: undefined };
    try {
      await applicantContext.addCookies([{ name: 'minita_session', value: sessionCookie, url: realBaseUrl, httpOnly: true }]);
      const applicantPage = await applicantContext.newPage();
      applicantPage.setDefaultTimeout(10000);
      if (freezeClock) {
        const time = new Date('2026-12-18T12:00:00Z');
        await applicantPage.clock.install({ time });
        await applicantPage.clock.pauseAt(new Date(time.getTime() + 60_000));
      }
      await applicantPage.route('**/api/auth/session', (route) => route.fulfill({ json: {
        user: { id: 'email-test-user', name: 'Test Staff', email: 'staff@example.test', role }, csrfToken,
      } }));
      await applicantPage.route(apiPath, (route) => route.fulfill({ json: {
        id: applicationId, referenceCode: applicationId, fullName: 'Email Test Applicant',
        email: 'candidate@example.test', phone: '+1 202 555 0133', jobId: 'JOB-FE', jobTitle: 'Frontend Engineer',
        status: 'Shortlisted', submittedAt: '2026-12-01T10:00:00Z', matchState: 'Pending', matchScore: null,
        jobStatus: 'Published', answers: [], cv: { filename: 'synthetic.pdf', sizeBytes: 100, url: `${apiPath}/cv` },
        rubricId: 'test-rubric', calculatedAt: null, evidence: [],
        permissions: { canViewCv: true, canReadNotes: false, canAddNote: false, canSubmitScorecard: false, canUpdateStatus: false, allowedTransitions: [] },
      } }));
      await applicantPage.route(`${apiPath}/status-history`, (route) => route.fulfill({ json: { items: [] } }));
      await applicantPage.route(deliveryPath, async (route) => {
        delivery.reads.push(route.request());
        if (delivery.failNextRead) {
          delivery.failNextRead = false;
          return route.fulfill({ status: 503, json: { code: 'BUSY', message: 'Try again later.' } });
        }
        await delivery.readGate;
        await route.fulfill({ json: { emailDeliveryStatus: delivery.status } });
      });
      await applicantPage.route(`${deliveryPath}/resend`, async (route) => {
        delivery.writes.push(route.request());
        await delivery.postGate;
        if (delivery.conflict) {
          await route.fulfill({ status: 409, json: { code: 'EMAIL_RESEND_NOT_ALLOWED', message: 'Only failed emails can be queued again.' } });
          return;
        }
        delivery.status = 'Queued';
        await route.fulfill({ status: 202, json: { emailDeliveryStatus: 'Queued' } });
      });

      await applicantPage.goto(`${realBaseUrl}${applicationPath}`);
      await applicantPage.getByRole('heading', { name: 'Email Test Applicant' }).waitFor();
      const section = applicantPage.getByRole('region', { name: 'Email delivery' });
      const resend = applicantPage.getByRole('button', { name: 'Resend', exact: true });
      await run({ applicantPage, delivery, section, resend });
    } finally {
      await applicantContext.close();
    }
  }

  await check('recruiter resend: Failed → Queued → Sent after GET confirmation', () => withApplicant('Recruiter', async ({ applicantPage, delivery, section, resend }) => {
    await section.getByText('Failed', { exact: true }).waitFor();
    assert(await resend.isEnabled(), 'Resend should be enabled for Failed delivery');
    const postGate = Promise.withResolvers();
    delivery.postGate = postGate.promise;
    const postStarted = applicantPage.waitForRequest(`${deliveryPath}/resend`);
    const readsBeforeResend = delivery.reads.length;
    try {
      await resend.evaluate((button) => { button.click(); button.click(); });
      const post = await postStarted;
      const headers = await post.allHeaders();
      assert(post.method() === 'POST' && post.postData() === null, 'Resend must use POST with no body');
      assert(headers['x-csrf-token'] === csrfToken && headers.cookie?.includes(`minita_session=${sessionCookie}`), 'Resend must use the staff session and CSRF token');
      assert(await resend.isDisabled(), 'Resend must be locked during the POST');
    } finally {
      postGate.resolve();
    }
    await section.getByText('Queued', { exact: true }).waitFor();
    assert(await resend.isDisabled(), 'Queued deliveries cannot be resent');
    assert(delivery.reads.length === readsBeforeResend, 'Queued must appear from the 202 before the next GET');
    delivery.status = 'Sent';
    await applicantPage.clock.runFor(5000);
    await section.getByText('Sent', { exact: true }).waitFor();
    const readsAfterResend = delivery.reads.slice(readsBeforeResend);
    assert(readsAfterResend.length > 0 && readsAfterResend.every((request) => request.method() === 'GET'), 'Sent must be confirmed by a new GET after the POST');
    assert(delivery.writes.length === 1 && await resend.isDisabled(), 'Rapid clicks must queue only one email');
  }, { freezeClock: true }));

  await check('recruiter resend: 409 EMAIL_RESEND_NOT_ALLOWED reloads the delivery status', () => withApplicant('Recruiter', async ({ applicantPage, delivery, section, resend }) => {
    await section.getByText('Failed', { exact: true }).waitFor();
    delivery.conflict = true;
    delivery.status = 'Unknown';
    const readGate = Promise.withResolvers();
    delivery.readGate = readGate.promise;
    try {
      const reload = applicantPage.waitForRequest((request) => request.url() === deliveryPath && request.method() === 'GET');
      await resend.click();
      await reload;
      assert(await resend.isDisabled(), 'Resend must stay locked while the conflict is reconciled');
    } finally {
      readGate.resolve();
    }
    await section.getByText('Unknown', { exact: true }).waitFor();
    assert(await resend.isDisabled(), 'Resend must reflect the refreshed Unknown state');
    assert(delivery.reads.length >= 2 && delivery.writes.length === 1, 'The conflict must cause a GET without a second POST');
  }));

  await check('recruiter resend: Unknown polls until GET reports Sent', () => withApplicant('Recruiter', async ({ applicantPage, delivery, section, resend }) => {
    await section.getByText('Unknown', { exact: true }).waitFor();
    assert(await resend.isDisabled(), 'Unknown deliveries cannot be resent');
    const readsBeforePoll = delivery.reads.length;
    delivery.status = 'Sent';
    await applicantPage.clock.runFor(5000);
    await section.getByText('Sent', { exact: true }).waitFor();
    assert(delivery.reads.length === readsBeforePoll + 1, 'Polling must confirm Sent with a new GET');
    assert(await resend.isDisabled(), 'Sent deliveries cannot be resent');
    await applicantPage.clock.runFor(30_000);
    assert(delivery.reads.length === readsBeforePoll + 1 && delivery.writes.length === 0, 'Polling must stop at Sent without a POST');
  }, { initialStatus: 'Unknown', freezeClock: true }));

  await check('recruiter resend: persistent Unknown stops polling 30 seconds after first observation', () => withApplicant('Recruiter', async ({ applicantPage, delivery, section, resend }) => {
    const unknown = section.getByText('Unknown', { exact: true });
    const guidance = section.getByText('ask them to use tracking recovery', { exact: false });
    const refresh = section.getByRole('button', { name: 'Refresh status' });
    const refreshEnabled = refresh.and(applicantPage.locator(':enabled'));
    await unknown.waitFor();
    const initialReads = delivery.reads.length;

    // A failed poll must not extend the original deadline.
    delivery.failNextRead = true;
    for (let poll = 0; poll < 5; poll += 1) {
      const response = applicantPage.waitForResponse((reply) => reply.url() === deliveryPath && reply.request().method() === 'GET');
      await applicantPage.clock.runFor(5000);
      await response;
      await refreshEnabled.waitFor();
      if (poll === 0) {
        await section.getByRole('alert').waitFor();
        assert(await unknown.isVisible(), 'A failed GET must preserve Unknown');
      }
    }
    const readsBeforeDeadline = delivery.reads.length;
    assert(readsBeforeDeadline === initialReads + 5, 'Unknown should be checked every five seconds before the deadline');
    await applicantPage.clock.runFor(4999);
    assert(!await guidance.isVisible(), 'Recovery guidance should wait until the 30-second deadline');
    await applicantPage.clock.runFor(1);
    await guidance.waitFor();
    assert(await unknown.isVisible() && await refresh.isEnabled() && await resend.isDisabled(), 'Expired Unknown must keep Refresh status available and Resend disabled');

    await applicantPage.clock.runFor(30_000);
    assert(delivery.reads.length === readsBeforeDeadline, 'Automatic GETs must stop at the original deadline');
    const manualResponse = applicantPage.waitForResponse((reply) => reply.url() === deliveryPath && reply.request().method() === 'GET');
    await refresh.dispatchEvent('click');
    await manualResponse;
    await refreshEnabled.waitFor();
    await applicantPage.clock.runFor(5000);
    assert(delivery.reads.length === readsBeforeDeadline + 1 && delivery.writes.length === 0, 'Refresh status must allow one GET without restarting polling or sending a POST');
    assert(await guidance.isVisible() && await resend.isDisabled(), 'A manual Unknown response must keep recovery guidance and Resend disabled');
  }, { initialStatus: 'Unknown', freezeClock: true }));

  await check('recruiter resend: Queued survives a failed GET and resumes polling', () => withApplicant('Recruiter', async ({ applicantPage, delivery, section, resend }) => {
    const queued = section.getByText('Queued', { exact: true });
    await queued.waitFor();
    delivery.failNextRead = true;
    await applicantPage.clock.runFor(5000);
    await section.getByRole('alert').waitFor();
    assert(await queued.isVisible() && await resend.isDisabled(), 'Keep Queued during a transient error');
    delivery.status = 'Sent';
    await applicantPage.clock.runFor(5000);
    await section.getByText('Sent', { exact: true }).waitFor();
    assert(delivery.writes.length === 0 && await section.getByRole('alert').count() === 0, 'Recovery must only retry GET');
  }, { initialStatus: 'Queued', freezeClock: true }));

  await check('recruiter resend: Hiring Manager sees no delivery status or Resend button', () => withApplicant('HiringManager', async ({ applicantPage, delivery, section, resend }) => {
    await applicantPage.getByText('No status changes yet.').waitFor();
    assert(await section.count() === 0 && await resend.count() === 0, 'Hiring Manager must not see delivery status or Resend');
    assert(delivery.reads.length === 0 && delivery.writes.length === 0, 'Hiring Manager must not call the delivery API');
  }));
}

async function checkRealModeRoutes() {
  const realBaseUrl = 'http://127.0.0.1:4176';
  const trackingPath = `${realBaseUrl}/candidate/tracking`;
  const apiPath = `${realBaseUrl}/api/public/tracking/view`;
  const realServer = spawn(
    process.execPath,
    [viteBin, '--host', '127.0.0.1', '--port', '4176', '--strictPort'],
    { cwd: appRoot, stdio: 'ignore', env: { ...process.env, VITE_API_MODE: 'real' } },
  );
  const realContext = await browser.newContext();
  try {
    await waitForServer(realBaseUrl);
    await checkRecruiterResend(realBaseUrl);
    const trackingPage = await realContext.newPage();
    const requests = [];
    let reply;
    const trackingFixture = (referenceCode, officialStatus) => ({
      referenceCode, officialStatus, fullName: 'Candidate Fixture', email: 'candidate@example.test',
      phone: '0900000000', submittedAt: '2026-12-01T00:00:00Z', linkExpiresAt: '2026-12-04T00:00:00Z',
      job: { title: 'Platform Engineer', department: 'Engineering', location: 'Remote',
        employmentType: 'Full-time', description: 'Build developer tools.', status: 'Published' },
      cv: { filename: 'cv.pdf', sizeBytes: 100 }, answers: [],
    });
    await trackingPage.route('**/api/auth/session', (route) => route.fulfill({
      status: 401, json: { code: 'UNAUTHORIZED', message: 'No staff session.' },
    }));
    await trackingPage.route(apiPath, async (route) => {
      const request = route.request();
      requests.push({ url: request.url(), method: request.method(), body: request.postDataJSON() });
      await reply(route);
    });

    await check('candidate tracking: fragment token POST shows loading and real response fields without staff login', async () => {
      const token = 'synthetic tracking+fixture';
      let releaseResponse;
      const pendingResponse = new Promise((resolve) => {
        releaseResponse = resolve;
      });
      reply = async (route) => {
        await pendingResponse;
        await route.fulfill({ json: trackingFixture('APP-TRACKING-TEST', 'Shortlisted') });
      };
      try {
        await trackingPage.goto(`${trackingPath}#token=${encodeURIComponent(token)}`, { waitUntil: 'domcontentloaded' });
        await trackingPage.getByRole('status').filter({ hasText: 'Loading application profile' }).waitFor();
      } finally {
        releaseResponse();
      }
      await trackingPage.getByText('APP-TRACKING-TEST', { exact: true }).first().waitFor();
      await trackingPage.getByText('Shortlisted', { exact: true }).first().waitFor();
      assert(requests.length > 0 && requests.every((request) => request.url === apiPath && request.method === 'POST' && JSON.stringify(request.body) === JSON.stringify({ token })), 'tracking must send the fragment token only in a JSON POST');
      assert(new URL(trackingPage.url()).search === '', 'tracking must keep the token out of the query string');
      assert(await trackingPage.evaluate((value) => !Object.entries(localStorage).flat().some((entry) => entry.includes(value)), token), 'tracking must keep the token out of localStorage');
    });

    await check('candidate tracking: missing fragment token shows email guidance without calling the API', async () => {
      const previousCalls = requests.length;
      await trackingPage.goto(trackingPath, { waitUntil: 'networkidle' });
      await trackingPage.getByText('Open the tracking link from your email', { exact: true }).waitFor();
      assert(requests.length === previousCalls, 'tracking should not send a request without a token');
      assert(await trackingPage.getByRole('heading', { name: 'Official status' }).count() === 0, 'missing tokens should not display a fixture or previous status');
    });

    for (const [status, code, heading] of [
      [404, 'INVALID_TRACKING_LINK', 'This status link is not valid'],
      [410, 'TRACKING_LINK_EXPIRED', 'This status link has expired'],
    ]) {
      await check(`candidate tracking: HTTP ${status} displays the matching SCR-16 message`, async () => {
        reply = (route) => route.fulfill({ status, json: { code, message: heading } });
        await trackingPage.goto(`${trackingPath}#token=synthetic-${status}`);
        await trackingPage.getByRole('heading', { name: heading, exact: true }).waitFor();
        await trackingPage.getByRole('button', { name: status === 410 ? 'Send a new tracking link' : 'Send tracking links', exact: true }).waitFor();
        assert(await trackingPage.getByLabel('Email address you applied with').count() === (status === 404 ? 1 : 0), 'only a verified expired link can be sent without entering an email');
        assert(await trackingPage.getByRole('heading', { name: 'Official status' }).count() === 0, 'unavailable links should not display a fixture or previous status');
      });
    }

    await check('candidate tracking: network failure has its own message and a retry', async () => {
      reply = (route) => route.abort('failed');
      await trackingPage.goto(`${trackingPath}#token=synthetic-network`);
      await trackingPage.getByRole('alert').filter({ hasText: 'Check your internet connection and try again.' }).waitFor();
      reply = (route) => route.fulfill({ json: trackingFixture('APP-TRACKING-RETRY', 'Applied') });
      await trackingPage.getByRole('button', { name: 'Try again' }).click();
      await trackingPage.getByText('APP-TRACKING-RETRY', { exact: true }).first().waitFor();
    });

    const requestPath = `${realBaseUrl}/api/public/tracking/recovery/send`;
    await check('candidate recovery: matched and unmatched email requests have the same confirmation', async () => {
      const payloads = [];
      const respond = async (route) => {
        payloads.push(route.request().postDataJSON());
        await route.fulfill({ status: 202, json: { message: 'Request accepted' } });
      };
      await trackingPage.route(requestPath, respond);
      try {
        const notices = [];
        for (const email of ['matches@example.test', 'different@example.test']) {
          await trackingPage.goto(trackingPath);
          await trackingPage.getByRole('link', { name: 'Find your applications' }).click();
          await trackingPage.getByLabel('Email address you applied with').fill(email);
          await trackingPage.getByRole('button', { name: 'Send tracking links', exact: true }).click();
          const notice = trackingPage.getByRole('status').filter({ hasText: 'Check your email' });
          await notice.waitFor();
          notices.push(await notice.innerText());
          assert(await trackingPage.getByLabel(/reference code|verification code/i).count() === 0, 'recovery should only require access to the inbox');
        }
        assert(notices[0] === notices[1] && notices[0].includes('If a matching application is found'), 'confirmation must be identical for both cases');
        assert(JSON.stringify(payloads) === JSON.stringify([{ email: 'matches@example.test' }, { email: 'different@example.test' }]), 'the request must send only the email field');
      } finally {
        await trackingPage.unroute(requestPath, respond);
      }
    });

    await check('candidate recovery: expired link can be sent in one click with retry on network failure', async () => {
      const payloads = [];
      const respond = async (route) => {
        payloads.push(route.request().postDataJSON());
        if (payloads.length === 1) await route.abort('failed');
        else await route.fulfill({ status: 202, json: { message: 'Request accepted' } });
      };
      await trackingPage.route(requestPath, respond);
      try {
        reply = (route) => route.fulfill({ status: 410, json: { code: 'TRACKING_LINK_EXPIRED', message: 'This status link has expired' } });
        await trackingPage.goto(`${trackingPath}#token=synthetic-expired`);
        const send = trackingPage.getByRole('button', { name: 'Send a new tracking link' });
        await send.click();
        await trackingPage.getByRole('alert').filter({ hasText: 'Could not request tracking links' }).waitFor();
        await send.click();
        await trackingPage.getByRole('status').filter({ hasText: 'Check your email' }).waitFor();
        assert(payloads.length === 2 && payloads.every((body) => JSON.stringify(body) === JSON.stringify({ token: 'synthetic-expired' })), 'the request must send only the expired token in JSON');
        await trackingPage.getByRole('link', { name: 'Find all applications by email' }).click();
        await trackingPage.getByLabel('Email address you applied with').waitFor();
      } finally {
        await trackingPage.unroute(requestPath, respond);
      }
    });

    await check('product dashboard: real mode shows API failures without requesting fixture metrics', async () => {
      const dashboardPage = await realContext.newPage();
      const requests = [];
      await dashboardPage.route((url) => url.pathname.startsWith('/api/'), async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        requests.push(pathname);
        if (pathname === '/api/auth/session') {
          await route.fulfill({ json: {
            user: { id: 'dashboard-recruiter', name: 'Dashboard Recruiter', email: 'dashboard@example.test', role: 'Recruiter' },
            csrfToken: 'synthetic-session',
          } });
        } else {
          await route.fulfill({ status: 503, json: { code: 'UNAVAILABLE', message: 'Unexpected API request.' } });
        }
      });
      try {
        await dashboardPage.goto(`${realBaseUrl}/dashboard`, { waitUntil: 'commit' });
        await dashboardPage.getByRole('alert').filter({ hasText: 'Dashboard data could not be loaded' }).waitFor({ timeout: 20000 });
        assert(await dashboardPage.getByRole('table').count() === 0, 'real mode must not render mock metrics');
        assert(requests.includes('/api/dashboard') && requests.every((path) => path === '/api/auth/session' || path === '/api/dashboard'), 'real dashboard must request live metrics');
      } finally {
        await dashboardPage.close();
      }
    });
  } finally {
    await realContext.close();
    realServer.kill();
  }
}

async function fillByLabel(label, value) {
  await page.getByLabel(label, { exact: false }).first().fill(value);
}

async function selectMuiOption(targetPage, label, value, optionName) {
  const indexByLabel = { Job: 0, 'Application status': 1, 'Sort by': 2, 'Rows per page': 3 };
  const combo = targetPage.locator('[role="combobox"]').nth(indexByLabel[label]);
  await combo.click();
  const option = optionName ?? value;
  await targetPage.getByText(option, { exact: true }).last().click();
}

async function productLogin(email = 'maya.chen@example.com', password = 'secret-demo') {
  await open('/login');
  await fillByLabel('Work email', email);
  await fillByLabel('Password', password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/dashboard' || url.pathname === '/applicants');
}

/** Client-side navigation that keeps the in-memory demo store. */
async function spaGo(route) {
  await page.evaluate((target) => {
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, route);
  await page.waitForTimeout(200);
}

async function setApplicantMockHooks(targetPage, { delay = 0, queryDelays = {}, failures = {}, calls = {}, empty = false } = {}) {
  await targetPage.evaluate(({ nextDelay, nextQueryDelays, nextFailures, nextCalls, nextEmpty }) => {
    Object.assign(window, {
      __MINITA_APPLICANT_MOCK_DELAY_MS__: nextDelay,
      __MINITA_APPLICANT_MOCK_QUERY_DELAYS_MS__: nextQueryDelays,
      __MINITA_APPLICANT_MOCK_FAILURES__: nextFailures,
      __MINITA_APPLICANT_MOCK_CALLS__: nextCalls,
      __MINITA_APPLICANT_MOCK_EMPTY__: nextEmpty,
    });
  }, { nextDelay: delay, nextQueryDelays: queryDelays, nextFailures: failures, nextCalls: calls, nextEmpty: empty });
}

const productApplicationPath = '/public/jobs/software-engineer-frontend/apply';
const syntheticPdf = Buffer.from('%PDF-1.4\nSynthetic CV used only by browser flow tests.');

async function fillProductApplication(targetPage, overrides = {}) {
  await targetPage.locator('#application-full-name').fill(overrides.fullName ?? 'Candidate Example');
  await targetPage.locator('#application-email').fill(overrides.email ?? 'candidate.apply@example.com');
  await targetPage.locator('#application-phone').fill(overrides.phone ?? '+1 202 555 0134');
  const answers = targetPage.locator('textarea[id^="application-answer-"]');
  for (let index = 0; index < await answers.count(); index += 1) {
    await answers.nth(index).fill(`Synthetic answer ${index + 1} for this application.`);
  }
  await targetPage.setInputFiles('#application-cv', {
    name: 'synthetic-cv.pdf', mimeType: 'application/pdf', buffer: syntheticPdf,
  });
  await targetPage.getByRole('checkbox', { name: /I consent to my data/ }).check();
}

async function setApplicationMockHooks(targetPage, { delay = 0, errors = {}, calls = {} } = {}) {
  await targetPage.evaluate(({ nextDelay, nextErrors, nextCalls }) => {
    Object.assign(window, {
      __MINITA_APPLICATION_MOCK_DELAY_MS__: nextDelay,
      __MINITA_APPLICATION_MOCK_ERRORS__: nextErrors,
      __MINITA_APPLICATION_MOCK_CALLS__: nextCalls,
    });
  }, { nextDelay: delay, nextErrors: errors, nextCalls: calls });
}

async function openApprovedDraft() {
  await productLogin();
  await spaGo('/jobs/JOB-PD/rubric');
  await page.getByRole('button', { name: 'Add criterion' }).click();
  await page.locator('#criterion-description-0').fill('Product design skills');
  await page.locator('#criterion-weight-0').fill('100');
  await page.getByRole('button', { name: 'Save rubric draft' }).click();
  await page.getByRole('button', { name: 'Approve rubric' }).click();
  await page.getByText('Rubric approved.').waitFor();
  await page.getByRole('link', { name: 'Back to job' }).click();
}

async function rubricMutationCounts() {
  return page.evaluate(() => ({
    saves: window.__MINITA_MOCK_CALLS__?.updateRubric ?? 0,
    approvals: window.__MINITA_MOCK_CALLS__?.approveRubric ?? 0,
  }));
}

async function submitPublishConflict(refreshedJob, refreshFails = false) {
  await openApprovedDraft();
  await page.getByRole('button', { name: 'Publish job' }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish this job?' });
  await page.evaluate(({ refreshedJob, refreshFails }) => Object.assign(window, {
    __MINITA_MOCK_DELAY_MS__: 300,
    __MINITA_MOCK_CALLS__: {},
    __MINITA_MOCK_PUBLISH_CONFLICT__: refreshedJob,
    __MINITA_MOCK_FAILURES__: refreshFails ? { get: 'Mock job reload failed.' } : {},
  }), { refreshedJob, refreshFails });
  await dialog.getByRole('button', { name: 'Confirm publish' }).evaluate((button) => {
    button.click();
    button.click();
  });
  return dialog;
}

async function assertPublishCalls(expected) {
  const calls = await page.evaluate(() => window.__MINITA_MOCK_CALLS__);
  assert(calls.get === 1, 'expected one job reload after the 409');
  assert(calls.publish === expected, `expected ${expected} publish request(s), received ${calls.publish}`);
}

try {
  await check('product auth: valid recruiter login opens protected dashboard; invalid password is rejected', async () => {
    await open('/login');
    await fillByLabel('Work email', 'maya.chen@example.com');
    await fillByLabel('Password', 'incorrect-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Email or password is incorrect').waitFor();
    assert(new URL(page.url()).pathname === '/login', 'expected invalid credentials to remain on product login');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/dashboard');
    await page.getByText('Maya Chen', { exact: true }).waitFor();
  });

  await check('product auth: unauthenticated job route redirects; Hiring Manager role is denied', async () => {
    await open('/jobs');
    await page.waitForURL('**/login');
    await fillByLabel('Work email', 'lena.fischer@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/access-denied');
    await page.getByText('Your account does not have access').waitFor();
  });

  await check('product jobs: direct /jobs/new opens an empty creation form after authentication', async () => {
    await open('/jobs/new');
    await page.waitForURL('**/login');
    await fillByLabel('Work email', 'maya.chen@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/jobs/new');
    await page.getByRole('heading', { name: 'Create job posting', exact: true }).waitFor();
    assert(await page.getByRole('button', { name: 'Save as draft' }).count() === 1, 'expected creation mode');
    assert(await page.locator('#job-title').inputValue() === '', 'job title should be empty for a new job');
    assert(await page.locator('#job-location').inputValue() === '', 'location should be empty for a new job');
    assert(await page.locator('#job-description-input').inputValue() === '', 'job description should be empty for a new job');
  });

  await check('product jobs: list loads API-backed jobs and opens create form', async () => {
    await productLogin();
    await spaGo('/jobs');
    await page.getByRole('heading', { name: 'Job postings', exact: true }).waitFor();
    await page.locator('tbody tr').first().waitFor();
    assert((await page.locator('tbody tr').count()) > 0, 'expected mocked job rows');
    await page.getByRole('link', { name: 'Create job posting' }).click();
    await page.waitForURL('**/jobs/new');
  });

  await check('product jobs: required title, location and description validation; backend Location errors stay inline', async () => {
    await productLogin();
    await spaGo('/jobs/new');
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await page.getByText('Enter a job title.').waitFor();
    await page.getByText('Enter a job location.').waitFor();
    await page.getByText('Enter a job description.').waitFor();
    await page.locator('#job-title').fill('   ');
    await page.locator('#job-location').fill('   ');
    await page.locator('#job-description-input').fill('   ');
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await page.getByText('Enter a job title.').waitFor();
    await page.getByText('Enter a job location.').waitFor();
    await page.getByText('Enter a job description.').waitFor();
    await page.locator('#job-title').fill('Data Platform Engineer');
    await page.locator('#job-description-input').fill('Build reliable services for the hiring platform.');
    await page.locator('#job-location').fill('x'.repeat(161));
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await page.getByText('Location must be 160 characters or fewer.').waitFor();
    assert(await page.locator('#job-title').inputValue() === 'Data Platform Engineer', 'title should stay filled after a Location API error');
    assert(await page.locator('#job-description-input').inputValue() === 'Build reliable services for the hiring platform.', 'description should stay filled after a Location API error');
    assert(await page.locator('#job-location').inputValue() === 'x'.repeat(161), 'invalid Location should remain available for correction');
    await page.locator('#job-location').fill('Remote');
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await page.waitForURL(/\/jobs\/mock-job-/);
    await page.getByText('Draft', { exact: true }).first().waitFor();
  });

  await check('product jobs: edit saves trimmed details without changing Draft status', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-PD/edit');
    await page.locator('#job-title').fill('  Product Designer II  ');
    await page.locator('#job-description-input').fill('  Design tools for hiring teams.  ');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Job details saved. The job status and rubric were not changed.').waitFor();
    await spaGo('/jobs/JOB-PD');
    await page.getByRole('heading', { name: 'Product Designer II' }).waitFor();
    await page.getByText('Draft', { exact: true }).waitFor();
  });

  await check('product jobs: pending form and assignment saves lock controls, prevent duplicates, and preserve values', async () => {
    const jobFieldIds = ['job-title', 'job-department', 'job-employment-type', 'job-location', 'job-description-input'];
    const assertJobFieldsDisabled = async (disabled) => {
      for (const id of jobFieldIds) {
        assert(await page.locator(`#${id}`).isDisabled() === disabled, `${id} disabled state should be ${disabled}`);
      }
    };

    await productLogin();
    await spaGo('/jobs/new');
    await page.evaluate(() => Object.assign(window, {
      __MINITA_MOCK_DELAY_MS__: 2500,
      __MINITA_MOCK_CALLS__: {},
      __MINITA_MOCK_FAILURES__: { create: 'Mock job create failed.' },
    }));
    await page.locator('#job-title').fill('Create retry remains typed');
    await page.locator('#job-location').fill('Remote');
    await page.locator('#job-description-input').fill('A valid job description for the create retry.');
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await page.waitForFunction(() => document.querySelector('#job-title')?.matches(':disabled'));
    await assertJobFieldsDisabled(true);
    await page.locator('form').first().evaluate((form) => { form.requestSubmit(); form.requestSubmit(); });
    await page.getByRole('alert').filter({ hasText: 'Mock job create failed.' }).waitFor();
    assert(await page.locator('#job-title').inputValue() === 'Create retry remains typed', 'failed create must preserve the title');
    assert(await page.locator('#job-location').inputValue() === 'Remote', 'failed create must preserve the Location');
    assert(await page.locator('#job-description-input').inputValue() === 'A valid job description for the create retry.', 'failed create must preserve the description');
    await assertJobFieldsDisabled(false);
    assert(await page.evaluate(() => window.__MINITA_MOCK_CALLS__?.create) === 1, 'duplicate create submissions must send one request');

    await page.evaluate(() => { window.__MINITA_MOCK_FAILURES__ = {}; });
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await page.waitForFunction(() => document.querySelector('#job-title')?.matches(':disabled'));
    await page.waitForURL(/\/jobs\/mock-job-/);

    await spaGo('/jobs/JOB-PD/edit');
    await page.locator('#job-title').fill('Product Designer A');
    await page.locator('#job-description-input').fill('Description A remains saved.');
    await page.evaluate(() => Object.assign(window, { __MINITA_MOCK_CALLS__: {}, __MINITA_MOCK_FAILURES__: {} }));
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForFunction(() => document.querySelector('#job-title')?.matches(':disabled'));
    await assertJobFieldsDisabled(true);
    await page.locator('form').first().evaluate((form) => { form.requestSubmit(); form.requestSubmit(); });
    await page.getByText('Job details saved. The job status and rubric were not changed.').waitFor();
    await assertJobFieldsDisabled(false);
    assert(await page.evaluate(() => window.__MINITA_MOCK_CALLS__?.update) === 1, 'duplicate edit submissions must send one request');

    await page.evaluate(() => { window.__MINITA_MOCK_FAILURES__ = { update: 'Mock job update failed.' }; });
    await page.locator('#job-title').fill('Product Designer B');
    await page.locator('#job-location').fill('Remote B');
    await page.locator('#job-description-input').fill('Description B must stay after failure.');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForFunction(() => document.querySelector('#job-title')?.matches(':disabled'));
    await page.getByRole('alert').filter({ hasText: 'Mock job update failed.' }).waitFor();
    assert(await page.locator('#job-title').inputValue() === 'Product Designer B', 'failed edit must preserve the title');
    assert(await page.locator('#job-location').inputValue() === 'Remote B', 'failed edit must preserve the Location');
    assert(await page.locator('#job-description-input').inputValue() === 'Description B must stay after failure.', 'failed edit must preserve the description');
    await assertJobFieldsDisabled(false);

    await spaGo('/jobs/JOB-PD');
    const lena = page.getByLabel('Lena Fischer (lena.fischer@example.com)');
    const marco = page.getByLabel('Marco Silva (marco.silva@example.com)');
    await page.waitForFunction(() => document.querySelector('input[type="checkbox"]') !== null);
    await lena.setChecked(!(await lena.isChecked()));
    await page.evaluate(() => Object.assign(window, { __MINITA_MOCK_CALLS__: {}, __MINITA_MOCK_FAILURES__: {} }));
    await page.getByRole('button', { name: 'Save assignments' }).click();
    await page.waitForFunction(() => document.querySelector('input[type="checkbox"]')?.matches(':disabled'));
    assert(await lena.isDisabled() && await marco.isDisabled(), 'assignment checkboxes must be disabled while saving');
    assert(await page.getByRole('button', { name: /Saving/ }).isDisabled(), 'assignment save must be disabled while pending');
    assert(await page.evaluate(() => window.__MINITA_MOCK_CALLS__?.setAssignments) === 1, 'assignment mutation should be in flight only once');
    await page.getByText('Hiring Manager assignment saved. Job status and rubric remain unchanged.').waitFor();
    assert(!(await lena.isDisabled()) && !(await marco.isDisabled()), 'assignment controls must return after success');

    await lena.setChecked(!(await lena.isChecked()));
    await page.evaluate(() => { window.__MINITA_MOCK_FAILURES__ = { setAssignments: 'Mock assignment update failed.' }; });
    const selectedLena = await lena.isChecked();
    const selectedMarco = await marco.isChecked();
    await page.getByRole('button', { name: 'Save assignments' }).click();
    await page.waitForFunction(() => document.querySelector('input[type="checkbox"]')?.matches(':disabled'));
    await page.getByRole('alert').filter({ hasText: 'Mock assignment update failed.' }).waitFor();
    assert(await lena.isChecked() === selectedLena && await marco.isChecked() === selectedMarco, 'failed assignment save must preserve selection');
    assert(!(await lena.isDisabled()) && !(await marco.isDisabled()), 'assignment controls must return after failure');
    await page.evaluate(() => {
      delete window.__MINITA_MOCK_DELAY_MS__;
      delete window.__MINITA_MOCK_CALLS__;
      delete window.__MINITA_MOCK_FAILURES__;
    });
  });

  await check('product jobs: reassignment on Published, Closed and Draft preserves status and rubric', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-UIX');
    await page.getByRole('heading', { name: 'UI/UX Designer' }).waitFor();
    await page.getByLabel('Lena Fischer (lena.fischer@example.com)').uncheck();
    await page.getByLabel('Marco Silva (marco.silva@example.com)').check();
    await page.getByRole('button', { name: 'Save assignments' }).click();
    await page.getByText('Hiring Manager assignment saved. Job status and rubric remain unchanged.').waitFor();
    await page.getByText('Published', { exact: true }).first().waitFor();
    await page.getByText('Approved', { exact: true }).first().waitFor();
    await page.getByText('Lena Fischer → Marco Silva', { exact: true }).waitFor();

    await page.getByLabel('Marco Silva (marco.silva@example.com)').uncheck();
    await page.getByLabel('Lena Fischer (lena.fischer@example.com)').check();
    await page.getByRole('button', { name: 'Save assignments' }).click();
    await page.getByText('Hiring Manager assignment saved. Job status and rubric remain unchanged.').waitFor();
    await page.getByText('Marco Silva → Lena Fischer', { exact: true }).waitFor();
    await page.getByText('Lena Fischer → Marco Silva', { exact: true }).waitFor();

    await spaGo('/jobs/JOB-PMM');
    await page.getByRole('heading', { name: 'Product Marketing Manager' }).waitFor();
    await page.getByLabel('Lena Fischer (lena.fischer@example.com)').check();
    await page.getByRole('button', { name: 'Save assignments' }).click();
    await page.getByText('Hiring Manager assignment saved. Job status and rubric remain unchanged.').waitFor();
    await page.getByText('Closed', { exact: true }).first().waitFor();

    await spaGo('/jobs/JOB-PD');
    await page.getByRole('heading', { name: 'Product Designer' }).waitFor();
    await page.getByLabel('Lena Fischer (lena.fischer@example.com)').check();
    await page.getByRole('button', { name: 'Save assignments' }).click();
    await page.getByText('Hiring Manager assignment saved. Job status and rubric remain unchanged.').waitFor();
    await page.getByText('Draft', { exact: true }).first().waitFor();
  });

  await check('product publishing: blocks missing, unapproved and invalid rubrics with corrective links', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-PD');
    const publish = page.getByRole('button', { name: 'Publish job' });
    await page.getByText('Create a rubric with at least one criterion before publishing.').waitFor();
    assert(await publish.isDisabled(), 'an empty draft cannot publish');
    await page.getByRole('link', { name: 'Review rubric' }).click();
    await page.getByRole('button', { name: 'Add criterion' }).click();
    await page.locator('#criterion-description-0').fill('Product design skills');
    await page.locator('#criterion-weight-0').fill('100');
    await page.getByRole('button', { name: 'Save rubric draft' }).click();
    await page.getByRole('link', { name: 'Back to job' }).click();
    await page.getByText('Approve the rubric before publishing this job.').waitFor();
    assert(await publish.isDisabled(), 'a saved draft cannot publish before approval');

    await page.getByRole('link', { name: 'Review rubric' }).click();
    await page.locator('#criterion-weight-0').fill('99');
    await page.getByRole('button', { name: 'Save rubric draft' }).click();
    await page.getByRole('link', { name: 'Back to job' }).click();
    await page.getByText('Rubric weights must all be positive and total exactly 100% before publishing.').waitFor();
    assert(await publish.isDisabled(), 'invalid total must disable publish');
    assert(await page.getByRole('button', { name: 'Confirm publish' }).count() === 0, 'invalid rubric must not open the confirmation dialog');
  });

  await check('product publishing: valid approved rubric publishes once, copies the public URL and freezes rubric', async () => {
    await openApprovedDraft();
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (value) => { window.__copiedPublicUrl = value; } },
      });
    });
    await page.getByRole('button', { name: 'Publish job' }).click();
    await page.getByRole('button', { name: 'Confirm publish' }).click();
    await page.getByText('Job published. The public job page is ready.').waitFor();
    await page.getByText('Published', { exact: true }).first().waitFor();
    assert(await page.getByRole('button', { name: 'Publish job' }).count() === 0, 'a published job must not allow a second publish action');
    const publicLink = page.getByRole('link', { name: /\/public\/jobs\/product-designer/ });
    await publicLink.waitFor();
    await page.getByRole('button', { name: 'Copy public link' }).click();
    await page.getByText('Public link copied.').waitFor();
    assert(await page.evaluate(() => window.__copiedPublicUrl) === `${baseUrl}/public/jobs/product-designer`, 'expected copy action to use the app public route');
    assert(await page.getByRole('heading', { name: 'Job metadata' }).count() === 0, 'job metadata should be hidden');
    const [publicPage] = await Promise.all([page.waitForEvent('popup'), publicLink.click()]);
    try {
      await publicPage.getByRole('heading', { name: 'Product Designer', exact: true }).waitFor();
      assert(new URL(page.url()).pathname === '/jobs/JOB-PD', 'opening the public URL must keep staff on the job detail');
    } finally {
      await publicPage.close();
    }
    await page.getByRole('link', { name: 'Edit rubric', exact: true }).click();
    await page.getByRole('table', { name: 'Active rubric version 1' }).waitFor();
    assert(await page.locator('#criterion-description-0').count() === 0, 'published criteria are read-only until a new draft is created');
    assert(await page.getByRole('button', { name: 'Save rubric draft' }).count() === 0, 'published rubric must not expose save');
  });

  for (const status of ['Published', 'Closed']) {
    await check(`product publishing: 409 with ${status} job closes the dialog and shows the conflict`, async () => {
      const dialog = await submitPublishConflict({ status });
      await dialog.waitFor({ state: 'hidden' });
      await page.getByText(status, { exact: true }).waitFor();
      await page.getByRole('alert').filter({ hasText: 'Only Draft jobs can be published.' }).waitFor();
      assert(await page.getByRole('button', { name: 'Publish job' }).count() === 0, 'refreshed job must no longer offer Publish');
      await assertPublishCalls(1);
    });
  }

  await check('product publishing: 409 with eligible Draft shows an inline conflict and allows an explicit retry', async () => {
    const dialog = await submitPublishConflict({ status: 'Draft' });
    await dialog.getByRole('alert').filter({ hasText: 'The job changed while publishing.' }).waitFor();
    const confirm = dialog.getByRole('button', { name: 'Confirm publish' });
    assert(await confirm.isEnabled(), 'refreshed eligible Draft should allow confirmation');
    await assertPublishCalls(1);
    await confirm.evaluate((button) => {
      button.click();
      button.click();
    });
    await dialog.waitFor({ state: 'hidden' });
    await page.getByText('Job published. The public job page is ready.').waitFor();
    await assertPublishCalls(2);
  });

  await check('product publishing: 409 with ineligible Draft disables confirmation', async () => {
    const dialog = await submitPublishConflict({ rubric: null });
    const alert = dialog.getByRole('alert').filter({ hasText: 'The job changed while publishing.' });
    await alert.getByText('Create a rubric with at least one criterion before publishing.').waitFor();
    assert(await dialog.getByRole('button', { name: 'Confirm publish' }).isDisabled(), 'refreshed ineligible Draft must block confirmation');
    await assertPublishCalls(1);
  });

  await check('product publishing: failed 409 reload keeps the error inline and blocks stale confirmation', async () => {
    const dialog = await submitPublishConflict({ status: 'Draft' }, true);
    const alert = dialog.getByRole('alert').filter({ hasText: 'The job changed while publishing.' });
    await alert.getByText(/Reload this page to check its current status/).waitFor();
    assert(await dialog.getByRole('button', { name: 'Confirm publish' }).isDisabled(), 'a failed reload must block confirmation');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert(await page.getByRole('button', { name: 'Publish job' }).isDisabled(), 'closing the dialog must keep publishing blocked until the page reloads');
    await assertPublishCalls(1);
  });

  await check('product close job: cancel keeps Published and duplicate confirmation closes once across public and staff pages', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-FE');
    const close = page.getByRole('button', { name: 'Close job', exact: true });
    await close.waitFor();
    await page.evaluate(() => { window.__MINITA_MOCK_CALLS__ = {}; });
    const dialog = page.getByRole('dialog', { name: 'Close this job?' });
    await close.click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByText('Published', { exact: true }).waitFor();
    assert(await page.evaluate(() => window.__MINITA_MOCK_CALLS__.close ?? 0) === 0, 'Cancel sent a close request');

    await page.evaluate(() => { window.__MINITA_MOCK_DELAY_MS__ = 300; });
    await close.click();
    await dialog.getByRole('button', { name: 'Confirm close' }).evaluate((button) => {
      button.click();
      button.click();
    });
    await page.getByText('Job closed. The public job page no longer accepts applications.').waitFor();
    assert(await page.evaluate(() => window.__MINITA_MOCK_CALLS__.close) === 1, 'duplicate confirmation must send one close request');
    await page.getByText('Closed', { exact: true }).waitFor();
    assert(await close.count() === 0, 'Closed job still exposes the close action');

    const [publicPage] = await Promise.all([
      page.waitForEvent('popup'),
      page.getByRole('link', { name: 'Open public page' }).click(),
    ]);
    try {
      await publicPage.getByText('This job is closed', { exact: true }).waitFor();
      assert(await publicPage.getByRole('button', { name: 'Applications closed' }).isDisabled(), 'Closed public job should not accept applications');
      assert(await publicPage.getByRole('link', { name: 'Apply for this job' }).count() === 0, 'Closed public job still exposes an Apply link');
    } finally {
      await publicPage.close();
    }
    await spaGo('/jobs');
    const row = page.getByRole('row').filter({ hasText: 'Software Engineer (Frontend)' });
    await row.getByText('Closed', { exact: true }).waitFor();
    await spaGo('/jobs/JOB-FE');
    await page.getByText('Closed', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Open public page' }).waitFor();
  });

  await check('product close job: 409 reloads the authoritative job and removes the stale close action', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-FE');
    const close = page.getByRole('button', { name: 'Close job', exact: true });
    await close.waitFor();
    await page.evaluate(() => {
      window.__MINITA_MOCK_CALLS__ = {};
      window.__MINITA_MOCK_CLOSE_CONFLICT__ = true;
    });
    await close.click();
    const dialog = page.getByRole('dialog', { name: 'Close this job?' });
    await dialog.getByRole('button', { name: 'Confirm close' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('alert').filter({ hasText: 'The job was already closed by another request.' }).waitFor();
    await page.getByText('Closed', { exact: true }).waitFor();
    const calls = await page.evaluate(() => window.__MINITA_MOCK_CALLS__);
    assert(calls.close === 1 && calls.get === 1, 'a close conflict must reload the job without retrying the mutation');
    assert(await close.count() === 0, 'refreshed Closed job must stop offering close');
    assert(await page.getByText('Job closed. The public job page no longer accepts applications.').count() === 0, 'a 409 must not display a success notice');
  });

  await check('product close job: a form opened before closure handles JOB_CLOSED from shared mock state', async () => {
    const staleContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const stalePage = await staleContext.newPage();
    const go = (path) => stalePage.evaluate((url) => {
      window.history.pushState({}, '', url);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, path);
    try {
      await stalePage.goto(`${baseUrl}/login`);
      await stalePage.getByLabel('Work email').fill('maya.chen@example.com');
      await stalePage.getByLabel('Password').fill('secret-demo');
      await stalePage.getByRole('button', { name: 'Sign in', exact: true }).click();
      await stalePage.waitForURL('**/dashboard');
      await go('/jobs/JOB-FE');
      await stalePage.getByRole('button', { name: 'Close job', exact: true }).click();
      await stalePage.clock.install();
      await stalePage.evaluate(() => {
        window.__MINITA_MOCK_CALLS__ = {};
        window.__MINITA_MOCK_DELAY_MS__ = 60_000;
      });
      await stalePage.getByRole('button', { name: 'Confirm close' }).click();
      await stalePage.waitForFunction(() => window.__MINITA_MOCK_CALLS__?.close === 1);
      await go(productApplicationPath);
      await fillProductApplication(stalePage);
      await stalePage.clock.fastForward(60_000);
      await stalePage.getByRole('button', { name: 'Submit application' }).click();
      await stalePage.getByText('Applications are closed', { exact: true }).waitFor();
      await stalePage.getByRole('status').filter({ hasText: 'This job no longer accepts applications.' }).waitFor();
      assert(new URL(stalePage.url()).pathname === productApplicationPath, 'closed job submission must not navigate to a receipt');
      assert(await stalePage.getByRole('button', { name: 'Submit application' }).count() === 0, 'closed form still exposes Submit');
    } finally {
      await staleContext.close();
    }
  });

  await check('product publication: Hiring Manager cannot access the Recruiter publish action', async () => {
    await open('/jobs/JOB-PD');
    await page.waitForURL('**/login');
    await fillByLabel('Work email', 'lena.fischer@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/access-denied');
    assert(await page.getByRole('button', { name: 'Publish job' }).count() === 0, 'Hiring Manager must not see a product publish action');
  });

  await check('product rubric: add, edit and remove criteria; save then explicitly approve a 100% rubric', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-PD/rubric');
    await page.getByRole('heading', { name: 'Evaluation rubric', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Add criterion' }).click();
    await page.getByRole('button', { name: 'Add criterion' }).click();
    await page.locator('#criterion-description-0').fill('React and TypeScript');
    await page.locator('#criterion-weight-0').fill('60');
    await page.locator('#criterion-description-1').fill('Relevant experience');
    await page.locator('#criterion-type-1').click();
    await page.getByRole('option', { name: 'Experience' }).click();
    await page.locator('#criterion-months-1').fill('24');
    await page.locator('#criterion-weight-1').fill('40');
    await page.getByRole('button', { name: 'Add criterion' }).click();
    await page.getByRole('button', { name: 'Remove criterion 3' }).click();
    await page.getByText('Total weight: 100%').waitFor();
    assert(await page.getByRole('button', { name: 'Approve rubric' }).isDisabled(), 'approval must wait until draft is saved');
    await page.getByRole('button', { name: 'Save rubric draft' }).click();
    await page.getByText('Rubric draft saved. Approve it explicitly when the weights total exactly 100%.').waitFor();
    await page.getByRole('button', { name: 'Approve rubric' }).click();
    await page.getByText('Rubric approved.').waitFor();
    await page.getByText('Approved', { exact: true }).first().waitFor();
  });

  await check('product rubric: reject 99%, 101%, blank, zero and negative weights', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-PD/rubric');
    await page.getByRole('button', { name: 'Add criterion' }).click();
    await page.getByRole('button', { name: 'Add criterion' }).click();
    await page.locator('#criterion-description-0').fill('Core skills');
    await page.locator('#criterion-weight-0').fill('60');
    await page.locator('#criterion-description-1').fill('Experience');
    await page.locator('#criterion-weight-1').fill('39');
    await page.getByText('Total weight: 99%').waitFor();
    assert(await page.getByRole('button', { name: 'Approve rubric' }).isDisabled(), '99% must not be approvable');
    await page.locator('#criterion-weight-1').fill('41');
    await page.getByText('Total weight: 101%').waitFor();
    assert(await page.getByRole('button', { name: 'Approve rubric' }).isDisabled(), '101% must not be approvable');
    for (const value of ['0', '-1', '']) {
      await page.locator('#criterion-weight-1').fill(value);
      await page.getByText('Enter a positive weight with up to two decimal places.').waitFor();
      assert(await page.getByRole('button', { name: 'Save rubric draft' }).isDisabled(), `weight ${JSON.stringify(value)} must not be saved`);
    }
  });

  await check('product SCR-09: direct validation scenario shows corrective weight guidance', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-PD/rubric?state=error');
    await page.getByText('Correct invalid weights and make the total exactly 100% before approval.').waitFor();
  });

  await check('product AI rubric: job JD and unsaved proposal lead to an explicit save and separate approval', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-PD');
    await page.evaluate(() => { window.__MINITA_MOCK_CALLS__ = {}; });
    const openAi = page.getByRole('link', { name: 'Draft rubric with AI' });
    await openAi.click();
    await page.waitForURL('**/jobs/JOB-PD/rubric/ai');
    await page.locator('#ai-jd-input').waitFor();
    assert(await page.locator('#ai-jd-input').inputValue() === fixtureJobs.find(({ id }) => id === 'JOB-PD').description, 'SCR-10 must load the JD of the routed job');
    await page.getByRole('button', { name: 'Generate draft' }).click();
    await page.waitForURL('**/jobs/JOB-PD/rubric/ai/review');
    await page.getByRole('heading', { name: 'Review AI rubric draft' }).waitFor();
    assert(await page.locator('#criterion-description-0').inputValue() === 'JavaScript', 'first proposed criterion should be JavaScript');
    assert(await page.locator('#criterion-weight-0').inputValue() === '70', 'JavaScript should have weight 70');
    assert(await page.locator('#criterion-description-1').inputValue() === 'Frontend experience', 'second proposed criterion should be Frontend experience');
    assert(await page.locator('#criterion-weight-1').inputValue() === '30', 'Frontend experience should have weight 30');
    assert(await page.locator('#criterion-months-1').inputValue() === '36', 'Frontend experience should require 36 months');
    await page.getByText('Unsaved changes', { exact: true }).waitFor();
    assert(await page.getByRole('button', { name: 'Approve rubric', exact: true }).isDisabled(), 'an unsaved proposal must block approval');
    await page.locator('#criterion-months-1').fill('42');
    const beforeSaving = await rubricMutationCounts();
    assert(beforeSaving.saves === 0 && beforeSaving.approvals === 0, 'Generate, Review and editing must not mutate the rubric');

    const save = page.getByRole('button', { name: 'Save rubric draft' });
    await page.locator('#criterion-weight-1').fill('0');
    assert(await save.isDisabled(), 'zero weight must block saving');
    await page.locator('#criterion-weight-1').fill('29');
    await save.click();
    await page.getByText('Rubric draft saved.', { exact: false }).waitFor();
    const approve = page.getByRole('button', { name: 'Approve rubric', exact: true });
    assert(await approve.isDisabled(), 'a saved rubric with a total of 99% must block approval');
    await page.locator('#criterion-weight-1').fill('30');
    assert(await approve.isDisabled(), 'approval must wait for the corrected weights to be saved');
    await save.click();
    await page.waitForFunction(() => window.__MINITA_MOCK_CALLS__?.updateRubric === 2);
    await page.getByText('Rubric draft saved.', { exact: false }).waitFor();
    const afterSaving = await rubricMutationCounts();
    assert(afterSaving.saves === 2 && afterSaving.approvals === 0, 'saving a draft must not approve it');
    await approve.click();
    await page.getByText('Rubric approved.', { exact: true }).waitFor();
    const afterApproval = await rubricMutationCounts();
    assert(afterApproval.saves === 2 && afterApproval.approvals === 1, 'only the explicit Approve action may approve the rubric');
    await spaGo('/jobs/JOB-PD/rubric');
    await page.getByRole('heading', { name: 'Evaluation rubric', exact: true }).waitFor();
    assert(await page.locator('#criterion-months-1').inputValue() === '42', 'the manual editor must show the saved change for the same job');
    await page.getByRole('button', { name: 'Approved', exact: true }).waitFor();
  });

  for (const [scenario, message] of [
    ['invalid', 'The AI response did not match the required rubric format.'],
    ['timeout', 'The assistant did not respond (timeout after 10 seconds).'],
  ]) {
    await check(`product AI rubric: ${scenario} stays on SCR-10 and can open the same job in the manual editor`, async () => {
      await productLogin();
      await spaGo(`/jobs/JOB-PD/rubric/ai?state=${scenario}`);
      await page.locator('#ai-jd-input').waitFor();
      await page.evaluate(() => { window.__MINITA_MOCK_CALLS__ = {}; });
      const started = Date.now();
      await page.getByRole('button', { name: 'Generate draft' }).click();
      if (scenario === 'timeout') await page.getByRole('button', { name: 'Generating draft…' }).waitFor();
      await page.getByRole('alert').filter({ hasText: message }).waitFor({ timeout: 15000 });
      if (scenario === 'timeout') assert(Date.now() - started >= 10000, 'timeout must wait for 10 seconds');
      assert(new URL(page.url()).pathname === '/jobs/JOB-PD/rubric/ai', 'failed generation must not open Review');
      await page.getByRole('link', { name: 'Create manually' }).click();
      await page.waitForURL('**/jobs/JOB-PD/rubric');
      await page.getByRole('heading', { name: 'Evaluation rubric', exact: true }).waitFor();
      await page.getByText('No approved rubric', { exact: true }).waitFor();
      const calls = await rubricMutationCounts();
      assert(calls.saves === 0 && calls.approvals === 0, 'failed generation and switching to manual must not mutate the rubric');
    });
  }

  await check('product AI rubric: Published and Closed jobs cannot generate a draft', async () => {
    await productLogin();
    for (const jobId of ['JOB-UIX', 'JOB-PMM']) {
      await spaGo(`/jobs/${jobId}`);
      await page.getByRole('heading', { name: 'Job description' }).waitFor();
      assert(await page.getByRole('link', { name: 'Draft rubric with AI' }).count() === 0, 'read-only jobs should hide AI entry');
      await spaGo(`/jobs/${jobId}/rubric/ai`);
      await page.getByText('Rubrics are read-only after publication or closure.').waitFor();
      assert(await page.getByRole('button', { name: 'Generate draft' }).count() === 0, 'direct AI links should block generation for read-only jobs');
    }
  });

  await check('product AI rubric: intercepted real-mode Generate, Review, Save and Approve, with manual fallback', async () => {
    const realBaseUrl = 'http://127.0.0.1:4177';
    const realServer = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', '4177', '--strictPort'], {
      cwd: appRoot, stdio: 'ignore', env: { ...process.env, VITE_API_MODE: 'real' },
    });
    const realContext = await browser.newContext();
    try {
      await waitForServer(realBaseUrl);
      const realPage = await realContext.newPage();
      const jobPath = '/jobs/job-ai-real';
      const path = `${jobPath}/rubric`;
      const context = {
        sourceMode: 'structured',
        requiredQualifications: 'Build accessible interfaces with React.',
        preferredQualifications: 'Use Playwright and collaborate across teams.',
        responsibilities: 'Support the design system.',
        excludedHeadings: [],
        warnings: [],
      };
      const preview = {
        status: 'Draft',
        criteria: [
          { name: 'React', criterionType: 'required_skill', weight: '70.25', minMonths: null, aliases: ['ReactJS'], displayOrder: 1, sourceQuote: 'Build accessible interfaces with React.', sourceSection: 'required' },
          { name: 'Playwright', criterionType: 'preferred_skill', weight: '29.75', minMonths: null, aliases: ['Playwright Test'], displayOrder: 2, sourceQuote: 'Use Playwright', sourceSection: 'preferred' },
        ],
        manualReviewItems: [
          { name: 'Cross-team collaboration', reason: 'Discuss in the interview.', sourceQuote: 'collaborate across teams', sourceSection: 'preferred' },
        ],
      };
      let job = {
        id: 'job-ai-real', slug: 'synthetic-ai-rubric-job', title: 'Synthetic AI Rubric Job', status: 'Draft',
        description: 'Synthetic job description.', department: 'Product', location: 'Remote', employmentType: 'Full-time',
        assignedManagers: [], screeningQuestions: [], rubric: null, draftRubric: null,
      };
      let failGeneration = true;
      const mutations = [];
      const unexpected = [];
      await realPage.route((url) => url.origin === realBaseUrl && url.pathname.startsWith('/api/'), async (route) => {
        const request = route.request();
        const pathname = new URL(request.url()).pathname;
        const method = request.method();
        if (pathname === '/api/auth/session' && method === 'GET') {
          await route.fulfill({ json: { user: { id: 'test-recruiter', name: 'Test Recruiter', email: 'recruiter@example.test', role: 'Recruiter' }, csrfToken: 'rubric-csrf-fixture' } });
          return;
        }
        if (pathname === `/api${jobPath}` && method === 'GET') {
          await route.fulfill({ json: job });
          return;
        }
        if (method === 'GET' && ['/api/jobs/hiring-managers', `/api${jobPath}/assignment-history`].includes(pathname)) {
          await route.fulfill({ json: [] });
          return;
        }
        if (pathname === `/api${path}/ai-context` && method === 'GET') {
          await route.fulfill({ json: context });
          return;
        }
        if (pathname === `/api${path}/ai-draft` && method === 'POST') {
          mutations.push({ method, pathname, body: request.postDataJSON(), csrf: request.headers()['x-csrf-token'] });
          await route.fulfill(failGeneration
            ? { status: 503, json: { code: 'AI_RUBRIC_UNAVAILABLE', message: 'The AI assistant is temporarily unavailable.' } }
            : { json: preview });
          return;
        }
        if (pathname === `/api${path}` && method === 'PUT') {
          const body = request.postDataJSON();
          mutations.push({ method, pathname, body, csrf: request.headers()['x-csrf-token'] });
          job = {
            ...job,
            rubric: {
              id: 'rubric-test', versionNumber: 1, revision: (job.rubric?.revision ?? 0) + 1, approvedAt: null, status: 'Draft',
              criteria: body.criteria.map((criterion, index) => ({ minMonths: null, ...criterion, id: `criterion-test-${index}` })),
            },
          };
          await route.fulfill({ json: job });
          return;
        }
        if (pathname === `/api${path}/approve` && method === 'POST') {
          mutations.push({ method, pathname, body: request.postDataJSON(), csrf: request.headers()['x-csrf-token'] });
          job = { ...job, rubric: { ...job.rubric, status: 'Approved', revision: job.rubric.revision + 1 } };
          await route.fulfill({ json: job });
          return;
        }
        unexpected.push(`${method} ${pathname}`);
        await route.abort();
      });
      await realPage.goto(`${realBaseUrl}${path}/ai/review`);
      await realPage.getByText('Generate a draft for this job before opening the review.').waitFor();
      await realPage.getByRole('link', { name: 'Back to rubric' }).click();
      await realPage.waitForURL(`${realBaseUrl}${path}`);
      await realPage.getByRole('button', { name: 'Draft with AI assistant' }).waitFor();
      await realPage.getByRole('button', { name: 'Add criterion' }).waitFor();

      await realPage.goto(`${realBaseUrl}${jobPath}`);
      await realPage.getByRole('link', { name: 'Draft rubric with AI' }).click();
      const generate = realPage.getByRole('button', { name: 'Generate AI draft', exact: true });
      await generate.waitFor();
      assert(await realPage.getByLabel('Required qualifications').inputValue() === context.requiredQualifications, 'the Job Detail action must open the API-backed form with the current job’s requirements');
      await generate.click();
      await realPage.getByRole('alert').filter({ hasText: 'The AI assistant is temporarily unavailable.' }).waitFor();
      assert(new URL(realPage.url()).pathname === `${path}/ai`, 'failed generation must stay in the rubric editor');
      await realPage.getByRole('link', { name: 'Create manually' }).click();
      await realPage.waitForURL(`${realBaseUrl}${path}/ai#manual-rubric-criteria-heading`);
      await realPage.getByRole('button', { name: 'Add criterion' }).click();
      await realPage.locator('#criterion-description-0').fill('Manual JavaScript');
      await realPage.getByRole('button', { name: 'Add question' }).click();
      const question = realPage.locator('#screening-question-0');
      await question.fill('Describe a project you led.');
      const required = realPage.getByRole('checkbox', { name: 'Required', exact: true });
      await required.uncheck();
      assert(mutations.length === 1, 'a failed generation and manual edits must not save or approve a rubric');

      failGeneration = false;
      await realPage.getByLabel('Required qualifications').fill('Build accessible interfaces with React. Use TypeScript.');
      await generate.click();
      await realPage.waitForURL(`${realBaseUrl}${path}/ai/review`);
      await realPage.getByRole('heading', { name: 'Review AI rubric draft' }).waitFor();
      const reviewHistoryState = await realPage.evaluate(() => window.history.state);
      assert(await realPage.locator('#criterion-description-0').inputValue() === 'React', 'review must use the API proposal for this job');
      assert(await realPage.locator('#criterion-aliases-0').inputValue() === 'ReactJS', 'review must preserve suggested aliases');
      await realPage.getByText('Source (Required): “Build accessible interfaces with React.”', { exact: true }).waitFor();
      await realPage.getByText('Source (Preferred): “Use Playwright”', { exact: true }).waitFor();
      await realPage.getByText('Cross-team collaboration', { exact: true }).waitFor();
      await realPage.getByText('Discuss in the interview.', { exact: true }).waitFor();
      await realPage.getByText('Source (Preferred): “collaborate across teams”', { exact: true }).waitFor();
      const approve = realPage.getByRole('button', { name: 'Approve rubric', exact: true });
      const save = realPage.getByRole('button', { name: 'Save rubric draft' });
      assert(await approve.isDisabled(), 'a proposal totaling 100% must be saved before approval');
      assert(mutations.length === 2 && mutations.every(({ pathname }) => pathname === `/api${path}/ai-draft`), 'Generate must only call ai-draft');
      assert(mutations[1].body.requiredQualifications.endsWith('Use TypeScript.') &&
        mutations[1].body.preferredQualifications === context.preferredQualifications &&
        mutations[1].body.responsibilities === context.responsibilities, 'Generate must send the confirmed scoring passages');

      await realPage.goBack();
      await realPage.waitForURL(`${realBaseUrl}${path}/ai#manual-rubric-criteria-heading`);
      const manualCriterion = realPage.locator('#criterion-description-0');
      const requiredQualifications = realPage.getByLabel('Required qualifications');
      await manualCriterion.waitFor();
      assert(await manualCriterion.inputValue() === 'Manual JavaScript', 'Back must restore the unsaved manual criterion');
      assert(await question.inputValue() === 'Describe a project you led.' && !await required.isChecked(),
        'Back must restore unsaved screening questions and their required flags');
      assert(await requiredQualifications.inputValue() === 'Build accessible interfaces with React. Use TypeScript.',
        'Back must restore edited required qualifications');
      assert(mutations.length === 2, 'Generate and Back must not save or approve a rubric');
      await realPage.goForward();
      await realPage.waitForURL(`${realBaseUrl}${path}/ai/review`);
      await realPage.getByRole('heading', { name: 'Review AI rubric draft' }).waitFor();

      await realPage.locator('#criterion-description-0').fill('React development');
      await realPage.locator('#criterion-aliases-0').fill('ReactJS, React.js');
      await realPage.locator('#criterion-weight-1').fill('0');
      assert(await save.isDisabled() && await approve.isDisabled(), 'zero weight must block save and approval');
      await realPage.locator('#criterion-weight-1').fill('29.74');
      await save.click();
      await realPage.waitForURL(`${realBaseUrl}${path}`);
      await realPage.getByText('Total weight: 99.99%', { exact: true }).waitFor();
      assert(await approve.isDisabled(), 'a saved draft totaling 99.99% must block approval');
      assert(JSON.stringify(mutations[2].body.criteria[0]) === JSON.stringify({
        name: 'React development', criterionType: 'required_skill', weight: '70.25', aliases: ['ReactJS', 'React.js'], displayOrder: 1,
      }), 'Save must persist the reviewed edits and aliases using the rubric API shape');

      await realPage.locator('#criterion-weight-1').fill('29.75');
      assert(await approve.isDisabled(), 'corrected weights must be saved before approval');
      await save.click();
      await realPage.getByText('Rubric draft saved.', { exact: false }).waitFor();
      assert(mutations.length === 4 && mutations.slice(2).every(({ method, pathname }) => method === 'PUT' && pathname === `/api${path}`), 'Save must only PUT the draft for this job');
      await approve.click();
      await realPage.getByText('Rubric approved.', { exact: true }).waitFor();
      assert(mutations.length === 5 && mutations[4].method === 'POST' && mutations[4].pathname === `/api${path}/approve`, 'Approve must send a separate POST for this job');
      assert(mutations[4].body?.expectedRubricId === job.rubric.id &&
        mutations[4].body?.expectedRevision === job.rubric.revision - 1,
      'Approve must identify the saved rubric and its revision');
      assert(mutations.every(({ csrf }) => csrf === 'rubric-csrf-fixture'), 'all POST and PUT requests must use the CSRF token from the session');

      // Reopen the original preview after another session has created or updated the rubric.
      for (const baseline of [null, { id: job.rubric.id, revision: job.rubric.revision - 1 }]) {
        await realPage.evaluate(({ state, baseline, path }) => {
          state.usr.baseline = baseline;
          window.history.replaceState(state, '', `${path}/ai/review`);
        }, { state: reviewHistoryState, baseline, path });
        await realPage.reload();
        await save.click();
        await realPage.getByText('Rubric draft changed in another session').waitFor();
        assert(mutations.length === 5, 'A stale AI preview must not overwrite a newer rubric');
        await realPage.getByRole('button', { name: 'Reload latest' }).click();
        await realPage.waitForURL(`${realBaseUrl}${path}`);
        await realPage.getByRole('button', { name: 'Approved', exact: true }).waitFor();
      }

      await realPage.evaluate((state) => {
        window.history.replaceState(state, '', '/jobs/other-job/rubric/ai/review?job=job-ai-real');
      }, reviewHistoryState);
      await realPage.reload();
      await realPage.getByText('Generate a draft for this job before opening the review.').waitFor();
      assert(await realPage.getByRole('link', { name: 'Back to rubric' }).getAttribute('href') === '/jobs/other-job/rubric', 'a draft from another job must be rejected even when the query string matches it');
      assert(unexpected.length === 0, `unexpected real-mode API requests: ${unexpected.join(', ')}`);
    } finally {
      await realContext.close();
      realServer.kill();
    }
  });

  await check('product rubric: approved Draft edits reset to Draft and require re-approval', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-PD/rubric');
    await page.getByRole('button', { name: 'Add criterion' }).click();
    await page.locator('#criterion-description-0').fill('Job-specific skills');
    await page.locator('#criterion-weight-0').fill('100');
    await page.getByRole('button', { name: 'Save rubric draft' }).click();
    await page.getByRole('button', { name: 'Approve rubric' }).click();
    await page.getByText('Rubric approved.').waitFor();
    await page.locator('#criterion-description-0').fill('Updated skills');
    await page.getByRole('button', { name: 'Save rubric draft' }).click();
    await page.getByText('Rubric changes saved. Approval is required again before this rubric can be used.').waitFor();
    await page.getByText('Draft', { exact: true }).first().waitFor();
    assert(await page.getByRole('button', { name: 'Approve rubric' }).isEnabled(), 'saved edit must require a new explicit approval');
    await page.getByRole('button', { name: 'Approve rubric' }).click();
    await page.getByText('Rubric approved.').waitFor();
  });

  await check('product rubric: Draft screening questions retain the required flag after reopening', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-PD/rubric');
    await page.getByRole('button', { name: 'Add question' }).click();
    await page.locator('#screening-question-0').fill('What project best shows your relevant experience?');
    await page.getByLabel('Required').uncheck();
    await page.getByRole('button', { name: 'Save questions' }).click();
    await page.getByText('Screening questions saved.').waitFor();
    await spaGo('/jobs/JOB-PD/rubric');
    assert(!(await page.getByLabel('Required').isChecked()), 'the optional screening question setting should persist');
  });

  await check('product rubric: Published editing creates a draft while the active rubric stays unchanged', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-UIX/rubric');
    const activeRubric = page.getByRole('table', { name: 'Active rubric version 1' });
    await activeRubric.waitFor();
    const activeCriteria = await activeRubric.innerText();
    const save = page.getByRole('button', { name: 'Save rubric draft' });
    assert(await save.count() === 0, 'Published job must require a draft before saving edits');
    const versions = page.getByRole('region', { name: 'Rubric versions' });
    const createDraft = versions.getByRole('button', { name: 'Create rubric draft' });
    await createDraft.click();
    await page.getByRole('heading', { name: 'Edit rubric draft (v2)' }).waitFor();
    const draftCriterion = page.locator('#criterion-description-0');
    assert(await draftCriterion.isEnabled(), 'criteria in the new draft must be editable');
    await draftCriterion.fill('Draft-only criterion');
    await versions.getByText('Unsaved changes', { exact: true }).waitFor();
    await save.click();
    await versions.getByText('Draft v2 saved', { exact: true }).waitFor();
    assert(await activeRubric.innerText() === activeCriteria, 'starting and saving a draft must preserve the active rubric');
    await versions.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Discard draft', exact: true }).click();
    await versions.getByText('No draft in progress', { exact: true }).waitFor();
    assert(await activeRubric.innerText() === activeCriteria, 'discarding the draft must preserve the active rubric');
  });

  await check('product rubric: v1 remains readable with v2 active and draft v3 in progress', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-UIX/rubric');
    const v1 = page.getByRole('table', { name: 'Active rubric version 1' });
    const originalCriteria = await v1.locator('tbody').innerText();
    const createDraft = page.getByRole('button', { name: 'Create rubric draft' });
    await createDraft.click();
    await page.getByRole('heading', { name: 'Edit rubric draft (v2)' }).waitFor();
    await page.locator('#criterion-description-0').fill('New approved criterion');
    await page.getByRole('button', { name: 'Save rubric draft' }).click();
    await page.getByRole('button', { name: 'Approve & apply v2', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve & apply v2', exact: true }).click();
    const v2 = page.getByRole('table', { name: 'Active rubric version 2' });
    await v2.getByText('New approved criterion').waitFor();
    await createDraft.click();
    await page.getByRole('heading', { name: 'Edit rubric draft (v3)' }).waitFor();
    const history = page.getByRole('region', { name: 'Version history' });
    await history.locator('summary').filter({ hasText: /v1.*Approved/ }).click();
    const archived = history.getByRole('table', { name: 'Archived rubric version 1' });
    assert(await archived.locator('tbody').innerText() === originalCriteria, 'v1 criteria and weights must be preserved');
    assert(await v2.isVisible(), 'v2 must stay active while v3 is a draft');
  });

  await check('product rubric: Closed jobs display read-only criteria without a save action', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-PMM/rubric');
    await page.getByText('Rubrics are read-only after job closure.').waitFor();
    assert(await page.getByRole('button', { name: 'Create rubric draft', exact: true }).count() === 0, 'Closed job must not offer a new draft');
    assert(await page.getByRole('button', { name: 'Add criterion' }).count() === 0, 'Closed rubric criteria are read-only');
    assert(await page.getByRole('button', { name: 'Save rubric draft' }).count() === 0, 'Closed rubric must not expose save');
  });

  await check('product rubric: pending saves lock editors, prevent duplicate requests, and preserve drafts on failure', async () => {
    await productLogin();
    await spaGo('/jobs/JOB-PD/rubric');
    if (await page.locator('#criterion-description-0').count() === 0) {
      await page.getByRole('button', { name: 'Add criterion' }).click();
      await page.locator('#criterion-description-0').fill('Pending save criterion');
      await page.locator('#criterion-weight-0').fill('100');
    }
    await page.locator('#criterion-description-0').waitFor();
    await page.evaluate(() => Object.assign(window, {
      __MINITA_MOCK_DELAY_MS__: 3000,
      __MINITA_MOCK_CALLS__: {},
      __MINITA_MOCK_FAILURES__: {},
    }));

    const rubricSave = page.getByRole('button', { name: 'Save rubric draft' });
    await page.locator('#criterion-description-0').fill('Delayed rubric save');
    await rubricSave.click();
    await page.waitForFunction(() => document.querySelector('#criterion-description-0')?.disabled === true);
    assert(await page.locator('#criterion-type-0').isDisabled(), 'criterion type must be disabled while rubric saves');
    assert(await page.locator('#criterion-weight-0').isDisabled(), 'criterion weight must be disabled while rubric saves');
    assert(await page.getByRole('button', { name: 'Add criterion' }).isDisabled(), 'adding criteria must be disabled while rubric saves');
    assert(await page.getByRole('button', { name: 'Remove criterion 1' }).isDisabled(), 'removing criteria must be disabled while rubric saves');
    assert(await page.getByRole('button', { name: 'Approve rubric' }).isDisabled(), 'approval must be blocked while rubric saves');
    await page.locator('form').first().evaluate((form) => { form.requestSubmit(); form.requestSubmit(); });
    await page.waitForFunction(() => [...document.querySelectorAll('[role="status"]')].some((element) => {
      const text = element.textContent ?? '';
      return text.includes('Rubric draft saved.') || text.includes('Rubric changes saved. Approval is required again');
    }));
    assert(await page.evaluate(() => window.__MINITA_MOCK_CALLS__?.updateRubric) === 1, 'duplicate rubric submit must not send another request');
    assert(!(await page.locator('#criterion-description-0').isDisabled()), 'rubric controls must return after successful save');
    assert(!(await page.getByRole('button', { name: 'Add criterion' }).isDisabled()), 'criterion actions must return after successful save');

    await page.evaluate(() => { window.__MINITA_MOCK_FAILURES__ = { updateRubric: 'Mock rubric save failed.' }; });
    await page.locator('#criterion-description-0').fill('Preserve rubric after failure');
    await rubricSave.click();
    await page.getByRole('alert').filter({ hasText: 'Mock rubric save failed.' }).waitFor();
    assert(await page.locator('#criterion-description-0').inputValue() === 'Preserve rubric after failure', 'failed rubric save must preserve entered text');
    assert(!(await page.locator('#criterion-description-0').isDisabled()), 'rubric controls must return after failed save');
    assert(!(await page.getByRole('button', { name: 'Add criterion' }).isDisabled()), 'criterion actions must return after failed save');

    if (await page.locator('#screening-question-0').count() === 0) {
      await page.getByRole('button', { name: 'Add question' }).click();
    }
    const question = page.locator('#screening-question-0');
    await question.fill('Delayed screening question');
    await page.getByRole('button', { name: 'Save questions' }).click();
    await page.waitForFunction(() => document.querySelector('#screening-question-0')?.disabled === true);
    assert(await page.getByRole('checkbox', { name: 'Required' }).first().isDisabled(), 'screening required selector must be disabled while saving');
    assert(await page.getByRole('button', { name: 'Add question' }).isDisabled(), 'adding questions must be disabled while saving');
    assert(await page.getByRole('button', { name: 'Remove question 1' }).isDisabled(), 'removing questions must be disabled while saving');
    assert(await page.getByRole('button', { name: /Saving/ }).last().isDisabled(), 'duplicate question save must be disabled');
    assert(await page.getByRole('button', { name: 'Approve rubric' }).isDisabled(), 'approval must be blocked while questions save');
    await page.getByText('Screening questions saved.').waitFor();
    assert(await page.evaluate(() => window.__MINITA_MOCK_CALLS__?.update) === 1, 'duplicate question save must not send another request');
    assert(!(await question.isDisabled()), 'screening controls must return after successful save');
    assert(!(await page.getByRole('button', { name: 'Add question' }).isDisabled()), 'question actions must return after successful save');

    await page.evaluate(() => { window.__MINITA_MOCK_FAILURES__ = { update: 'Mock question save failed.' }; });
    await question.fill('Preserve question after failure');
    await page.getByRole('button', { name: 'Save questions' }).click();
    await page.getByRole('alert').filter({ hasText: 'Mock question save failed.' }).waitFor();
    assert(await question.inputValue() === 'Preserve question after failure', 'failed question save must preserve entered text');
    assert(!(await question.isDisabled()), 'screening controls must return after failed save');
    assert(!(await page.getByRole('button', { name: 'Add question' }).isDisabled()), 'question actions must return after failed save');
    await page.evaluate(() => {
      delete window.__MINITA_MOCK_DELAY_MS__;
      delete window.__MINITA_MOCK_CALLS__;
      delete window.__MINITA_MOCK_FAILURES__;
    });
  });

  await check('product rubric: each job has an independent rubric instance', async () => {
    await productLogin();
    const createJob = async (title) => {
      await spaGo('/jobs/new');
      await page.locator('#job-title').fill(title);
      await page.locator('#job-location').fill('Remote');
      await page.locator('#job-description-input').fill(`Description for ${title}.`);
      await page.getByRole('button', { name: 'Save as draft' }).click();
      await page.waitForURL(/\/jobs\/mock-job-/);
      const jobId = new URL(page.url()).pathname.split('/').at(-1);
      await spaGo(`/jobs/${jobId}/rubric`);
      await page.getByRole('button', { name: 'Add criterion' }).click();
      await page.locator('#criterion-description-0').fill(`${title} criterion`);
      await page.locator('#criterion-weight-0').fill('100');
      await page.getByRole('button', { name: 'Save rubric draft' }).click();
      return jobId;
    };
    const firstJob = await createJob('Independent Rubric One');
    const secondJob = await createJob('Independent Rubric Two');
    await spaGo(`/jobs/${firstJob}/rubric`);
    await page.locator('#criterion-description-0').waitFor();
    assert(await page.locator('#criterion-description-0').inputValue() === 'Independent Rubric One criterion', 'first job must retain its own rubric');
    await spaGo(`/jobs/${secondJob}/rubric`);
    await page.locator('#criterion-description-0').waitFor();
    assert(await page.locator('#criterion-description-0').inputValue() === 'Independent Rubric Two criterion', 'second job must retain its own rubric');
  });

  await check('login: empty submit shows field errors', async () => {
    await open('/login');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Enter your work email address.').waitFor();
    await page.getByText('Enter your password.').waitFor();
  });

  await check('login: unknown account and incorrect password are rejected', async () => {
    await open('/login');
    await fillByLabel('Work email', 'nobody@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Email or password is incorrect').waitFor();
    assert(new URL(page.url()).pathname === '/login', 'expected invalid credentials to remain on login');
    await fillByLabel('Work email', 'maya.chen@example.com');
    await fillByLabel('Password', 'wrong-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Email or password is incorrect').waitFor();
    assert(new URL(page.url()).pathname === '/login', 'expected a wrong password to remain on login');
  });

  await check('gallery login: rejects wrong password and navigates to the gallery after valid authentication', async () => {
    await open('/screens/SCR-01');
    await fillByLabel('Work email', 'maya.chen@example.com');
    await fillByLabel('Password', 'wrong-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Email or password is incorrect').waitFor();
    assert(new URL(page.url()).pathname === '/screens/SCR-01', 'invalid gallery credentials must not navigate');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/screens/SCR-06');
    await page.getByRole('heading', { name: 'Job postings', exact: true }).waitFor();
  });

  await check('login: recruiter demo account opens dashboard', async () => {
    await open('/login');
    await fillByLabel('Work email', 'maya.chen@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/dashboard');
    await page.getByText('Maya Chen', { exact: true }).waitFor();
  });

  await check('login: first Hiring Manager demo account opens applicants', async () => {
    await open('/login');
    await fillByLabel('Work email', 'lena.fischer@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/applicants');
    await page.getByText('Lena Fischer', { exact: true }).waitFor();
  });

  await check('login: second Hiring Manager demo account opens applicants', async () => {
    await open('/login');
    await fillByLabel('Work email', 'marco.silva@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/applicants');
    await page.getByText('Marco Silva', { exact: true }).waitFor();
  });

  await check('Hiring Manager inbox: Review then ApplicantDetail scorecard buttons open the protected Hiring Manager route', async () => {
    await open('/screens/SCR-01');
    await fillByLabel('Work email', 'marco.silva@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/screens/SCR-04');
    await page.getByRole('link', { name: /Review .*'s application/ }).first().click();
    await page.waitForURL('**/screens/SCR-17*');
    await page.getByRole('link', { name: 'Scorecard', exact: true }).click();
    await page.waitForURL('**/screens/SCR-19*');
    await spaGo('/screens/SCR-17?application=APP-1046');
    await page.getByRole('link', { name: 'Add a scorecard' }).click();
    await page.waitForURL('**/screens/SCR-19*');
  });

  await check('auth: protected jobs redirect to login and reject Hiring Manager access', async () => {
    await open('/jobs/JOB-FE');
    await page.waitForURL('**/login');
    await fillByLabel('Work email', 'lena.fischer@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/access-denied');
    await page.getByText('Your account does not have access').waitFor();
  });

  await check('auth: logout clears the session and returns to login', async () => {
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL('**/login');
    await open('/dashboard');
    await page.waitForURL('**/login');
  });

  await checkRealModeRoutes();

  await check('candidate product routes open directly without staff authentication', async () => {
    await open('/public/jobs/backend-engineer-2026');
    await page.getByText('Job description', { exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Software Engineer (Backend)' }).waitFor();
    const publicText = await page.locator('body').innerText();
    assert(!publicText.includes('Marco Silva') && !publicText.includes('Approved'), 'public job must not expose staff assignments or rubric details');
    assert(new URL(page.url()).pathname === '/public/jobs/backend-engineer-2026', 'seeded public job route should open directly');
    assert(await page.getByRole('link', { name: 'Apply for this job' }).count() === 1, 'Published job should link to the application form');
    await page.getByRole('link', { name: 'Apply for this job' }).click();
    await page.waitForURL('**/public/jobs/backend-engineer-2026/apply');
    await page.getByRole('heading', { name: 'Software Engineer (Backend)' }).waitFor();
    assert(await page.getByRole('button', { name: 'Submit application' }).count() === 1, 'Published /apply route should show the real application form');
    await open('/public/jobs/software-engineer-frontend');
    await page.getByRole('heading', { name: 'Software Engineer (Frontend)' }).waitFor();
    assert(new URL(page.url()).pathname === '/public/jobs/software-engineer-frontend', 'candidate public job route should remain open');
    await open(productApplicationPath);
    await page.getByRole('heading', { name: 'Software Engineer (Frontend)' }).waitFor();
    assert(new URL(page.url()).pathname === productApplicationPath, 'application route should remain open');
    assert(await page.getByRole('button', { name: 'Sign out' }).count() === 0, 'candidate application must not require or create staff authentication');
    await open('/public/jobs/product-designer');
    await page.getByText('This job link is unavailable').waitFor();
    await open('/public/jobs/not-a-real-job');
    await page.getByText('This job link is unavailable').waitFor();
    await open('/public/jobs/product-marketing-manager');
    await page.getByText('This job is closed', { exact: true }).waitFor();
    assert(await page.getByRole('button', { name: 'Applications closed' }).isDisabled(), 'Closed job should not accept applications');
    await open('/public/jobs/product-marketing-manager/apply');
    await page.getByText('Applications are closed', { exact: true }).waitFor();
    assert(await page.getByRole('button', { name: 'Submit application' }).count() === 0, 'direct Closed apply route must not render the form');
    await open('/candidate/tracking');
    await page.getByText('Application status', { exact: true }).first().waitFor();
    assert(new URL(page.url()).pathname === '/candidate/tracking', 'candidate tracking route should remain open');
  });

  await check('product application: public slug loads job data and ordered server questions anonymously', async () => {
    await open(productApplicationPath);
    await page.getByRole('heading', { name: 'Software Engineer (Frontend)' }).waitFor();
    assert(await page.locator('#application-answer-Q-FE-1').count() === 1, 'expected question IDs from the public job response');
    assert(await page.locator('#application-answer-Q-FE-2').count() === 1, 'expected all public screening questions');
    assert(await page.locator('#application-answer-Q-FE-3').count() === 1, 'expected all public screening questions');
    assert(await page.getByLabel('1. Why are you interested in this role?').count() === 1, 'questions should follow API display order');
    assert(new URL(page.url()).pathname.endsWith('/software-engineer-frontend/apply'), 'the API slug must be taken from the route');
  });

  await check('product application: required fields, email, phone, required answers and consent validate', async () => {
    await open(productApplicationPath);
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.getByText('Enter your full name.').first().waitFor();
    await page.getByText('Enter your email address.').first().waitFor();
    await page.getByText('Enter a valid phone number', { exact: false }).first().waitFor();
    await page.getByText('This question is required.').first().waitFor();
    await page.getByText('Attach one PDF CV.').first().waitFor();
    await page.getByText('Confirm the privacy consent before submitting.').first().waitFor();

    await page.locator('#application-full-name').fill('Candidate Example');
    await page.locator('#application-email').fill('invalid-email');
    await page.locator('#application-phone').fill('abc');
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.getByText('Enter a valid email address (255 characters or fewer).').first().waitFor();
    await page.getByText('Enter a valid phone number with at least 7 digits (64 characters or fewer).').first().waitFor();
    assert(new URL(page.url()).pathname === productApplicationPath, 'invalid contact details must not submit');
  });

  await check('product application: validation summary focuses once and never steals focus while typing', async () => {
    await open(productApplicationPath);
    await page.getByRole('button', { name: 'Submit application' }).click();
    const summary = page.locator('#application-error-summary');
    await summary.waitFor();
    assert(await page.evaluate(() => document.activeElement?.id) === 'application-error-summary', 'failed submit should focus the error summary once');
    const fullName = page.locator('#application-full-name');
    await fullName.click();
    await page.keyboard.type('Taylor Example', { delay: 20 });
    assert(await fullName.inputValue() === 'Taylor Example', 'typing should remain in the Full name field as error count changes');
    assert(await page.evaluate(() => document.activeElement?.id) === 'application-full-name', 'error count changes must not steal focus from the active field');
  });

  await check('product application: file type, multiple-file and exact 5,000,000-byte boundary', async () => {
    await open(productApplicationPath);
    await fillProductApplication(page);
    await page.setInputFiles('#application-cv', { name: 'synthetic-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not a pdf') });
    await page.getByText('That file is not a PDF. Attach one PDF file.').waitFor();
    await page.setInputFiles('#application-cv', [
      { name: 'first.pdf', mimeType: 'application/pdf', buffer: syntheticPdf },
      { name: 'second.pdf', mimeType: 'application/pdf', buffer: syntheticPdf },
    ]);
    await page.getByText('Select exactly one PDF file.').waitFor();
    const tooLarge = Buffer.alloc(5_000_001);
    syntheticPdf.copy(tooLarge, 0, 0, 5);
    await page.setInputFiles('#application-cv', { name: 'too-large.pdf', mimeType: 'application/pdf', buffer: tooLarge });
    await page.getByText('That file exceeds the 5,000,000-byte limit.').waitFor();

    const atLimit = Buffer.alloc(5_000_000);
    syntheticPdf.copy(atLimit, 0, 0, 5);
    await page.setInputFiles('#application-cv', { name: 'at-limit.pdf', mimeType: 'application/pdf', buffer: atLimit });
    await page.getByText('at-limit.pdf', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.getByRole('heading', { name: 'Application received' }).waitFor();
    await page.getByText('MOCK-APP-000001', { exact: true }).waitFor();
  });

  await check('product application: backend field errors map by question ID and retain entered data', async () => {
    await open(productApplicationPath);
    await fillProductApplication(page);
    await setApplicationMockHooks(page, { errors: { submit: {
      status: 422,
      body: {
        code: 'VALIDATION_ERROR', message: 'The server rejected these fields.',
        fieldErrors: {
          fullName: 'Server full-name error.', email: 'Server email error.', phone: 'Server phone error.',
          consent: 'Server consent error.', cv: 'Server CV error.', 'answers.Q-FE-2': 'Server error for question two.',
          internalField: 'Unmapped backend error.',
        },
      },
    } } });
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.getByText('Server full-name error.').first().waitFor();
    await page.getByText('Server email error.').first().waitFor();
    await page.getByText('Server phone error.').first().waitFor();
    await page.getByText('Server consent error.').first().waitFor();
    await page.getByText('Server CV error.').first().waitFor();
    await page.getByText('Server error for question two.').first().waitFor();
    await page.getByText('internalField: Unmapped backend error.').waitFor();
    assert(await page.evaluate(() => document.activeElement?.id) === 'application-error-summary', 'an API validation response should focus its summary once');
    assert(await page.locator('#application-full-name').inputValue() === 'Candidate Example', 'server errors must preserve contact values');
    assert(await page.locator('#application-email').inputValue() === 'candidate.apply@example.com', 'server errors must preserve email');
    assert(await page.locator('#application-answer-Q-FE-2').inputValue() === 'Synthetic answer 2 for this application.', 'question error must map to its actual question ID');
    assert(await page.locator('#application-cv').evaluate((input) => input.files?.[0]?.name) === undefined, 'a backend CV validation error should require selecting a replacement');
  });

  await check('product application: duplicate, invalid PDF, storage, job-state and network errors are explicit', async () => {
    await open(productApplicationPath);
    await fillProductApplication(page);
    const injected = async (status, code, message, fieldErrors = {}) => {
      await setApplicationMockHooks(page, { errors: { submit: { status, body: { code, message, fieldErrors } } } });
      await page.getByRole('button', { name: 'Submit application' }).click();
      return page.getByRole('alert').filter({ hasText: message });
    };
    await (await injected(409, 'DUPLICATE_ACTIVE_APPLICATION', 'An active application already exists for this email and job.')).waitFor();
    await page.getByText('You already applied to this job').waitFor();
    await page.locator('#application-email').fill('candidate.retry@example.com');
    await (await injected(422, 'INVALID_PDF', 'Upload one readable PDF with selectable text.', { cv: 'Replace this PDF.' })).waitFor();
    await page.getByText('Replace this PDF.').first().waitFor();
    assert(await page.locator('#application-cv').evaluate((input) => input.files?.length) === 0, 'INVALID_PDF must clear the rejected file');
    await fillProductApplication(page, { email: 'candidate.storage@example.com' });
    await (await injected(503, 'CV_STORAGE_UNAVAILABLE', 'Could not save the CV. Try again.')).waitFor();
    assert(await page.locator('#application-full-name').inputValue() === 'Candidate Example', 'storage errors must preserve candidate input');
    assert(await page.locator('#application-cv').evaluate((input) => input.files?.[0]?.name) === 'synthetic-cv.pdf', 'storage errors must retain the selected CV');
    await (await injected(0, 'NETWORK_ERROR', 'The API could not be reached. Check your connection and try again.')).waitFor();
    await page.getByText('We have not retried it automatically.').waitFor();
    await setApplicationMockHooks(page, { errors: { submit: { status: 409, body: { code: 'JOB_NOT_ACCEPTING_APPLICATIONS', message: 'This job cannot accept applications.' } } } });
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.getByText('Applications are closed', { exact: true }).waitFor();

    await open('/public/jobs/product-marketing-manager/apply');
    await page.getByText('This job is closed and no longer accepts applications.').waitFor();
    assert(await page.getByRole('button', { name: 'Submit application' }).count() === 0, 'Closed jobs must not expose submission');
    await open('/public/jobs/unknown-synthetic-job/apply');
    await page.getByText('Job not found').waitFor();
    await open('/candidate/application-submitted');
    await page.getByRole('heading', { name: 'Confirmation unavailable' }).waitFor();
    assert(await page.getByText('MOCK-APP-000001', { exact: true }).count() === 0, 'direct confirmation route must not invent a receipt');
  });

  await check('product application: delayed submission locks controls and prevents duplicate requests', async () => {
    await open(productApplicationPath);
    await fillProductApplication(page, { email: 'candidate.delayed@example.com' });
    await setApplicationMockHooks(page, { delay: 3000, calls: {}, errors: {} });
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.waitForFunction(() => document.querySelector('#application-full-name')?.matches(':disabled'));
    for (const id of ['application-full-name', 'application-email', 'application-phone', 'application-cv']) {
      assert(await page.locator(`#${id}`).isDisabled(), `${id} must be disabled while submitting`);
    }
    for (const answer of await page.locator('textarea[id^="application-answer-"]').all()) {
      assert(await answer.isDisabled(), 'screening answers must be disabled while submitting');
    }
    assert(await page.getByRole('checkbox', { name: /I consent to my data/ }).isDisabled(), 'privacy consent must be disabled while submitting');
    assert(await page.getByRole('button', { name: 'Submitting…' }).isDisabled(), 'submit button must be disabled while pending');
    await page.locator('form').evaluate((form) => { form.requestSubmit(); form.requestSubmit(); });
    await page.getByRole('heading', { name: 'Application received' }).waitFor();
    assert(await page.evaluate(() => window.__MINITA_APPLICATION_MOCK_CALLS__?.submit) === 1, 'duplicate submission must make one request');
    await page.getByText('MOCK-APP-000001', { exact: true }).waitFor();
    await page.getByText('Queued', { exact: true }).waitFor();
    await page.getByText('Queued does not mean it has been sent or delivered.').waitFor();
    assert(!new URL(page.url()).search, 'confirmation must not put application identifiers in the URL');
    const body = await page.locator('body').innerText();
    assert(!body.includes('Candidate Example') && !body.includes('candidate.delayed@example.com'), 'confirmation must not expose submitted PII');
  });

  await check('product application: real API mode verifies multipart requests, responses and receipt navigation by visit', async () => {
    apiServer = spawn(
      process.execPath,
      [viteBin, '--host', '127.0.0.1', '--port', '4174', '--strictPort'],
      { cwd: appRoot, stdio: 'ignore', env: { ...process.env, VITE_API_MODE: 'real' } },
    );
    const apiBaseUrl = 'http://127.0.0.1:4174';
    const qaJobPath = '/public/jobs/qa-role';
    const qaApplyPath = `${qaJobPath}/apply`;
    const qaPostUrl = `${apiBaseUrl}/api${qaJobPath}/applications`;
    const apiStartedAt = Date.now();
    for (;;) {
      try {
        const response = await fetch(apiBaseUrl);
        if (response.ok) break;
      } catch { /* Wait for Vite to bind. */ }
      if (Date.now() - apiStartedAt > 30000) throw new Error('Real-mode Vite server did not start');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const apiContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const apiPage = await apiContext.newPage();
    let postCalls = 0;
    let getCalls = 0;
    const getUrls = [];
    let postResult = {
      status: 201,
      body: { applicationId: 'server-app-id', referenceCode: 'APP-2026-SYNTHETIC', emailDeliveryStatus: 'Queued' },
    };
    let postResponseGate = null;
    let firstRequestDetails = null;
    await apiPage.route('**/api/public/jobs/qa-role', async (route) => {
      getCalls += 1;
      getUrls.push(route.request().url());
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        id: 'job-internal-test-id', slug: 'qa-role', title: 'Synthetic QA Role', department: 'Testing',
        location: 'Remote', employmentType: 'Contract', status: 'Published', description: 'Synthetic public role.',
        screeningQuestions: [
          { id: 'sq_required', prompt: 'Required question?', isRequired: true, displayOrder: 2 },
          { id: 'sq_optional', prompt: 'Optional question?', isRequired: false, displayOrder: 1 },
        ],
      }) });
    });
    await apiPage.route(qaPostUrl, async (route) => {
      postCalls += 1;
      const { status, body: responseBody } = postResult;
      const responseGate = postResponseGate;
      const request = route.request();
      if (postCalls === 1) {
        const headers = await request.allHeaders();
        const contentType = headers['content-type'] ?? '';
        const boundary = contentType.match(/boundary=([^;]+)/)?.[1];
        const body = request.postDataBuffer()?.toString('latin1') ?? '';
        const answerPayload = body.match(/name="answers"\r\n\r\n([^\r]*)/)?.[1];
        firstRequestDetails = { url: request.url(), method: request.method(), contentType, boundary, body, answerPayload, csrf: headers['x-csrf-token'] };
      }
      if (status === 0) {
        await route.abort('failed');
        return;
      }
      if (responseGate) await responseGate;
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(responseBody) });
    });

    try {
      // qa-role is deliberately absent from demo fixtures; exercise the actual browser round trip.
      await apiPage.goto(`${apiBaseUrl}/public/jobs/qa-role`, { waitUntil: 'networkidle' });
      await apiPage.waitForSelector('html[data-app-ready="true"]');
      await apiPage.getByRole('heading', { name: 'Synthetic QA Role' }).waitFor();
      await apiPage.getByText('Synthetic public role.', { exact: true }).waitFor();
      assert(new URL(apiPage.url()).pathname === '/public/jobs/qa-role', 'synthetic public role page should open at its own slug');
      await apiPage.getByRole('link', { name: 'Apply for this job' }).click();
      await apiPage.waitForURL('**/public/jobs/qa-role/apply');
      await apiPage.waitForSelector('html[data-app-ready="true"]');
      await apiPage.getByRole('heading', { name: 'Synthetic QA Role' }).waitFor();
      assert(await apiPage.locator('#application-answer-sq_optional').count() === 1, 'real public response optional question was not rendered');
      assert(await apiPage.locator('#application-answer-sq_required').count() === 1, 'real public response required question was not rendered');
      const descriptionLink = apiPage.getByRole('link', { name: 'Read the full job description' });
      assert(new URL(await descriptionLink.getAttribute('href'), apiBaseUrl).pathname === '/public/jobs/qa-role', 'form description link must return to the same actual route slug');
      await descriptionLink.click();
      await apiPage.waitForURL('**/public/jobs/qa-role');
      await apiPage.getByRole('heading', { name: 'Synthetic QA Role' }).waitFor();
      await apiPage.getByText('Synthetic public role.', { exact: true }).waitFor();
      assert(new URL(apiPage.url()).pathname === '/public/jobs/qa-role', 'full description navigation must retain the original slug');
      await apiPage.getByRole('link', { name: 'Apply for this job' }).click();
      await apiPage.waitForURL('**/public/jobs/qa-role/apply');
      await apiPage.getByRole('heading', { name: 'Synthetic QA Role' }).waitFor();
      await fillProductApplication(apiPage);
      await apiPage.locator('#application-answer-sq_optional').fill('');
      await apiPage.locator('#application-answer-sq_required').fill('Synthetic required answer.');
      await apiPage.getByRole('button', { name: 'Submit application' }).click();
      await apiPage.getByText('APP-2026-SYNTHETIC', { exact: true }).waitFor();
      assert(new URL(apiPage.url()).pathname === '/candidate/application-submitted', 'HTTP 201 on the original form should open the receipt');
      assert(getCalls >= 1 && getUrls.every((url) => url.endsWith('/api/public/jobs/qa-role')), 'the public GET endpoint must use the route slug');
      assert(firstRequestDetails?.url === 'http://127.0.0.1:4174/api/public/jobs/qa-role/applications', 'POST must use the public slug, not the job ID');
      assert(firstRequestDetails.method === 'POST', 'application submission must use POST');
      assert(firstRequestDetails.contentType.startsWith('multipart/form-data; boundary='), 'browser must generate the multipart boundary');
      assert(firstRequestDetails.boundary && firstRequestDetails.body.includes(`--${firstRequestDetails.boundary}`), 'multipart body boundary must match Content-Type');
      assert(firstRequestDetails.body.includes('name="fullName"') && firstRequestDetails.body.includes('Candidate Example'), 'fullName multipart field is missing');
      assert(firstRequestDetails.body.includes('name="email"') && firstRequestDetails.body.includes('candidate.apply@example.com'), 'email multipart field is missing');
      assert(firstRequestDetails.body.includes('name="phone"') && firstRequestDetails.body.includes('+1 202 555 0134'), 'phone multipart field is missing');
      assert(firstRequestDetails.body.includes('name="consent"') && firstRequestDetails.body.includes('true'), 'consent multipart field is missing');
      assert(firstRequestDetails.body.includes('name="cv"; filename="synthetic-cv.pdf"'), 'actual PDF file part is missing');
      assert(firstRequestDetails.csrf === undefined, 'anonymous application POST must not require staff CSRF');
      const answers = JSON.parse(firstRequestDetails.answerPayload);
      assert(answers.length === 2 && answers[0].questionId === 'sq_optional' && answers[0].answer === '', 'optional answer must use its actual question ID and may be blank');
      assert(answers[1].questionId === 'sq_required' && answers[1].answer === 'Synthetic required answer.', 'required answer must use its actual question ID');
      await apiPage.getByText('Queued', { exact: true }).waitFor();

      postResult = { status: 422, body: { code: 'VALIDATION_ERROR', message: 'Check the application form.', fieldErrors: { 'answers.sq_required': 'Server rejected this answer.' } } };
      await apiPage.goto(`${apiBaseUrl}/public/jobs/qa-role/apply`, { waitUntil: 'networkidle' });
      await fillProductApplication(apiPage);
      await apiPage.locator('#application-answer-sq_optional').fill('');
      await apiPage.locator('#application-answer-sq_required').fill('Another synthetic answer.');
      await apiPage.getByRole('button', { name: 'Submit application' }).click();
      await apiPage.getByText('Server rejected this answer.').first().waitFor();
      assert(new URL(apiPage.url()).pathname.endsWith('/apply'), 'backend validation errors must keep the candidate on the form');

      postResult = { status: 409, body: { code: 'DUPLICATE_ACTIVE_APPLICATION', message: 'An active application already exists for this email and job.' } };
      await apiPage.locator('#application-answer-sq_required').fill('Corrected synthetic answer.');
      await apiPage.getByRole('button', { name: 'Submit application' }).click();
      await apiPage.getByText('You already applied to this job').waitFor();
      assert(new URL(apiPage.url()).pathname.endsWith('/apply'), 'duplicate response must not show confirmation');

      postResult = { status: 200, body: { applicationId: 'not-created', referenceCode: 'MUST-NOT-BE-RECEIPTED', emailDeliveryStatus: 'Queued' } };
      await apiPage.locator('#application-email').fill('candidate.unexpected-status@example.com');
      await apiPage.getByRole('button', { name: 'Submit application' }).click();
      await apiPage.getByText('expected HTTP 201', { exact: false }).waitFor();
      assert(new URL(apiPage.url()).pathname.endsWith('/apply'), 'non-201 response must keep the form available');
      assert(await apiPage.getByText('MUST-NOT-BE-RECEIPTED', { exact: true }).count() === 0, 'HTTP 200 must never render a successful receipt');
      assert(await apiPage.locator('#application-full-name').inputValue() === 'Candidate Example', 'unexpected status should preserve entered form values');

      postResult = { status: 0, body: {} };
      await apiPage.locator('#application-email').fill('candidate.network@example.com');
      await apiPage.getByRole('button', { name: 'Submit application' }).click();
      await apiPage.getByText('We have not retried it automatically.').waitFor();
      assert(postCalls === 5, 'an ambiguous network failure must not trigger an automatic retry');

      postResult = { status: 201, body: { applicationId: 'late-server-id', referenceCode: 'LATE-RECEIPT', emailDeliveryStatus: 'Queued' } };
      for (const reopen of [false, true]) {
        await apiPage.goto(`${apiBaseUrl}${qaApplyPath}`, { waitUntil: 'networkidle' });
        await fillProductApplication(apiPage);
        const { promise, resolve: releaseResponse } = Promise.withResolvers();
        postResponseGate = promise;
        try {
          const requestStarted = apiPage.waitForRequest(qaPostUrl);
          await apiPage.getByRole('button', { name: 'Submit application' }).click();
          await requestStarted;
          await apiPage.getByRole('link', { name: 'Back to the job' }).click();
          await apiPage.waitForURL(`${apiBaseUrl}${qaJobPath}`);
          const applyLink = apiPage.getByRole('link', { name: 'Apply for this job' });
          await applyLink.waitFor();
          if (reopen) {
            await applyLink.click();
            await apiPage.waitForURL(`${apiBaseUrl}${qaApplyPath}`);
            await apiPage.locator('#application-full-name').fill('New form visit');
          }

          const responseReceived = apiPage.waitForResponse((response) => response.url() === qaPostUrl && response.status() === 201);
          releaseResponse();
          const response = await responseReceived;
          assert(await response.finished() === null, 'the browser should receive the delayed 201 after leaving the original form');
          await apiPage.waitForLoadState('networkidle');
          const expectedPath = reopen ? qaApplyPath : qaJobPath;
          assert(new URL(apiPage.url()).pathname === expectedPath, `late HTTP 201 should keep the browser at ${expectedPath}`);
          if (reopen) {
            assert(await apiPage.locator('#application-full-name').inputValue() === 'New form visit', 'late HTTP 201 should preserve input on the reopened form');
          } else {
            assert(await applyLink.isVisible(), 'the public job page should still offer Apply after the late 201');
          }
        } finally {
          releaseResponse();
          postResponseGate = null;
        }
      }
      assert(postCalls === 7, 'leaving or reopening the form should not resubmit the application');
    } finally {
      await apiContext.close();
      apiServer.kill();
      apiServer = null;
    }
  });

  await check('applicant inbox: anonymous access redirects to login', async () => {
    await open('/applicants');
    await page.waitForURL('**/login');
  });

  await check('applicant inbox: Recruiter can search by name and email, combine filters, sort, paginate and clear', async () => {
    await productLogin();
    await spaGo('/applicants');
    await page.getByText('Taylor Example', { exact: true }).waitFor();
    await fillByLabel('Search applicants', 'taylor@example.test');
    await page.getByText('Showing 1 of 1 applications').waitFor();
    await fillByLabel('Search applicants', 'Taylor');
    await page.getByText('Taylor Example', { exact: true }).waitFor();
    await selectMuiOption(page, 'Job', 'JOB-FE', 'Software Engineer (Frontend)');
    await selectMuiOption(page, 'Application status', 'Shortlisted');
    await page.getByText('Showing 1 of 1 applications').waitFor();
    await selectMuiOption(page, 'Sort by', 'oldest', 'Oldest first');
    await selectMuiOption(page, 'Rows per page', '1');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.getByText('Showing 1 of 8 applications').waitFor();
    await page.getByRole('button', { name: 'Next page' }).click();
    await page.getByText('Page 2 of 8').waitFor();
  });

  await check('applicant inbox: Hiring Manager sees scoped totals and assigned Shortlisted rows only', async () => {
    await productLogin('marco.silva@example.com');
    await spaGo('/applicants');
    await page.getByText('Taylor Example', { exact: true }).waitFor();
    await page.getByText('Casey Demo', { exact: true }).waitFor();
    await page.getByText('Showing 2 of 2 applications').waitFor();
    assert(await page.getByText('Morgan Sample', { exact: true }).count() === 0, 'non-Shortlisted applicant leaked into HM list');
    await page.getByRole('link', { name: 'Open applicant Taylor Example' }).click();
    await page.waitForURL('**/applicants/APP-DEMO-001');
    await page.getByRole('heading', { name: 'Taylor Example' }).waitFor();
  });

  await check('applicant inbox: Matching score orders completed scores and unscored states across pages', async () => {
    await productLogin();
    await spaGo('/applicants');
    await page.getByText('Showing 8 of 8 applications').waitFor();
    await selectMuiOption(page, 'Rows per page', '5');
    await selectMuiOption(page, 'Sort by', 'match_score', 'Matching score');
    const table = page.getByRole('table', { name: 'Applicant inbox results' });
    await table.getByRole('row').nth(1).getByText('Casey Demo', { exact: true }).waitFor();
    const names = ['Casey Demo', 'Robin Sample', 'Taylor Example', 'Morgan Sample', 'Riley Mock'];
    const labels = await table.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('aria-label')));
    assert(labels.join('|') === names.map((name) => `Open applicant ${name}`).join('|'), 'expected completed scores descending, then unscored rows');
    for (const [name, state, score] of [['Taylor Example', 'Completed', '0%'], ['Morgan Sample', 'Pending', 'N/A'], ['Riley Mock', 'Failed', 'N/A']]) {
      const row = table.getByRole('row').filter({ hasText: name });
      await row.getByText(state, { exact: true }).waitFor();
      await row.getByText(score, { exact: true }).waitFor();
    }
    await page.getByRole('button', { name: 'Next page' }).click();
    await page.getByText('Page 2 of 2').waitFor();
    const nextLabels = await table.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('aria-label')));
    assert(nextLabels.join('|') === 'Open applicant Jamie Fiction|Open applicant Avery Placeholder|Open applicant Quinn Example', 'expected remaining unscored rows on page two');
  });

  await check('applicant inbox: empty filtered result, API failure and retry states render', async () => {
    await productLogin();
    await page.evaluate(() => { window.__MINITA_APPLICANT_MOCK_FAILURES__ = { list: { status: 503, body: { code: 'SERVICE_UNAVAILABLE', message: 'Synthetic list failure.' } } }; });
    await spaGo('/applicants');
    await page.getByText('Synthetic list failure.').waitFor();
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByText('Showing 8 of 8 applications').waitFor();
    await fillByLabel('Search applicants', 'nobody@example.test');
    await page.getByText('No applications match these filters').waitFor();
  });

  await check('applicant inbox: empty inbox and stale search response are handled', async () => {
    await productLogin();
    await setApplicantMockHooks(page, { empty: true });
    await spaGo('/applicants');
    await page.getByText('No applications in your inbox').waitFor();
    await setApplicantMockHooks(page, { queryDelays: { Taylor: 500, Morgan: 10 } });
    await fillByLabel('Search applicants', 'Taylor');
    await fillByLabel('Search applicants', 'Morgan');
    await page.getByText('Morgan Sample', { exact: true }).waitFor();
    await page.waitForTimeout(600);
    assert(await page.getByText('Morgan Sample', { exact: true }).count() === 1, 'the stale Taylor result replaced the latest search response');
    assert(await page.getByText('Taylor Example', { exact: true }).count() === 0, 'stale search result was rendered after the latest result');
    await setApplicantMockHooks(page);
  });

  await check('applicant detail: exact IDs, answers, Closed-job access, matching states and server-permitted status action', async () => {
    await productLogin();
    const matching = page.getByRole('region', { name: 'Matching result' });
    await spaGo('/applicants/APP-DEMO-001');
    await page.getByRole('heading', { name: 'Taylor Example' }).waitFor();
    await matching.getByText('0%', { exact: true }).waitFor();
    await matching.getByText(/^Completed · Rubric v/).waitFor();
    await page.getByText('Synthetic answer about frontend experience.').first().waitFor();
    await page.getByRole('group', { name: 'Application status' }).waitFor();
    await page.getByRole('link', { name: 'Internal notes' }).waitFor();
    await page.getByRole('link', { name: 'Human scorecard' }).waitFor();
    await spaGo('/applicants/APP-DEMO-003');
    await matching.getByText('78%', { exact: true }).waitFor();
    const criteria = matching.getByRole('list', { name: 'Criterion evidence' }).getByRole('listitem');
    await criteria.nth(0).getByRole('heading', { name: 'Example relevant experience' }).waitFor();
    await criteria.nth(0).getByText('Experience · Weight 25% · Matched').waitFor();
    await criteria.nth(0).getByText('Synthetic evidence from this mock applicant fixture.').waitFor();
    await criteria.nth(1).getByRole('heading', { name: 'Example preferred skill' }).waitFor();
    await criteria.nth(1).getByText('Preferred skill · Weight 15% · Missing').waitFor();
    await criteria.nth(1).getByText('No evidence found.').waitFor();
    await spaGo('/applicants/APP-DEMO-002');
    await matching.getByText('Matching is pending').waitFor();
    await matching.getByText('Matching score: N/A').waitFor();
    assert(await criteria.count() === 0, 'Pending should not show criterion evidence');
    await spaGo('/applicants/APP-DEMO-004');
    await matching.getByText('Matching failed').waitFor();
    await matching.getByText('Matching score: N/A').waitFor();
    assert(await criteria.count() === 0, 'Failed should not show criterion evidence');
    await spaGo('/applicants/APP-DEMO-005');
    await page.getByText('Job: Closed', { exact: true }).waitFor();
    const terminalOptions = page.getByRole('group', { name: 'Application status' }).getByRole('button');
    assert(await terminalOptions.count() === 5, 'terminal application must show the five statuses');
    for (const option of await terminalOptions.all()) {
      assert(await option.isDisabled(), 'terminal application exposes an enabled transition');
    }
    await spaGo('/applicants/does-not-exist');
    await page.getByRole('heading', { name: 'Applicant not found' }).waitFor();
  });

  await check('UC-07 status: Cancel preserves data, Confirm persists one event, and inbox reloads', async () => {
    await productLogin();
    await spaGo('/applicants/APP-DEMO-002');
    await page.getByText('No status changes yet.').waitFor();
    const statuses = page.getByRole('group', { name: 'Application status' });
    assert(await statuses.getByRole('button').count() === 5, 'all five statuses must be visible');
    const applied = statuses.getByRole('button', { name: 'Applied', exact: true });
    assert(await applied.getAttribute('aria-current') === 'step' && await applied.isDisabled(), 'Applied must be marked as the current status');
    assert(await statuses.getByRole('button', { name: 'Shortlisted' }).isDisabled(), 'Applied cannot skip review');
    assert(await statuses.getByRole('button', { name: 'Hired' }).isDisabled(), 'Applied cannot skip to Hired');
    assert(await statuses.getByRole('button', { name: 'Rejected' }).isEnabled(), 'Applied can be rejected');
    await setApplicantMockHooks(page);
    const underReview = statuses.getByRole('button', { name: 'Under Review' });
    const dialog = page.getByRole('dialog');
    await underReview.click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByText('No status changes yet.').waitFor();
    assert(await page.evaluate(() => !window.__MINITA_APPLICANT_MOCK_CALLS__.updateStatus), 'Cancel called the status API');
    await page.getByText('Current status: Applied. Choose a new status.').waitFor();
    await underReview.click();
    await dialog.getByRole('button', { name: 'Confirm change' }).click();
    await page.getByText('Status updated to Under Review.').waitFor();
    await page.getByText('Applied → Under Review', { exact: true }).waitFor();
    assert(await page.evaluate(() => {
      const calls = window.__MINITA_APPLICANT_MOCK_CALLS__;
      return calls.updateStatus === 1 && calls.detail > 0 && calls.history > 0;
    }), 'Confirm must call the mutation once and refresh both detail and history');
    await page.reload();
    // The explicit mock auth session is in memory and must be reestablished after reload.
    await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
    await fillByLabel('Work email', 'maya.chen@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const event = page.getByRole('listitem').filter({ hasText: 'Applied → Under Review' });
    await event.waitFor();
    assert(await event.count() === 1 && await event.locator('time[datetime]').count() === 1, 'reload must display exactly one timestamped event');
    await page.getByRole('link', { name: 'Back to inbox' }).click();
    await page.getByRole('row').filter({ hasText: 'Morgan Sample' }).getByText('Under Review', { exact: true }).waitFor();
  });

  await check('UC-07 status: Hiring Manager can read scoped history but cannot open status editing', async () => {
    await productLogin('marco.silva@example.com');
    await spaGo('/applicants/APP-DEMO-001');
    await page.getByRole('heading', { name: 'Status history' }).waitFor();
    await page.getByText('No status changes yet.').waitFor();
    assert(await page.getByRole('group', { name: 'Application status' }).count() === 0, 'Hiring Manager has a status action');
    await spaGo('/applicants/APP-DEMO-001/status');
    await page.getByRole('heading', { name: 'Page not found', exact: true }).waitFor();
  });

  await check('applicant detail: Hiring Manager is forbidden from unassigned or non-Shortlisted applicants', async () => {
    await productLogin('marco.silva@example.com');
    await spaGo('/applicants/APP-DEMO-002');
    await page.getByRole('heading', { name: 'Applicant access denied' }).waitFor();
  });

  await check('applicant notes: Recruiter can read and add a note only to the selected applicant', async () => {
    await productLogin();
    await spaGo('/applicants/APP-DEMO-001');
    await page.getByRole('link', { name: 'Internal notes' }).click();
    await page.waitForURL('**/applicants/APP-DEMO-001/notes');
    await page.getByText('Synthetic note: confirm availability at the next interview.').waitFor();
    const text = 'Schedule a mock interview next week.';
    const note = page.getByRole('textbox', { name: 'Note', exact: false });
    const add = page.getByRole('button', { name: 'Add note' });
    await note.fill('   ');
    assert(await add.isDisabled(), 'blank notes must not be saved');
    await note.fill(`  ${text}  `);
    await add.click();
    await page.getByText('Note saved. The official status is unchanged.').waitFor();
    await page.getByText(text, { exact: true }).waitFor();
    await page.getByText('Shortlisted', { exact: true }).waitFor();

    await spaGo('/applicants/APP-DEMO-002/notes');
    await page.getByRole('heading', { name: 'Morgan Sample' }).waitFor();
    await page.getByText('No notes yet.', { exact: false }).waitFor();
    assert(await page.getByText(text, { exact: true }).count() === 0, 'note leaked into another applicant');
    await spaGo('/applicants/APP-DEMO-001/notes');
    await page.getByText(text, { exact: true }).waitFor();
  });

  async function rateProductScorecard() {
    const ratings = [
      ['Communication & Clarity', 1],
      ['Craft & Quality', 5],
      ['Collaboration', 3],
      ['Ownership & Initiative', 4],
    ];
    for (const [criterion, value] of ratings) {
      const radios = page.getByRole('group', { name: criterion, exact: true }).getByRole('radio');
      await radios.first().waitFor();
      assert(await radios.count() === 5, `${criterion} should offer five ratings`);
      await radios.nth(value - 1).check();
    }
  }

  await check('applicant scorecard: Recruiter can save ratings with optional comments and recommendation', async () => {
    await productLogin();
    await spaGo('/applicants/APP-DEMO-001');
    await page.getByRole('link', { name: 'Human scorecard' }).click();
    await page.waitForURL('**/applicants/APP-DEMO-001/scorecard');
    const save = page.getByRole('button', { name: 'Save scorecard' });
    await save.click();
    await page.getByText('Rate 4 more criteria', { exact: true }).waitFor();
    await rateProductScorecard();
    await save.click();
    await page.getByText('Scorecard saved. The application status is unchanged.').waitFor();
    await page.getByText('Shortlisted', { exact: true }).waitFor();
    const comments = page.getByRole('textbox', { name: 'Supporting comments (optional)' });
    const recommendation = page.getByRole('combobox', { name: 'Recommendation (optional)' });
    await comments.fill('Recruiter mock comments.');
    await recommendation.click();
    await page.getByRole('option', { name: 'Need Discussion' }).click();
    await save.click();
    await page.getByRole('link', { name: 'Back to applicant' }).click();
    await page.getByRole('link', { name: 'Human scorecard' }).click();
    await page.getByText(/Last saved/).waitFor();
    assert(await comments.inputValue() === 'Recruiter mock comments.', 'optional comments were not saved');
    await recommendation.filter({ hasText: 'Need Discussion' }).waitFor();
    assert(await page.getByRole('radio', { name: '1 Needs improvement' }).first().isChecked(), 'rating did not survive reopening');
  });

  await check('applicant scorecard: Hiring Manager needs an assigned Shortlisted applicant, comments and one recommendation', async () => {
    await productLogin('marco.silva@example.com');
    for (const applicationId of ['APP-DEMO-002', 'APP-DEMO-004']) {
      await spaGo(`/hiring-manager/applicants/${applicationId}/scorecard`);
      await page.getByRole('heading', { name: 'Applicant access denied' }).waitFor();
      assert(await page.getByRole('button', { name: 'Save scorecard' }).count() === 0, 'out-of-scope scorecard can be edited');
    }
    await spaGo('/applicants/APP-DEMO-001/notes');
    await page.waitForURL('**/access-denied');
    await spaGo('/applicants/APP-DEMO-001');
    await page.getByRole('heading', { name: 'Taylor Example' }).waitFor();
    assert(await page.getByRole('link', { name: 'Internal notes' }).count() === 0, 'Hiring Manager sees the notes link');
    await page.getByRole('link', { name: 'Human scorecard' }).click();
    await page.waitForURL('**/hiring-manager/applicants/APP-DEMO-001/scorecard');
    await rateProductScorecard();
    const save = page.getByRole('button', { name: 'Save scorecard' });
    const comments = page.getByRole('textbox', { name: 'Supporting comments' });
    await comments.fill('   ');
    await save.click();
    const summary = page.getByText('Complete the required fields', { exact: true }).locator('..');
    await summary.getByText('Enter supporting comments.').waitFor();
    await summary.getByText('Choose one recommendation.').waitFor();
    await comments.fill('Hiring Manager mock comments.');
    await save.click();
    await summary.getByText('Choose one recommendation.').waitFor();
    await page.getByRole('combobox', { name: 'Recommendation' }).click();
    await page.getByRole('option', { name: 'Recommend Hire' }).click();
    await save.click();
    await page.getByText('Scorecard saved. The application status is unchanged.').waitFor();
    await page.getByText('Shortlisted', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Back to applicant' }).click();
    await page.getByRole('link', { name: 'Human scorecard' }).click();
    await page.getByText(/Last saved/).waitFor();
    assert(await comments.inputValue() === 'Hiring Manager mock comments.', 'Hiring Manager comments were not saved');
    await page.getByRole('combobox', { name: 'Recommendation' }).filter({ hasText: 'Recommend Hire' }).waitFor();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL('**/login');
    await fillByLabel('Work email', 'maya.chen@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL('**/dashboard');
    await spaGo('/applicants/APP-DEMO-001/scorecard');
    await page.getByText('Not saved yet', { exact: true }).waitFor();
    assert(await page.getByRole('textbox', { name: 'Supporting comments (optional)' }).inputValue() === '', 'Hiring Manager scorecard leaked to Recruiter');
    await page.getByText('Shortlisted', { exact: true }).waitFor();
  });

  await check('applicant detail: private synthetic CV can be viewed and downloaded', async () => {
    await productLogin();
    await spaGo('/applicants/APP-DEMO-001');
    await page.getByRole('heading', { name: 'Taylor Example' }).waitFor();
    const viewCv = page.getByRole('button', { name: 'View CV' });
    await viewCv.click();
    const preview = page.getByRole('dialog', { name: 'CV preview for Taylor Example' });
    await preview.getByTitle('CV preview for Taylor Example').waitFor();
    const downloadPromise = page.waitForEvent('download');
    await preview.getByRole('button', { name: 'Download CV' }).click();
    const download = await downloadPromise;
    assert(download.suggestedFilename().endsWith('.pdf'), 'download must use a safe PDF filename');
    await page.evaluate(() => { window.__MINITA_APPLICANT_MOCK_FAILURES__ = { cv: { status: 404, body: { code: 'CV_NOT_FOUND', message: 'Synthetic CV missing.' } } }; });
    await preview.getByRole('button', { name: 'Download CV' }).click();
    await preview.getByText('Synthetic CV missing.').waitFor();
    await page.keyboard.press('Escape');
    await preview.waitFor({ state: 'hidden' });
    assert(await viewCv.evaluate((button) => button === document.activeElement), 'closing CV preview must restore focus');
  });

  await check('applicant API: real mode verifies filters, matching states, staff scope, private CV, pending reviews and status refresh through interception', async () => {
    const realBaseUrl = 'http://127.0.0.1:4175';
    realApiServer = spawn(
      process.execPath,
      [viteBin, '--host', '127.0.0.1', '--port', '4175', '--strictPort'],
      { cwd: appRoot, stdio: 'ignore', env: { ...process.env, VITE_API_MODE: 'real' } },
    );
    const serverStartedAt = Date.now();
    for (;;) {
      try {
        if ((await fetch(realBaseUrl)).ok) break;
      } catch { /* wait for Vite */ }
      if (Date.now() - serverStartedAt > 30000) throw new Error('Real-mode Vite server did not start');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const realContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    const realPage = await realContext.newPage();
    realPage.setDefaultTimeout(10000);
    const realPageErrors = [];
    realPage.on('pageerror', (error) => realPageErrors.push(String(error)));
    const captured = { session: [], list: [], detail: [], history: [], status: [], cv: [], unexpected: [] };
    const appApiPath = '/api/applications/APP-REAL-1';
    const statusApiPath = `${appApiPath}/status`;
    let officialStatus = 'Shortlisted';
    let allowedTransitions = ['Hired', 'Rejected'];
    let statusHistory = [];
    let detailGate;
    let sessionRole = 'Recruiter';
    let sessionExpired = false;
    let hmAccessGranted = true;
    let reviewAccessGranted = true;
    await realContext.addCookies([{ name: 'minita_session', value: 'synthetic-session-cookie', url: realBaseUrl, httpOnly: true, sameSite: 'Lax' }]);
    await realPage.route(/^http:\/\/127\.0\.0\.1:4175\/api\//, async (route) => {
      const request = route.request();
      const headers = await request.allHeaders();
      const url = new URL(request.url());
      if (request.method() !== 'GET' && !(url.pathname === statusApiPath && request.method() === 'PATCH')) {
        captured.unexpected.push(`${request.method()} ${url.pathname}`);
      }
      if (url.pathname === '/api/auth/session') {
        captured.session.push({ headers });
        if (sessionExpired) {
          await route.fulfill({ status: 401, json: { code: 'SESSION_EXPIRED', message: 'Synthetic session expired.' } });
        } else {
          const hiringManager = sessionRole === 'HiringManager';
          await route.fulfill({ json: { user: { id: hiringManager ? 'synthetic-hm' : 'synthetic-recruiter', name: hiringManager ? 'Synthetic Hiring Manager' : 'Synthetic Reviewer', email: hiringManager ? 'hm@example.test' : 'reviewer@example.test', role: sessionRole }, csrfToken: 'test-csrf' } });
        }
      } else if (url.pathname === '/api/jobs') {
        await route.fulfill({ json: [{ id: 'JOB-FE', slug: 'frontend-engineer', title: 'Frontend Engineer', department: 'Product', location: 'Remote', employmentType: 'Full-time', description: 'Synthetic job fixture.', status: 'Published', publishedAt: null, assignedManagers: [], screeningQuestions: [], rubric: null }] });
      } else if (url.pathname === '/api/applications') {
        captured.list.push({ url: url.href, headers });
        const hiringManager = sessionRole === 'HiringManager';
        const item = { id: hiringManager ? 'APP-HM-1' : 'APP-REAL-1', referenceCode: hiringManager ? 'APP-HM-1' : 'APP-REAL-1', fullName: hiringManager ? 'Sam Scoped' : 'Alex Contract', email: hiringManager ? 'sam@example.test' : 'alex@example.test', jobId: 'JOB-FE', jobTitle: 'Frontend Engineer', status: 'Shortlisted', submittedAt: '2026-12-01T10:00:00Z', matchState: 'Completed', matchScore: 0 };
        await route.fulfill({ json: { items: [item], total: hiringManager ? 1 : 2, page: Number(url.searchParams.get('page') ?? 1), pageSize: Number(url.searchParams.get('pageSize') ?? 20) } });
      } else if (url.pathname === appApiPath) {
        captured.detail.push({ url: url.href, headers });
        const response = { id: 'APP-REAL-1', referenceCode: 'APP-REAL-1', fullName: 'Alex Contract', email: 'alex@example.test', phone: '+1 202 555 0140', jobId: 'JOB-FE', jobTitle: 'Frontend Engineer', status: officialStatus, submittedAt: '2026-12-01T10:00:00Z', matchState: 'Completed', matchScore: 0, jobStatus: 'Published', answers: [{ questionId: 'question-1', prompt: 'Describe relevant experience.', answer: 'Synthetic contract answer.' }], cv: { filename: 'synthetic.pdf', sizeBytes: 100, url: '/api/applications/APP-REAL-1/cv' }, rubricId: 'rubric-synthetic', calculatedAt: '2026-12-01T10:00:00Z', evidence: [], permissions: { canViewCv: true, canReadNotes: reviewAccessGranted, canAddNote: reviewAccessGranted, canSubmitScorecard: reviewAccessGranted, canUpdateStatus: allowedTransitions.length > 0, allowedTransitions } };
        await detailGate;
        await route.fulfill({ json: response });
      } else if (url.pathname === statusApiPath && request.method() === 'PATCH') {
        const body = request.postDataJSON();
        captured.status.push({ body, headers });
        if (body.expectedStatus !== officialStatus || !allowedTransitions.includes(body.status) || body.confirmed !== true) {
          await route.fulfill({ status: 409, json: { code: 'CONFLICT', message: 'Synthetic status conflict.' } });
        } else {
          statusHistory = [{
            id: 'confirmed-change', fromStatus: officialStatus, toStatus: body.status,
            changedBy: 'synthetic-recruiter', changedByName: 'Synthetic Reviewer', changedAt: '2026-12-02T12:15:00Z',
          }, ...statusHistory];
          officialStatus = body.status;
          allowedTransitions = [];
          await route.fulfill({ json: { id: 'APP-REAL-1', status: officialStatus } });
        }
      } else if (/^\/api\/applications\/(APP-REAL-1|APP-CV-DENIED|APP-CV-MISSING|APP-HM-1)\/status-history$/.test(url.pathname)) {
        captured.history.push(url.pathname);
        await route.fulfill({ json: { items: url.pathname === `${appApiPath}/status-history` ? statusHistory : [] } });
      } else if (/^\/api\/applications\/(APP-REAL-1|APP-CV-DENIED|APP-CV-MISSING)\/email-delivery$/.test(url.pathname)) {
        await route.fulfill({ json: { emailDeliveryStatus: 'Sent' } });
      } else if (url.pathname === '/api/applications/APP-CV-DENIED') {
        captured.detail.push({ url: url.href, headers });
        await route.fulfill({ json: { id: 'APP-CV-DENIED', referenceCode: 'APP-CV-DENIED', fullName: 'Jordan Protected', email: 'jordan@example.test', phone: '+1 202 555 0141', jobId: 'JOB-FE', jobTitle: 'Frontend Engineer', status: 'Shortlisted', submittedAt: '2026-12-01T11:00:00Z', matchState: 'Pending', matchScore: null, jobStatus: 'Published', answers: [], cv: { filename: 'restricted.pdf', sizeBytes: 100, url: '/api/applications/APP-CV-DENIED/cv' }, rubricId: 'rubric-synthetic', calculatedAt: null, evidence: [], permissions: { canViewCv: true, canReadNotes: true, canAddNote: true, canSubmitScorecard: true, canUpdateStatus: true, allowedTransitions: ['Hired', 'Rejected'] } } });
      } else if (url.pathname === '/api/applications/APP-CV-MISSING') {
        captured.detail.push({ url: url.href, headers });
        await route.fulfill({ json: { id: 'APP-CV-MISSING', referenceCode: 'APP-CV-MISSING', fullName: 'Robin Missing', email: 'robin@example.test', phone: '+1 202 555 0143', jobId: 'JOB-FE', jobTitle: 'Frontend Engineer', status: 'Applied', submittedAt: '2026-12-01T13:00:00Z', matchState: 'Failed', matchScore: null, jobStatus: 'Published', answers: [], cv: { filename: 'missing.pdf', sizeBytes: 100, url: '/api/applications/APP-CV-MISSING/cv' }, rubricId: 'rubric-synthetic', calculatedAt: '2026-12-01T13:15:00Z', evidence: [], permissions: { canViewCv: true, canReadNotes: true, canAddNote: true, canSubmitScorecard: true, canUpdateStatus: true, allowedTransitions: ['Under Review', 'Rejected'] } } });
      } else if (url.pathname === '/api/applications/APP-CV-DENIED/cv') {
        captured.cv.push({ url: url.href, headers });
        await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: 'FORBIDDEN', message: 'Synthetic CV access denied.' }) });
      } else if (url.pathname === '/api/applications/APP-CV-MISSING/cv') {
        captured.cv.push({ url: url.href, headers });
        await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'CV_NOT_FOUND', message: 'Synthetic CV file missing.' }) });
      } else if (url.pathname === '/api/applications/APP-REAL-1/cv') {
        captured.cv.push({ url: url.href, headers });
        await route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'content-disposition': 'inline; filename="synthetic.pdf"' }, body: '%PDF-1.4 synthetic test fixture' });
      } else if (url.pathname === '/api/applications/APP-HM-1') {
        captured.detail.push({ url: url.href, headers });
        if (!hmAccessGranted) {
          await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: 'FORBIDDEN', message: 'Synthetic HM assignment revoked.' }) });
        } else {
          await route.fulfill({ json: { id: 'APP-HM-1', referenceCode: 'APP-HM-1', fullName: 'Sam Scoped', email: 'sam@example.test', phone: '+1 202 555 0142', jobId: 'JOB-FE', jobTitle: 'Frontend Engineer', status: 'Shortlisted', submittedAt: '2026-12-01T12:00:00Z', matchState: 'Pending', matchScore: null, jobStatus: 'Published', answers: [], cv: { filename: 'hm-synthetic.pdf', sizeBytes: 100, url: '/api/applications/APP-HM-1/cv' }, rubricId: 'rubric-synthetic', calculatedAt: null, evidence: [], permissions: { canViewCv: true, canReadNotes: false, canAddNote: false, canSubmitScorecard: true, canUpdateStatus: false, allowedTransitions: [] } } });
        }
      } else if (url.pathname === '/api/applications/APP-DENIED') {
        await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: 'FORBIDDEN', message: 'Synthetic authorization denial.' }) });
      } else {
        captured.unexpected.push(url.pathname);
        await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'NOT_FOUND', message: 'Synthetic intercepted route not found.' }) });
      }
    });

    await realPage.goto(`${realBaseUrl}/applicants`, { waitUntil: 'commit' });
    await realPage.waitForFunction(() => document.documentElement.dataset.appReady === 'true', null, { timeout: 20000 }).catch(async () => {
      const diagnostic = await realPage.locator('body').innerText().catch(() => 'no body content');
      throw new Error(`Real-mode app did not mount at ${realPage.url()}: ${diagnostic.slice(0, 180)} ${realPageErrors.join(' | ')}`);
    });
    await realPage.getByText('Showing 1 of 2 applications').waitFor();
    await realPage.getByText('0%', { exact: true }).waitFor();
    await realPage.getByText('Completed', { exact: true }).waitFor();
    await realPage.getByLabel('Search applicants', { exact: false }).fill('Alex Contract');
    await selectMuiOption(realPage, 'Job', 'JOB-FE', 'Frontend Engineer');
    await selectMuiOption(realPage, 'Application status', 'Shortlisted');
    await selectMuiOption(realPage, 'Sort by', 'oldest', 'Oldest first');
    await selectMuiOption(realPage, 'Rows per page', '1');
    await realPage.getByRole('button', { name: 'Next page' }).click();
    await realPage.getByText('Page 2 of 2').waitFor();
    const lastListRequest = captured.list.at(-1);
    assert(lastListRequest, 'expected a real-mode GET /api/applications request');
    const requestUrl = new URL(lastListRequest.url);
    assert(requestUrl.pathname === '/api/applications', `unexpected list endpoint ${requestUrl.pathname}`);
    assert(requestUrl.searchParams.get('q') === 'Alex Contract' && requestUrl.searchParams.get('jobId') === 'JOB-FE' && requestUrl.searchParams.get('status') === 'Shortlisted' && requestUrl.searchParams.get('sort') === 'oldest' && requestUrl.searchParams.get('page') === '2' && requestUrl.searchParams.get('pageSize') === '1', 'list query serialization did not preserve all selected filters');
    assert(!requestUrl.searchParams.has('role') && !requestUrl.searchParams.has('userId'), 'client must not send a role or user ID as authorization');
    assert(lastListRequest.headers.cookie?.includes('minita_session=synthetic-session-cookie'), 'real list request must carry the server session cookie');
    await selectMuiOption(realPage, 'Sort by', 'match_score', 'Matching score');
    await realPage.getByText('Page 1 of 2').waitFor();
    const matchingQuery = new URL(captured.list.at(-1).url).searchParams;
    assert(matchingQuery.get('sort') === 'match_score' && matchingQuery.get('page') === '1' && matchingQuery.get('pageSize') === '1' && matchingQuery.get('q') === 'Alex Contract' && matchingQuery.get('jobId') === 'JOB-FE' && matchingQuery.get('status') === 'Shortlisted', 'matching sort must reach the API, reset the page, and preserve filters');
    await realPage.getByRole('link', { name: 'Open applicant Alex Contract' }).click();
    await realPage.waitForURL('**/applicants/APP-REAL-1');
    await realPage.getByRole('heading', { name: 'Alex Contract' }).waitFor();
    await realPage.getByText('0%', { exact: true }).waitFor();
    await realPage.getByText('No criterion evidence was returned.').waitFor();
    await realPage.getByRole('button', { name: 'View CV' }).click();
    await realPage.getByTitle('CV preview for Alex Contract').waitFor();
    assert(captured.cv.length === 1 && new URL(captured.cv[0].url).pathname === '/api/applications/APP-REAL-1/cv', 'expected the protected inline CV endpoint');
    assert(captured.cv[0].headers.accept === 'application/pdf', 'CV request must advertise application/pdf');
    assert(captured.cv[0].headers.cookie?.includes('minita_session=synthetic-session-cookie'), 'inline CV request must use the server session cookie');
    await realPage.getByRole('button', { name: 'Download CV' }).waitFor({ state: 'visible' });
    await realPage.getByRole('button', { name: 'Download CV' }).waitFor({ state: 'attached' });
    await realPage.waitForFunction(() => {
      const buttons = [...document.querySelectorAll('button')];
      return buttons.some((button) => button.textContent?.trim() === 'Download CV' && !button.disabled);
    });
    const realDownloadPromise = realPage.waitForEvent('download');
    await realPage.getByRole('button', { name: 'Download CV' }).click();
    const realDownload = await realDownloadPromise;
    assert(realDownload.suggestedFilename() === 'synthetic.pdf', 'real-mode browser download must retain the safe PDF filename');
    const downloadedPdfPath = await realDownload.path();
    assert(downloadedPdfPath, 'browser did not expose the downloaded PDF file');
    const downloadedPdf = await fs.readFile(downloadedPdfPath);
    assert(downloadedPdf.subarray(0, 5).toString() === '%PDF-', 'browser download did not contain the intercepted PDF bytes');
    assert(captured.cv.length === 2 && new URL(captured.cv[1].url).searchParams.get('download') === 'true', 'expected the download=true CV request');
    assert(captured.cv[1].headers.cookie?.includes('minita_session=synthetic-session-cookie'), 'download request must use the server session cookie');
    await realPage.getByRole('dialog', { name: 'CV preview for Alex Contract' }).getByRole('button', { name: 'Close' }).click();
    await realPage.getByRole('link', { name: 'Internal notes' }).click();
    await realPage.getByText('Internal notes unavailable', { exact: true }).waitFor();
    assert(await realPage.getByRole('button', { name: 'Add note' }).count() === 0, 'real mode exposes a note form before its API is ready');
    await realPage.getByRole('link', { name: 'Back to applicant' }).click();
    await realPage.getByRole('link', { name: 'Human scorecard' }).click();
    await realPage.getByText('Human scorecard unavailable', { exact: true }).waitFor();
    assert(await realPage.getByRole('button', { name: 'Save scorecard' }).count() === 0, 'real mode exposes a scorecard form before its API is ready');
    reviewAccessGranted = false;
    await realPage.getByRole('link', { name: 'Back to applicant' }).click();
    await realPage.getByRole('heading', { name: 'Alex Contract' }).waitFor();
    assert(await realPage.getByRole('link', { name: /internal notes|human scorecard/i }).count() === 0, 'Recruiter review links ignore detail permissions');
    await realPage.goto(`${realBaseUrl}/applicants/APP-REAL-1/notes`, { waitUntil: 'commit' });
    await realPage.getByText('Internal notes access denied', { exact: true }).waitFor();
    await realPage.goto(`${realBaseUrl}/applicants/APP-DENIED`, { waitUntil: 'commit' });
    await realPage.getByRole('heading', { name: 'Applicant access denied' }).waitFor();
    await realPage.goto(`${realBaseUrl}/applicants/APP-CV-DENIED`, { waitUntil: 'commit' });
    await realPage.getByRole('heading', { name: 'Jordan Protected' }).waitFor();
    await realPage.getByText('Matching is pending').waitFor();
    await realPage.getByRole('button', { name: 'View CV' }).click();
    await realPage.getByText('Synthetic CV access denied.').waitFor();
    assert(await realPage.locator('iframe[title="CV preview for Jordan Protected"]').count() === 0, 'a denied CV response must not render protected PDF bytes');
    await realPage.goto(`${realBaseUrl}/applicants/APP-CV-MISSING`, { waitUntil: 'commit' });
    await realPage.getByRole('heading', { name: 'Robin Missing' }).waitFor();
    await realPage.getByText('Matching failed').waitFor();
    await realPage.getByRole('button', { name: 'View CV' }).click();
    await realPage.getByText('Synthetic CV file missing.').waitFor();
    assert(await realPage.locator('iframe[title="CV preview for Robin Missing"]').count() === 0, 'a missing CV must not render a PDF preview');

    assert(captured.status.length === 0, 'read-only applicant review must not send a status PATCH');
    const otherTab = await realContext.newPage();
    try {
      for (const { selection, remainsAllowed } of [
        { selection: 'Rejected', remainsAllowed: true },
        { selection: 'Under Review', remainsAllowed: false },
      ]) {
        const previousWrites = captured.status.length;
        officialStatus = 'Applied';
        allowedTransitions = ['Under Review', 'Rejected'];
        statusHistory = [];
        await realPage.bringToFront();
        await realPage.goto(`${realBaseUrl}/applicants/APP-REAL-1`, { waitUntil: 'commit' });
        await realPage.getByText('No status changes yet.').waitFor();
        const statuses = realPage.getByRole('group', { name: 'Application status' });
        const selected = statuses.getByRole('button', { name: selection, exact: true });
        const dialog = realPage.getByRole('dialog', { name: `Change status to ${selection}?` });
        const confirm = dialog.getByRole('button', { name: 'Confirm change' });
        await selected.click();
        await dialog.waitFor();
        assert(captured.status.length === previousWrites, 'choosing a status and opening Confirm must not send a PATCH');
        await otherTab.bringToFront();

        officialStatus = 'Under Review';
        allowedTransitions = ['Shortlisted', 'Rejected'];
        statusHistory = [{
          id: 'other-recruiter-change', fromStatus: 'Applied', toStatus: 'Under Review',
          changedBy: 'other-recruiter', changedByName: 'Other Recruiter', changedAt: '2026-12-02T12:00:00Z',
        }];
        const { promise, resolve: releaseDetail } = Promise.withResolvers();
        detailGate = promise;
        const priorHistoryReads = captured.history.filter((path) => path === `${appApiPath}/status-history`).length;
        try {
          const detailReload = realPage.waitForRequest(`${realBaseUrl}${appApiPath}`);
          await realPage.bringToFront();
          // Headless Chromium can keep both tabs visible and omit the visibility event.
          await realPage.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
          await detailReload;
          assert(await dialog.isVisible(), 'background refresh must keep the confirmation mounted');
          assert(await confirm.isDisabled(), 'Confirm must be disabled until the latest detail is available');
          assert(captured.status.length === previousWrites, 'returning to the tab must not send a PATCH');
        } finally {
          releaseDetail();
          detailGate = undefined;
        }
        await realPage.getByText('Applied → Under Review', { exact: true }).waitFor({ state: 'attached' });
        assert(captured.history.filter((path) => path === `${appApiPath}/status-history`).length > priorHistoryReads,
          'returning to the tab must reload status history');
        assert(captured.status.length === previousWrites, 'detail/history refresh must not send a PATCH');

        if (remainsAllowed) {
          await dialog.getByText(/from Under Review to Rejected/).waitFor();
          await confirm.click();
          await realPage.getByText('Under Review → Rejected', { exact: true }).waitFor();
          const { body, headers } = captured.status.at(-1);
          assert(captured.status.length === previousWrites + 1, 'Confirm must send exactly one PATCH');
          assert(body.expectedStatus === 'Under Review' && body.status === 'Rejected' && body.confirmed === true, 'PATCH must use the refreshed status and existing payload');
          assert(headers['x-csrf-token'] === 'test-csrf', 'PATCH must use the current session CSRF token');
        } else {
          await dialog.waitFor({ state: 'hidden' });
          await realPage.getByRole('alert').filter({ hasText: 'Choose another status' }).waitFor();
          assert(await selected.isDisabled(), 'the invalidated transition must be disabled');
          assert(await statuses.getByRole('button', { name: 'Shortlisted' }).isEnabled(), 'the new valid transition must be available');
          assert(captured.status.length === previousWrites, 'an invalidated transition must never send a PATCH');
        }
      }
    } finally {
      await otherTab.close();
    }

    sessionRole = 'HiringManager';
    await realPage.goto(`${realBaseUrl}/applicants`, { waitUntil: 'commit' });
    await realPage.getByText('Sam Scoped', { exact: true }).waitFor();
    await realPage.getByRole('link', { name: 'Open applicant Sam Scoped' }).click();
    await realPage.waitForURL('**/applicants/APP-HM-1');
    await realPage.getByRole('heading', { name: 'Sam Scoped' }).waitFor();
    assert(await realPage.getByRole('link', { name: 'Internal notes' }).count() === 0, 'real mode shows notes to Hiring Manager');
    await realPage.getByRole('link', { name: 'Human scorecard' }).click();
    await realPage.getByText('Human scorecard unavailable', { exact: true }).waitFor();
    hmAccessGranted = false;
    await realPage.evaluate(() => window.dispatchEvent(new Event('focus')));
    await realPage.getByRole('heading', { name: 'Applicant access denied' }).waitFor();
    assert(await realPage.getByText('Sam Scoped', { exact: true }).count() === 0, 'stale protected applicant data must be cleared after assignment access is revoked');

    sessionRole = 'Recruiter';
    sessionExpired = true;
    // Reload the protected route so the expired server session is checked before
    // protected data is rendered, independent of tab focus event ordering.
    await realPage.goto(`${realBaseUrl}/applicants`, { waitUntil: 'commit' });
    await realPage.waitForURL('**/login').catch(async () => {
      const diagnostic = await realPage.locator('body').innerText().catch(() => 'no body content');
      throw new Error(`Expired-session recheck did not redirect: ${realPage.url()} ${diagnostic.slice(0, 200)}; sessions=${captured.session.length}; lists=${captured.list.length}`);
    });
    assert(realPageErrors.length === 0, realPageErrors.join(' | '));
    assert(captured.unexpected.length === 0, `unexpected real-mode request: ${captured.unexpected.join(', ')}`);
    await realContext.close();
    realApiServer.kill();
    realApiServer = null;
  });

  await check('login: loading state disables the submit button', async () => {
    await open('/screens/SCR-01?state=loading');
    const button = page.getByRole('button', { name: 'Signing in…' });
    assert(await button.isDisabled(), 'expected the button to be disabled while signing in');
    assert((await page.locator('form[aria-busy="true"]').count()) === 1, 'expected aria-busy on the form');
  });

  await check('access denied: sign out returns to login', async () => {
    await open('/screens/SCR-03');
    await page.getByText('Your account does not have access').waitFor();
    await page.getByRole('link', { name: 'Sign out' }).click();
    await page.waitForURL('**/screens/SCR-01');
  });

  await check('job form: validation blocks saving, then saves', async () => {
    await open('/screens/SCR-05?state=validation');
    await page.getByText('Fix 2 fields before saving').waitFor();
    await page.locator('#job-title').fill('Staff Frontend Engineer');
    await page.locator('#job-description-input').fill('Own the recruiter workspace frontend and its design system.');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Changes saved. The published posting is updated.').waitFor();
  });

  await check('job form: creating a draft navigates to the new posting', async () => {
    await open('/screens/SCR-05?state=new');
    await page.locator('#job-title').fill('Data Analyst');
    await page.locator('#job-description-input').fill('Build reporting for the hiring team.');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.waitForURL(/\/screens\/SCR-07\?job=JOB-/);
    await page.getByRole('heading', { name: 'Data Analyst' }).waitFor();
  });

  await check('job list: empty state offers a way out', async () => {
    await open('/screens/SCR-06?state=empty');
    await page.getByText('No job postings match these filters').waitFor();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    assert((await page.locator('tbody tr').count()) > 0, 'expected jobs after clearing filters');
  });

  await check('job detail: publishing a draft without a rubric is blocked', async () => {
    await open('/screens/SCR-07?state=draft');
    await page.getByText('Available after publishing').waitFor();
    await page.getByRole('button', { name: 'Publish job' }).click();
    await page.getByText('Publishing needs exactly one approved evaluation rubric').waitFor();
  });

  await check('job detail: create rubric, approve, publish, public link appears', async () => {
    await open('/screens/SCR-07?state=draft');
    await page.getByRole('link', { name: 'Create rubric' }).click();
    await page.waitForURL(/SCR-08\?job=JOB-PD/);
    await fillByLabel('Add a required skill', 'Figma');
    await page.keyboard.press('Enter');
    await page.locator('#scr08-question-0').fill('Describe a product you designed end to end.');
    await page.getByRole('button', { name: 'Approve rubric' }).click();
    await page.getByText('Rubric approved').waitFor();
    await page.getByRole('link', { name: 'Cancel' }).click();
    await page.waitForURL(/SCR-07\?job=JOB-PD/);
    await page.getByRole('button', { name: 'Publish job' }).click();
    await page.getByText('Job published. The public application link is active.').waitFor();
    await page.getByText('https://jobs.minita.example/jobs/product-designer').waitFor();
  });

  await check('rubric: zero, negative and missing weights are rejected; 100% is valid', async () => {
    await open('/screens/SCR-08');
    const screening = page.getByLabel('Screening responses').first();
    await screening.fill('0');
    await page.getByText('Each weight must be a positive number.').waitFor();
    await screening.fill('-5');
    await page.getByText('Each weight must be a positive number.').waitFor();
    await screening.fill('');
    await page.getByText('Each weight must be a positive number.').waitFor();
    await screening.fill('10');
    await page.getByText('Weights valid').waitFor();
    await page.getByText('Total weight:').waitFor();
  });

  await check('rubric: approved rubric cannot be re-approved until edited', async () => {
    await open('/screens/SCR-08');
    const approve = page.getByRole('button', { name: 'Approve rubric' });
    assert(await approve.isDisabled(), 'expected Approve to be disabled for an unchanged approved rubric');
    assert(await page.getByLabel('Rubric name').count() === 0, 'expected no separate rubric name');
    await page.getByLabel('Relevant experience').fill('Two years of frontend experience.');
    await page.getByText('This rubric is approved').waitFor();
    assert(await approve.isEnabled(), 'expected Approve after editing');
    await approve.click();
    await page.getByText('Rubric approved').waitFor();
  });

  await check('rubric error screen shows summary and field errors', async () => {
    await open('/screens/SCR-09');
    await page.getByText('Fix 1 issue before approving').waitFor();
    await page.getByText('Enter a positive percentage.').waitFor();
    await page.getByText('Weights total 90%').waitFor();
  });

  await check('AI draft: timeout and invalid response both offer the manual path', async () => {
    await open('/screens/SCR-10?state=unavailable');
    await page.getByText('The assistant did not respond').waitFor();
    await page.getByRole('link', { name: 'Open the manual editor' }).waitFor();
    await open('/screens/SCR-10?state=invalid');
    await page.getByText('The proposal could not be used').waitFor();
  });

  await check('AI draft: generate opens the structured draft review', async () => {
    await open('/screens/SCR-10');
    await page.getByRole('button', { name: 'Generate draft' }).click();
    await page.waitForURL('**/screens/SCR-11**');
    await page.getByText('AI draft — not used for matching until you approve it').waitFor();
    await page.getByText('Weights valid').waitFor();
    await page.getByRole('button', { name: 'Approve rubric' }).click();
    await page.getByText('Rubric approved').waitFor();
  });

  await check('application: missing fields focus the error summary', async () => {
    await open('/screens/SCR-12');
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.getByText('Fix 2 fields before submitting').waitFor();
    const focusIsSummary = await page.evaluate(() => document.activeElement?.getAttribute('tabindex') === '-1');
    assert(focusIsSummary, 'expected focus to move to the error summary');
  });

  await check('application: invalid file types are rejected', async () => {
    await open('/screens/SCR-12');
    await page.setInputFiles('#scr12-cv-file', {
      name: 'cv.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not a pdf'),
    });
    await page.getByText('That file is not a PDF').waitFor();
  });

  await check('application: files over 5 MB are rejected', async () => {
    await open('/screens/SCR-12');
    await page.setInputFiles('#scr12-cv-file', {
      name: 'cv.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 1),
    });
    await page.getByText('That file is larger than 5 MB').waitFor();
  });

  await check('application: missing consent blocks submission', async () => {
    await open('/screens/SCR-12');
    await fillByLabel('Full name', 'Linh Pham');
    await fillByLabel('Email address', 'linh.pham@example.com');
    await fillByLabel('Phone number', '+84 91 220 3344');
    const answers = page.locator('textarea[id^="scr12-answer-"]');
    for (let index = 0; index < (await answers.count()); index += 1) {
      await answers.nth(index).fill('A complete answer for the screening question.');
    }
    await page.setInputFiles('#scr12-cv-file', {
      name: 'linh-pham-cv.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 demo'),
    });
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.getByText('Confirm the privacy consent before submitting.').first().waitFor();
  });

  await check('application: valid submission reaches the confirmation', async () => {
    await open('/screens/SCR-12');
    await fillByLabel('Full name', 'Linh Pham');
    await fillByLabel('Email address', 'linh.pham@example.com');
    await fillByLabel('Phone number', '+84 91 220 3344');
    const answers = page.locator('textarea[id^="scr12-answer-"]');
    for (let index = 0; index < (await answers.count()); index += 1) {
      await answers.nth(index).fill('A complete answer for the screening question.');
    }
    await page.setInputFiles('#scr12-cv-file', {
      name: 'linh-pham-cv.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 demo'),
    });
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.waitForURL('**/screens/SCR-14');
    await page.getByRole('heading', { name: 'Application received' }).waitFor();
  });

  await check('application: duplicate submission shows the duplicate notice', async () => {
    await open('/screens/SCR-12?state=duplicate');
    await page.getByText('You already applied to this job').waitFor();
    await page.getByRole('button', { name: 'Submit application' }).click();
    await page.getByText('You already applied to this job').waitFor();
  });

  await check('status portal: valid link shows only official data', async () => {
    await open('/screens/SCR-15');
    await page.getByText('Official status').waitFor();
    const body = await page.locator('body').innerText();
    assert(!body.includes('Phone screen: strong research background'), 'internal note leaked');
    assert(!body.includes('Communication & clarity'), 'scorecard criteria leaked');
    assert(!body.includes('matching score'), 'matching score leaked');
  });

  await check('status portal: expired and invalid links are refused', async () => {
    await open('/screens/SCR-15?state=expired');
    await page.getByText('This status link has expired').waitFor();
    await open('/screens/SCR-15?state=invalid');
    await page.getByText('This status link is not valid').waitFor();
  });

  await check('replacement link: unknown and known emails get identical copy', async () => {
    await open('/screens/SCR-16?state=expired');
    await fillByLabel('Email address on your application', 'nobody@example.com');
    await page.getByRole('button', { name: 'Send a new link' }).click();
    const unknown = await page.getByText('If an active application matches').innerText();
    await open('/screens/SCR-16?state=expired');
    await fillByLabel('Email address on your application', 'jordan.lee@example.com');
    await page.getByRole('button', { name: 'Send a new link' }).click();
    const known = await page.getByText('If an active application matches').innerText();
    assert(unknown.includes('If an active application matches'), 'unknown email copy missing');
    assert(known.includes('jordan.lee@example.com'), 'known email copy should echo the submitted address');
    assert(!unknown.includes('jordan'), 'unknown email response must not reveal registrations');
  });

  await check('applicant detail: extraction failure shows no score', async () => {
    await open('/screens/SCR-17?state=extraction-failed');
    await page.getByText('Matching score not available').waitFor();
  });

  await check('notes: adding a note keeps the official status', async () => {
    await open('/screens/SCR-18?application=APP-1042');
    await page.locator('#note-input').fill('Strong systems answer; schedule a pairing session.');
    await page.getByRole('button', { name: 'Add note' }).click();
    await page.getByText('Note saved. The official status is unchanged.').waitFor();
    await page.getByText('Strong systems answer; schedule a pairing session.').waitFor();
    await page.getByText('Under Review').first().waitFor();
  });

  await check('scorecard: incomplete save is blocked, valid save keeps the status', async () => {
    await open('/screens/SCR-19?application=APP-1042');
    await page.getByRole('button', { name: 'Save scorecard' }).click();
    await page.getByText('Rate 4 more criteria').waitFor();
    const groups = page.locator('fieldset:has(input[type="radio"])');
    for (let index = 0; index < (await groups.count()); index += 1) {
      await groups.nth(index).locator('input[value="4"]').check();
    }
    await page.getByLabel('Supporting comments (optional)').fill('Strong backend depth and clear incident ownership.');
    await page.getByRole('button', { name: 'Save scorecard' }).click();
    await page.getByText('Scorecard saved. The application status is unchanged.').waitFor();
    await page.getByText('Under Review').first().waitFor();
  });

  await check('Hiring Manager scorecard requires comments and one recommendation on an assigned shortlisted application', async () => {
    await open('/screens/SCR-19?state=hiring-manager');
    await page.getByRole('heading', { name: 'Daniel Okafor' }).waitFor();
    assert(await page.getByRole('link', { name: 'Update status' }).count() === 0, 'status action exposed');
    const save = page.getByRole('button', { name: 'Save scorecard' });
    for (const group of await page.locator('fieldset:has(input[type="radio"])').all()) {
      await group.locator('input[value="4"]').check();
    }
    const comments = page.getByRole('textbox', { name: /Supporting comments/ });
    await comments.fill('   ');
    await save.click();
    await page.getByText('Enter supporting comments.', { exact: true }).first().waitFor();
    await page.getByText('Choose one recommendation.', { exact: true }).first().waitFor();
    await comments.fill('Discuss the testing evidence in the debrief.');
    await save.click();
    assert(await page.getByText('Scorecard saved', { exact: true }).count() === 0, 'saved with no recommendation');
    await page.getByRole('combobox', { name: /Recommendation/ }).click();
    assert(await page.getByRole('option').count() === 3, 'expected exactly three options');
    await page.getByRole('option', { name: 'Need Discussion' }).click();
    await save.click();
    await page.getByText('Scorecard saved. The application status is unchanged.').waitFor();
    await page.getByText('Shortlisted', { exact: true }).waitFor();
    await spaGo('/screens/SCR-19?state=hiring-manager&application=APP-1042');
    await page.getByText('Scorecard unavailable').waitFor();
    await spaGo('/screens/SCR-19?application=APP-1046');
    assert(await page.getByLabel('Supporting comments (optional)').inputValue() === '', 'Hiring Manager comments appeared in the Recruiter scorecard');
    await spaGo('/screens/SCR-19?state=hiring-manager');
    assert(await comments.inputValue() === 'Discuss the testing evidence in the debrief.', 'Hiring Manager comments did not persist');
    assert(await page.getByRole('combobox', { name: /Recommendation/ }).textContent() === 'Need Discussion', 'recommendation did not persist');
  });

  await check('status update: dialog, Escape returns focus, confirm updates the portal', async () => {
    await open('/screens/SCR-20?application=APP-1042');
    const trigger = page.getByRole('button', { name: 'Update status' }).last();
    const hired = page.getByRole('radio', { name: /Hired/ });
    await hired.check();
    await trigger.click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    const focusReturns = await trigger.evaluate((element) => document.activeElement === element);
    assert(focusReturns, 'expected focus to return to the trigger');
    await trigger.click();
    await page.getByRole('button', { name: 'Confirm change' }).click();
    await page.getByText('Status updated to Hired').waitFor();
    await spaGo('/screens/SCR-15?application=APP-1042');
    await page.getByText('Hired — current stage').waitFor();
  });

  await check('dashboard: error retry and empty state', async () => {
    await open('/screens/SCR-21?state=error');
    await page.getByText('Dashboard data could not be loaded').waitFor();
    await page.getByRole('button', { name: 'Retry' }).click();
    await page.getByText('Applications by job and status').waitFor();
    await open('/screens/SCR-21?state=empty');
    await page.getByText('No applications for this job yet').waitFor();
  });

  await check('dashboard: totals match the fixture', async () => {
    await open('/screens/SCR-21');
    const summary = page.locator('dl').first();
    const text = await summary.innerText();
    assert(text.includes('Applications\n6'), `unexpected application total: ${text.replace(/\n/g, ' ')}`);
    await page.getByText('All shown jobs').waitFor();
  });

  await check('product dashboard: Recruiter sees current counts, score buckets and history conversion with a reversible job filter', async () => {
    await productLogin();
    const counts = page.getByRole('table', { name: 'Applications by job and status' });
    const total = counts.getByRole('row', { name: /All shown jobs/ });
    const firstJob = counts.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'JOB-PUB', exact: true }) });
    const funnel = page.getByRole('table', { name: '30-day pipeline conversion' });
    const scoreRanges = page.getByRole('list', { name: 'Completed score ranges' });
    await total.getByRole('cell', { name: '6', exact: true }).waitFor();
    assert((await total.getByRole('cell').allTextContents()).join(',') === '3,1,1,1,0,6', 'current status totals are incorrect');
    assert((await firstJob.getByRole('cell').allTextContents()).join(',') === '2,1,1,1,0,5', 'JOB-PUB must include the current status of D6');
    assert((await scoreRanges.getByRole('listitem').allTextContents()).join('|') === '[0, 25)1|[25, 50)0|[50, 75)2|[75, 100]1',
      'completed score counts must match the fixture ranges');
    const scores = page.getByRole('region', { name: 'Matching score distribution' });
    assert((await scores.locator('dl').innerText()).replace(/\s+/g, ' ') === 'Pending 1 Failed / N/A 1', 'unscored states must be displayed separately');
    assert((await funnel.getByRole('cell').allTextContents()).join(',') === '5,N/A,3,60%,2,66.7%,1,50%',
      'rendered stage reach and conversion must use TC-25 expectations');

    await page.getByRole('combobox', { name: 'Job' }).click();
    await page.getByRole('option', { name: 'JOB-PUB-2', exact: true }).click();
    assert((await total.getByRole('cell').allTextContents()).join(',') === '1,0,0,0,0,1', 'the filtered job must contain only D5');
    assert(await firstJob.count() === 0, 'filter must exclude JOB-PUB');
    assert((await scoreRanges.getByRole('listitem').allTextContents()).join('|') === '[0, 25)0|[25, 50)0|[50, 75)0|[75, 100]1',
      'only D5 at 100% should remain after filtering');
    assert((await scores.locator('dl').innerText()).replace(/\s+/g, ' ') === 'Pending 0 Failed / N/A 0', 'filter must scope unscored states');
    assert((await funnel.getByRole('cell').allTextContents()).join(',') === '1,N/A,0,0%,0,N/A,0,N/A',
      'D5 must reach only Applied, with N/A for zero denominators');
    await page.getByRole('button', { name: 'Clear job filter' }).click();
    await total.getByRole('cell', { name: '6', exact: true }).waitFor();
    await funnel.getByText('66.7%', { exact: true }).waitFor();
  });

  await check('product dashboard: empty metrics and one-shot load failure are distinct from Retry success', async () => {
    await productLogin();
    const counts = page.getByRole('table', { name: 'Applications by job and status' });
    await counts.waitFor();
    await spaGo('/applicants');
    await page.evaluate(() => { window.__MINITA_DASHBOARD_MOCK_FAILURE__ = 'Synthetic metrics load failed.'; });
    await spaGo('/dashboard');
    await page.getByRole('alert').filter({ hasText: 'Synthetic metrics load failed.' }).waitFor();
    assert(await counts.count() === 0, 'failed loads must not show fixture numbers');
    await page.getByRole('button', { name: 'Retry' }).click();
    await counts.getByRole('row', { name: /All shown jobs/ }).getByRole('cell', { name: '6', exact: true }).waitFor();

    await spaGo('/applicants');
    await page.evaluate(() => { window.__MINITA_DASHBOARD_MOCK_EMPTY__ = true; });
    await spaGo('/dashboard');
    await page.getByText('No applications yet', { exact: true }).waitFor();
    const total = counts.getByRole('row', { name: /All shown jobs/ });
    assert((await total.getByRole('cell').allTextContents()).join(',') === '0,0,0,0,0,0', 'empty dashboard must show zero current status counts');
    const scoreRanges = page.getByRole('list', { name: 'Completed score ranges' });
    assert((await scoreRanges.getByRole('listitem').allTextContents()).join('|') === '[0, 25)0|[25, 50)0|[50, 75)0|[75, 100]0',
      'empty dashboard must show zero score counts');
    const funnel = page.getByRole('table', { name: '30-day pipeline conversion' });
    assert((await funnel.getByRole('cell').allTextContents()).join(',') === '0,N/A,0,N/A,0,N/A,0,N/A',
      'every zero-denominator rate must display N/A for an empty dataset');
  });

  await check('product dashboard: only authorized Recruiters can open the route', async () => {
    await open('/dashboard');
    await page.getByRole('heading', { name: 'Sign in to miniTA' }).waitFor();
    assert(new URL(page.url()).pathname === '/login', 'signed-out users must be redirected to login');
    await fillByLabel('Work email', 'marco.silva@example.com');
    await fillByLabel('Password', 'secret-demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByText('Your account does not have access').waitFor();
    assert(new URL(page.url()).pathname === '/access-denied', 'Hiring Manager must be redirected to access denied');
  });

  await check('candidate pages run at 390px without horizontal overflow', async () => {
    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const mobilePage = await mobile.newPage();
    for (const route of ['/screens/SCR-12', '/screens/SCR-13', '/screens/SCR-14', '/screens/SCR-15', '/screens/SCR-16', '/screens/SCR-22', productApplicationPath]) {
      await mobilePage.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      await mobilePage.waitForSelector('html[data-app-ready="true"]');
      const overflow = await mobilePage.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      assert(overflow <= 1, `${route} overflows by ${overflow}px`);
    }
    await mobile.close();
  });

  await check('keyboard: last controls of the application form show focus', async () => {
    await open('/screens/SCR-12');
    for (let index = 0; index < 40; index += 1) {
      await page.keyboard.press('Tab');
      const isSubmit = await page.evaluate(
        () => document.activeElement?.textContent?.trim() === 'Submit application',
      );
      if (isSubmit) break;
    }
    const submitFocus = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element) return null;
      let cursor = element;
      for (let depth = 0; depth < 4 && cursor; depth += 1) {
        const style = getComputedStyle(cursor);
        if (style.outlineStyle === 'solid' && Number.parseFloat(style.outlineWidth) >= 2) return style.outlineColor;
        cursor = cursor.parentElement;
      }
      return null;
    });
    assert(submitFocus !== null, 'expected a visible focus ring on the submit button');

    await open(productApplicationPath);
    await page.getByRole('heading', { name: 'Software Engineer (Frontend)' }).waitFor();
    for (let index = 0; index < 40; index += 1) {
      await page.keyboard.press('Tab');
      const isSubmit = await page.evaluate(
        () => document.activeElement?.textContent?.trim() === 'Submit application',
      );
      if (isSubmit) break;
    }
    assert(
      await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Submit application'),
      'product application submit button should be reachable by keyboard',
    );
  });

  await check('homepage: hero, features, steps and images render', async () => {
    await open('/');
    await page.getByRole('heading', { level: 1, name: /Recruiting for small teams/ }).waitFor();
    const hero = page.getByRole('region', { name: /Recruiting for small teams/ });
    assert(await hero.getByText('Interactive prototype · Sample data').count() === 0, 'expected no sample-data note in the hero');
    assert(await hero.getByText(/Publish a job, review applications/).count() === 0, 'expected no description in the hero');
    assert((await page.locator('h2').count()) === 2, 'expected two section headings');
    assert((await page.locator('h3').count()) === 6, 'expected three feature blocks and three steps');
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 600) {
        window.scrollTo(0, y);
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
    });
    await page.waitForFunction(() => [...document.images].every((image) => image.complete && image.naturalWidth > 0));
    const images = await page.evaluate(() =>
      [...document.images].map((image) => ({ alt: image.alt, ok: image.complete && image.naturalWidth > 0 })),
    );
    assert(images.length === 5, 'expected five homepage images');
    assert(images.every((image) => image.ok), 'every homepage image must load');
    assert(images.every((image) => image.alt.length > 10), 'every homepage image needs descriptive alt text');
  });

  await check('homepage: all three demo buttons open the same dialog and restore focus', async () => {
    await open('/');
    const triggers = page.getByRole('button', { name: 'Explore demo', exact: true });
    assert(await triggers.count() === 3, 'expected three demo buttons');
    const dialog = page.getByRole('dialog', { name: 'Demo video' });
    for (const [index, trigger] of (await triggers.all()).entries()) {
      await trigger.click();
      await dialog.getByText('Demo video coming soon.').waitFor();
      assert(page.url() === `${baseUrl}/`, 'opening the demo must keep the homepage URL');
      if (index === 0) await dialog.getByRole('button', { name: 'Close' }).click();
      else await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert(await trigger.evaluate((element) => element === document.activeElement), 'expected focus on the demo button that opened the dialog');
    }
  });

  await check('homepage: workspace CTA uses the protected dashboard for signed-out and signed-in staff', async () => {
    for (const email of ['maya.chen@example.com', 'lena.fischer@example.com']) {
      await open('/');
      const workspace = page.getByRole('link', { name: 'Go to your workspace' });
      assert(await workspace.getAttribute('href') === '/dashboard', 'workspace CTA must link to the dashboard');
      await workspace.click();
      await page.waitForURL('**/login');
      await page.getByRole('heading', { name: 'Sign in to miniTA' }).waitFor();
      await fillByLabel('Work email', email);
      await fillByLabel('Password', 'secret-demo');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.waitForURL('**/dashboard');
      await page.getByRole('link', { name: 'miniTA home' }).click();
      await workspace.click();
      await page.waitForURL('**/dashboard');
      await page.getByRole('heading', { name: /dashboard/i }).first().waitFor();
    }
  });

  await check('homepage: removed gallery and unknown paths show page not found', async () => {
    for (const path of ['/gallery', '/unknown-page']) {
      await open(path);
      await page.getByRole('heading', { name: 'Page not found' }).waitFor();
      await page.getByRole('link', { name: 'Back to homepage' }).click();
      await page.waitForURL(`${baseUrl}/`);
    }
  });

  await check('homepage: sign-in, anchors and sample-job link lead to the right routes', async () => {
    await open('/');
    await page.getByRole('link', { name: 'Sign in', exact: true }).first().click();
    await page.waitForURL('**/login');
    await open('/');
    await page.getByRole('link', { name: 'View sample job' }).click();
    await page.waitForURL('**/public/jobs/backend-engineer-2026');
    await page.getByRole('heading', { name: 'Software Engineer (Backend)' }).waitFor();
    await open('/');
    await page.getByRole('link', { name: 'How it works', exact: true }).click();
    assert(await page.evaluate(() => location.hash === '#how-it-works'), 'anchor did not update the hash');
    assert(await page.locator('#how-it-works').isVisible(), 'anchor target is not visible');
  });

  await check('homepage: mobile layout has no overflow and keeps links usable', async () => {
    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const mobilePage = await mobile.newPage();
    await mobilePage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await mobilePage.waitForSelector('html[data-app-ready="true"]');
    const overflow = await mobilePage.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert(overflow <= 1, `homepage overflows by ${overflow}px at 390px`);
    const signInBox = await mobilePage.getByRole('link', { name: 'Sign in', exact: true }).first().boundingBox();
    assert(signInBox && signInBox.x + signInBox.width <= 390, 'Sign in leaves the viewport');
    await mobilePage.getByRole('button', { name: 'Explore demo' }).first().click();
    const dialog = mobilePage.getByRole('dialog', { name: 'Demo video' });
    const placeholder = await dialog.getByText('Demo video coming soon.').boundingBox();
    assert(placeholder && placeholder.x >= 0 && placeholder.x + placeholder.width <= 390, 'video placeholder leaves the viewport');
    assert(Math.abs(placeholder.width / placeholder.height - 16 / 9) < 0.02, 'video placeholder must be 16:9');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await dialog.waitFor({ state: 'hidden' });
    await mobile.close();
  });

  await check('no console errors during the run', async () => {
    assert(consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  });
} finally {
  await browser.close();
  server.kill();
  realApiServer?.kill();
  if (apiServer) apiServer.kill();
}

const failed = results.filter((result) => !result.ok);
const logDir = path.join(imagesRoot, 'redesigned', 'docs');
const outputPath = process.env.FLOW_RUN_OUTPUT
  ? path.resolve(process.env.FLOW_RUN_OUTPUT)
  : path.join(logDir, 'flow-run.json');
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(
  outputPath,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      browser: 'Chromium (installed Chrome channel)',
      baseUrl,
      total: results.length,
      passed: results.length - failed.length,
      failed: failed.length,
      results,
      consoleErrors,
    },
    null,
    2,
  )}\n`,
);

console.log(`\n${results.length - failed.length}/${results.length} flow checks passed.`);
if (failed.length > 0) {
  console.log('Failures:');
  for (const failure of failed) console.log(` - ${failure.name}: ${failure.detail}`);
  process.exit(1);
}
