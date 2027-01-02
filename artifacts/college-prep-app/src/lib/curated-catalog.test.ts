import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  createChecklistTasks,
  getDeadlineReminder,
  findInterestMatches,
  canAddToApplicationList,
  matchesAllowedValue,
  matchesExactAllowedValue,
  matchesProfileFitFilter,
  getEssayRequirementStatus,
  hasEssayRequirementMention,
  hasMajorSpecificRequirement,
  missingProfileTraits,
  normalizeCountryEligibility,
  normalizeCountyEligibility,
  normalizeDistrictEligibility,
  normalizeGradeEligibility,
  normalizeStateEligibility,
  shouldShowAwardForProfiles,
  shouldShowUpcomingAward,
} from './eligibility-matching';
import { importCuratedCatalog } from './curated-catalog';
import { mapCsvHeaders, parseCsv, type ScholarshipAward } from './scholarship-import';

const csvUrl = new URL('../data/college-prep-scholarships.csv', import.meta.url);
const fixedToday = '2026-12-18';

test('curated catalog imports active PA and national leads with source and application details', async () => {
  const csv = await readFile(csvUrl, 'utf8');
  const rows = parseCsv(csv);
  let nextId = 0;
  const { awards, addedAwards, result } = importCuratedCatalog(csv, [], {
    today: fixedToday,
    createId: () => `catalog-${++nextId}`,
  });

  assert.ok(rows.length > 2);
  assert.equal(result.skipped.length, 0, `Unexpected skipped rows: ${JSON.stringify(result.skipped)}`);
  assert.equal(result.imported, rows.length - 1);
  assert.equal(addedAwards.length, result.imported);
  assert.ok(awards.every(award => award.verification === 'unverified'));
  assert.ok(awards.every(award => award.deadline && award.deadline >= fixedToday));
  assert.ok(awards.every(award => award.eligibility.trim() && award.requirements.trim()));
  assert.ok(awards.every(award => award.checklistItems.trim()));
  assert.ok(awards.every(award => award.officialUrl.startsWith('http')));
  assert.ok(awards.every(award => award.sourceUrl.startsWith('http')));
  assert.ok(awards.every(award => award.sourceCheckedOn === fixedToday));

  const matchingFoundation = awards.find(award => award.name === 'Lower Merion Township Scholarship Fund Grant');
  assert.ok(matchingFoundation);
  assert.equal(matchingFoundation.counties, 'Montgomery');
  assert.equal(matchingFoundation.schoolDistricts, 'Lower Merion School District');
  const davidson = awards.find(award => award.name === 'Davidson Fellows Scholarship (2027)');
  assert.ok(davidson);
  assert.deepEqual(davidson.scamFlags, []);

  const existing = { ...awards[0], id: 'already-saved', verification: 'confirmed' as const, checklistItems: '' };
  const duplicateImport = importCuratedCatalog(csv, [existing], {
    today: fixedToday,
    createId: () => `duplicate-${++nextId}`,
  });
  assert.equal(duplicateImport.result.imported, awards.length - 1);
  assert.equal(duplicateImport.addedAwards.length, awards.length - 1);
  const preserved = duplicateImport.awards.find(award => award.id === 'already-saved');
  assert.ok(preserved);
  assert.equal(preserved.verification, 'confirmed');
  assert.equal(preserved.sourceCheckedOn, fixedToday);
  assert.ok(preserved.checklistItems);
});

test('catalog upgrades replace retired form links without duplicating saved awards', async () => {
  const csv = await readFile(csvUrl, 'utf8');
  const { awards } = importCuratedCatalog(csv, [], {
    today: fixedToday,
    createId: (() => {
      let id = 0;
      return () => `catalog-${++id}`;
    })(),
  });
  const foundation649 = awards.find(award => award.name === 'Foundation 649 AAPI Scholarship (2027)');
  const cameron = awards.find(award => award.name === 'Cameron Impact Scholarship (Class of 2028)');
  assert.ok(foundation649 && cameron);

  const oldAwards = [
    {
      ...foundation649,
      id: 'saved-foundation-649',
      officialUrl: 'https://docs.google.com/forms/d/13QCKKuNC09WeU-AgtANTKawWkEfKi8Gjm4Mb1EbNifk/viewform',
    },
    {
      ...cameron,
      id: 'saved-cameron',
      officialUrl: 'https://www.bryancameroneducationfoundation.org/component/jsfsubmit/4',
    },
  ];
  const upgraded = importCuratedCatalog(csv, oldAwards, {
    today: fixedToday,
    createId: (() => {
      let id = 0;
      return () => `upgrade-${++id}`;
    })(),
  });

  assert.equal(upgraded.result.imported, awards.length - oldAwards.length);
  assert.equal(upgraded.awards.filter(award => award.name === foundation649.name).length, 1);
  assert.equal(upgraded.awards.filter(award => award.name === cameron.name).length, 1);
  assert.equal(upgraded.awards.find(award => award.id === 'saved-foundation-649')?.officialUrl, 'https://foundation649.com/');
  assert.equal(upgraded.awards.find(award => award.id === 'saved-cameron')?.officialUrl, 'https://www.bryancameroneducationfoundation.org/applicants');
});

test('eligibility comparisons normalize Pennsylvania, county, district, and common grade labels', () => {
  assert.equal(matchesAllowedValue('Pennsylvania', 'PA', normalizeStateEligibility), true);
  assert.equal(matchesAllowedValue('York County', 'York', normalizeCountyEligibility), true);
  assert.equal(matchesAllowedValue('Lower Merion SD', 'Lower Merion School District', normalizeDistrictEligibility), true);
  assert.equal(matchesAllowedValue('12th grade', 'High school senior', normalizeGradeEligibility), true);
  assert.equal(matchesAllowedValue('College freshman', 'College undergraduate', normalizeGradeEligibility), true);
  assert.equal(matchesAllowedValue('College junior', 'Current postsecondary student', normalizeGradeEligibility), true);
  assert.equal(matchesAllowedValue('College junior', 'Undergraduate junior', normalizeGradeEligibility), true);
  assert.deepEqual(missingProfileTraits('U.S. citizen; leadership; financial need', 'U.S. citizen; leadership'), ['financial need']);
});

test('country, state, and county eligibility use exact normalized geography', () => {
  assert.equal(matchesExactAllowedValue('United States', 'USA', normalizeCountryEligibility), true);
  assert.equal(matchesExactAllowedValue('UK', 'United Kingdom', normalizeCountryEligibility), true);
  assert.equal(matchesExactAllowedValue('Canada', 'United States', normalizeCountryEligibility), false);
  assert.equal(matchesExactAllowedValue('California', 'CA', normalizeStateEligibility), true);
  assert.equal(matchesExactAllowedValue('Ontario', 'ON', normalizeStateEligibility), true);
  assert.equal(matchesExactAllowedValue('Oregon', 'WA', normalizeStateEligibility), false);
  assert.equal(matchesExactAllowedValue('York County', 'York', normalizeCountyEligibility), true);
  assert.equal(matchesExactAllowedValue('New York County', 'York', normalizeCountyEligibility), false);
});

test('profile interests match scholarship topics as discovery hints', () => {
  assert.deepEqual(
    findInterestMatches('robotics, music; environmental science', ['Robotics club', 'an environmental science program', 'music education']),
    ['robotics', 'music', 'environmental science'],
  );
  assert.deepEqual(findInterestMatches('art', ['Participants in this award']), []);
  assert.deepEqual(mapCsvHeaders(['Eligible Countries of Residence', 'Interest Areas']), {
    countries: '0',
    interests: '1',
  });
});

test('upcoming deadlines hide awards only when every student is not qualified', () => {
  assert.equal(shouldShowUpcomingAward([]), true);
  assert.equal(shouldShowUpcomingAward(['not qualified']), false);
  assert.equal(shouldShowUpcomingAward(['not qualified', 'not qualified']), false);
  assert.equal(shouldShowUpcomingAward(['not qualified', 'unknown']), true);
  assert.equal(shouldShowUpcomingAward(['not qualified', 'qualified']), true);
});

test('application-list deadline reminders flag overdue, today, and near-term deadlines', () => {
  assert.deepEqual(getDeadlineReminder('2027-01-01', '2027-01-02'), {
    label: 'Deadline passed',
    urgency: 'overdue',
    daysRemaining: -1,
  });
  assert.deepEqual(getDeadlineReminder('2027-01-02', '2027-01-02'), {
    label: 'Due today',
    urgency: 'urgent',
    daysRemaining: 0,
  });
  assert.equal(getDeadlineReminder('2027-01-09', '2027-01-02')?.urgency, 'urgent');
  assert.equal(getDeadlineReminder('2027-01-16', '2027-01-02')?.urgency, 'soon');
  assert.equal(getDeadlineReminder('2027-02-02', '2027-01-02')?.urgency, 'normal');
  assert.equal(getDeadlineReminder('', '2027-01-02'), null);
});

test('application-list selection allows unknown eligibility but blocks known disqualifiers', () => {
  assert.equal(canAddToApplicationList('qualified'), true);
  assert.equal(canAddToApplicationList('unknown'), true);
  assert.equal(canAddToApplicationList('not qualified'), false);
});

test('scholarship list hides awards disqualified for every visible profile', () => {
  assert.equal(shouldShowAwardForProfiles([]), true);
  assert.equal(shouldShowAwardForProfiles(['not qualified']), false);
  assert.equal(shouldShowAwardForProfiles(['not qualified', 'not qualified']), false);
  assert.equal(shouldShowAwardForProfiles(['not qualified', 'unknown']), true);
  assert.equal(shouldShowAwardForProfiles(['not qualified', 'qualified']), true);
});

test('profile fit filters distinguish qualified matches from profiles needing review', () => {
  assert.equal(matchesProfileFitFilter(['qualified', 'not qualified'], 'entered-criteria'), true);
  assert.equal(matchesProfileFitFilter(['unknown', 'not qualified'], 'review'), true);
  assert.equal(matchesProfileFitFilter(['not qualified'], 'entered-criteria'), false);
  assert.equal(matchesProfileFitFilter(['not qualified'], 'review'), false);
  assert.equal(matchesProfileFitFilter(['unknown'], 'potential'), true);
});

test('application requirement filters detect essays and field-specific study without guessing from blank data', () => {
  assert.equal(hasEssayRequirementMention({ eligibility: '', requirements: 'Submit a personal essay.', checklistItems: '' }), true);
  assert.equal(hasEssayRequirementMention({ eligibility: '', requirements: 'Transcript and recommendation required.', checklistItems: '' }), false);
  assert.equal(getEssayRequirementStatus({ eligibility: '', requirements: 'Submit an essay and transcript.', checklistItems: '' }), 'required-or-requested');
  assert.equal(getEssayRequirementStatus({ eligibility: '', requirements: 'No essay is required.', checklistItems: '' }), 'optional');
  assert.equal(getEssayRequirementStatus({ eligibility: '', requirements: 'Transcript and recommendation required.', checklistItems: '' }), 'not-listed');
  assert.equal(hasMajorSpecificRequirement({ major: 'Engineering', eligibility: '', requirements: '', checklistItems: '' }), true);
  assert.equal(hasMajorSpecificRequirement({ major: 'Any undergraduate major', eligibility: '', requirements: '', checklistItems: '' }), false);
  assert.equal(hasMajorSpecificRequirement({ major: '', eligibility: '', requirements: 'Applicant must be pursuing a degree in nursing.', checklistItems: '' }), true);
  assert.equal(hasMajorSpecificRequirement({ major: '', eligibility: '', requirements: '', checklistItems: '' }), false);
});

test('application checklists create one set per child and avoid duplicate tasks', () => {
  const awards = [{ id: 'award-1', checklistItems: 'Request transcript; Draft essay' }];
  const tasks = createChecklistTasks(awards, ['child-1', 'child-2'], [], (() => {
    let id = 0;
    return () => `task-${++id}`;
  })());
  assert.equal(tasks.length, 4);
  assert.equal(new Set(tasks.map(task => `${task.awardId}|${task.childId}|${task.text}`)).size, 4);

  const award: ScholarshipAward = {
    ...awards[0],
    name: 'Test award',
    sponsor: 'Test sponsor',
    amount: '',
    deadline: '',
    states: '',
    counties: '',
    schoolDistricts: '',
    grades: '',
    gpa: '',
    major: '',
    traits: '',
    eligibility: '',
    requirements: '',
    officialUrl: '',
    sourceUrl: '',
    sourceCheckedOn: '',
    verification: 'unverified',
    scamFlags: [],
    effort: '',
    created: fixedToday,
  };
  const repeated = createChecklistTasks([award], ['child-1'], tasks, () => 'unused');
  assert.equal(repeated.length, 0);
});
