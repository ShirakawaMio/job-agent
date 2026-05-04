import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeUrl, extractAnchors, extractJobsFromEmail } from '../src/job-extractor.js';

test('extracts LinkedIn and StepStone jobs from an alert email', () => {
  const email = {
    from: 'jobs-noreply@linkedin.com',
    subject: 'New Backend Engineer jobs in Berlin',
    recipient: 'jobs+abc123@example.com',
    html: [
      '<a href="https://www.linkedin.com/jobs/view/123456789/?trk=email">Backend Engineer</a>',
      '<p>Example GmbH - Berlin - Python - APIs - AWS</p>',
      '<a href="https://www.stepstone.de/stellenangebote--Senior-Backend-Developer-Berlin-Example-GmbH--987654-inline.html?cid=x">Senior Backend Developer</a>'
    ].join(''),
    text: '',
    receivedAt: new Date().toISOString()
  };

  const jobs = extractJobsFromEmail(email);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].source, 'linkedin');
  assert.equal(jobs[0].title, 'Backend Engineer');
  assert.equal(jobs[1].source, 'stepstone');
});

test('canonicalizes LinkedIn tracking URLs', () => {
  assert.equal(
    canonicalizeUrl('https://www.linkedin.com/jobs/view/123456789/?trk=email&utm_source=x'),
    'https://www.linkedin.com/jobs/view/123456789/'
  );
});

test('extracts html anchors', () => {
  const anchors = extractAnchors('<a href="https://example.com">A &amp; B</a>');
  assert.deepEqual(anchors, [{ href: 'https://example.com', text: 'A & B' }]);
});
