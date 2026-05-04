import test from 'node:test';
import assert from 'node:assert/strict';
import { heuristicMatchJob } from '../src/matcher.js';

test('scores relevant backend job above weak threshold', () => {
  const user = {
    resumeText: 'Python backend engineer with API, PostgreSQL, AWS and automation experience.',
    requirements: 'Backend engineer Berlin remote Python APIs PostgreSQL AWS'
  };
  const job = {
    title: 'Backend Engineer',
    company: 'Example GmbH',
    location: 'Berlin',
    description: 'Work on Python APIs with PostgreSQL and AWS in Berlin.'
  };
  const match = heuristicMatchJob(user, job);
  assert.ok(match.score >= 65);
  assert.notEqual(match.recommendation, 'skip');
});
