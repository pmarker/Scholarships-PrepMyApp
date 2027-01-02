const normalize = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');

const stateAliases = new Map(
  [
    ['Alabama|AL', 'al'], ['Alaska|AK', 'ak'], ['Arizona|AZ', 'az'], ['Arkansas|AR', 'ar'],
    ['California|CA', 'ca'], ['Colorado|CO', 'co'], ['Connecticut|CT', 'ct'], ['Delaware|DE', 'de'],
    ['Florida|FL', 'fl'], ['Georgia|GA', 'ga'], ['Hawaii|HI', 'hi'], ['Idaho|ID', 'id'],
    ['Illinois|IL', 'il'], ['Indiana|IN', 'in'], ['Iowa|IA', 'ia'], ['Kansas|KS', 'ks'],
    ['Kentucky|KY', 'ky'], ['Louisiana|LA', 'la'], ['Maine|ME', 'me'], ['Maryland|MD', 'md'],
    ['Massachusetts|MA', 'ma'], ['Michigan|MI', 'mi'], ['Minnesota|MN', 'mn'], ['Mississippi|MS', 'ms'],
    ['Missouri|MO', 'mo'], ['Montana|MT', 'mt'], ['Nebraska|NE', 'ne'], ['Nevada|NV', 'nv'],
    ['New Hampshire|NH', 'nh'], ['New Jersey|NJ', 'nj'], ['New Mexico|NM', 'nm'], ['New York|NY', 'ny'],
    ['North Carolina|NC', 'nc'], ['North Dakota|ND', 'nd'], ['Ohio|OH', 'oh'], ['Oklahoma|OK', 'ok'],
    ['Oregon|OR', 'or'], ['Pennsylvania|PA', 'pa'], ['Rhode Island|RI', 'ri'], ['South Carolina|SC', 'sc'],
    ['South Dakota|SD', 'sd'], ['Tennessee|TN', 'tn'], ['Texas|TX', 'tx'], ['Utah|UT', 'ut'],
    ['Vermont|VT', 'vt'], ['Virginia|VA', 'va'], ['Washington|WA', 'wa'], ['West Virginia|WV', 'wv'],
    ['Wisconsin|WI', 'wi'], ['Wyoming|WY', 'wy'], ['District of Columbia|DC', 'dc'],
    ['Alberta|AB', 'ab'], ['British Columbia|BC', 'bc'], ['Manitoba|MB', 'mb'], ['New Brunswick|NB', 'nb'],
    ['Newfoundland and Labrador|NL', 'nl'], ['Northwest Territories|NT', 'nt'], ['Nova Scotia|NS', 'ns'],
    ['Nunavut|NU', 'nu'], ['Ontario|ON', 'on'], ['Prince Edward Island|PE', 'pe'],
    ['Quebec|QC', 'qc'], ['Saskatchewan|SK', 'sk'], ['Yukon|YT', 'yt'],
  ].flatMap(([names, code]) => names.split('|').map(name => [normalize(name), code] as const)),
);

export const normalizeStateEligibility = (value: string) => stateAliases.get(normalize(value)) || normalize(value);

const countryAliases: Record<string, string> = {
  us: 'unitedstates',
  usa: 'unitedstates',
  unitedstatesofamerica: 'unitedstates',
  ca: 'canada',
  gb: 'unitedkingdom',
  uk: 'unitedkingdom',
  greatbritain: 'unitedkingdom',
  au: 'australia',
  nz: 'newzealand',
  ie: 'ireland',
  in: 'india',
};

export const normalizeCountryEligibility = (value: string) => {
  const normalized = normalize(value);
  return countryAliases[normalized] || normalized;
};

export const normalizeCountyEligibility = (value: string) =>
  normalize(value).replace(/county$/, '');

export const normalizeDistrictEligibility = (value: string) =>
  normalize(value).replace(/schooldistrict$|district$|sd$/, '');

export const normalizeGradeEligibility = (value: string) => {
  const normalized = normalize(value);
  const collegeYear = normalized.includes('college') || normalized.includes('undergraduate');

  if (collegeYear && (normalized.includes('senior') || normalized.includes('4thyear'))) return 'college-senior';
  if (collegeYear && (normalized.includes('junior') || normalized.includes('3rdyear'))) return 'college-junior';
  if (collegeYear && (normalized.includes('sophomore') || normalized.includes('2ndyear'))) return 'college-sophomore';
  if (collegeYear && (normalized.includes('freshman') || normalized.includes('1styear'))) return 'college-freshman';
  if (normalized.includes('highschool') && normalized.includes('graduate')) return 'highschool-graduate';
  if (normalized.includes('postsecondary') || normalized.includes('technical') || normalized.includes('tradeschool')) return 'postsecondary-student';
  if (normalized.includes('college') || normalized.includes('undergraduate')) return 'college-student';
  if (normalized.includes('highschool') && normalized.includes('student')) return 'highschool-student';
  if (normalized.includes('senior') || /(^|[^0-9])12(th)?([^0-9]|$)/.test(value.toLowerCase())) return 'highschool-senior';
  if (normalized.includes('junior') || /(^|[^0-9])11(th)?([^0-9]|$)/.test(value.toLowerCase())) return 'highschool-junior';
  if (normalized.includes('sophomore') || /(^|[^0-9])10(th)?([^0-9]|$)/.test(value.toLowerCase())) return 'highschool-sophomore';
  if (normalized.includes('freshman') || /(^|[^0-9])9(th)?([^0-9]|$)/.test(value.toLowerCase())) return 'highschool-freshman';
  return normalized;
};

export const splitCriteria = (value: string) =>
  value.split(/[;,|]/).map(item => item.trim()).filter(Boolean);

export const matchesAllowedValue = (
  actual: string,
  allowed: string,
  normalizeValue: (value: string) => string = normalize,
) => {
  if (!actual.trim() || !allowed.trim()) return false;
  const actualValue = normalizeValue(actual);
  return splitCriteria(allowed).some(option => {
    const allowedValue = normalizeValue(option);
    if (allowedValue === 'college-student' && actualValue.startsWith('college-')) return true;
    if (allowedValue === 'postsecondary-student' && (actualValue.startsWith('college-') || actualValue.startsWith('postsecondary-'))) return true;
    if (allowedValue === 'highschool-student' && actualValue.startsWith('highschool-')) return true;
    if (allowedValue === 'highschool-graduate' && (actualValue.startsWith('college-') || actualValue === 'highschool-graduate')) return true;
    return allowedValue && (actualValue === allowedValue || actualValue.includes(allowedValue) || allowedValue.includes(actualValue));
  });
};

export const matchesExactAllowedValue = (
  actual: string,
  allowed: string,
  normalizeValue: (value: string) => string = normalize,
) => {
  if (!actual.trim() || !allowed.trim()) return false;
  const actualValue = normalizeValue(actual);
  return splitCriteria(allowed).some(option => {
    const allowedValue = normalizeValue(option);
    return Boolean(allowedValue) && actualValue === allowedValue;
  });
};

const splitInterestTerms = (value: string) =>
  value.split(/[;,\n|]/).map(item => item.trim()).filter(Boolean);

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const findInterestMatches = (profileInterests: string, opportunityFields: string[]) => {
  const searchableFields = opportunityFields.filter(Boolean);
  return splitInterestTerms(profileInterests).filter(interest => {
    const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(interest)}(?=$|[^a-z0-9])`, 'i');
    return searchableFields.some(field => pattern.test(field));
  });
};

export const missingProfileTraits = (required: string, profileTraits: string) => {
  const profile = normalize(profileTraits);
  return splitCriteria(required).filter(trait => !profile.includes(normalize(trait)));
};

export const shouldShowAwardForProfiles = (matchStatuses: string[]) =>
  matchStatuses.length === 0 || matchStatuses.some(status => status !== 'not qualified');

export const shouldShowUpcomingAward = shouldShowAwardForProfiles;

export const canAddToApplicationList = (matchStatus: string) => matchStatus !== 'not qualified';

export const getDeadlineReminder = (deadline: string, currentDate: string) => {
  if (!deadline) return null;
  const deadlineTime = new Date(`${deadline}T00:00:00`).getTime();
  const currentTime = new Date(`${currentDate}T00:00:00`).getTime();
  if (!Number.isFinite(deadlineTime) || !Number.isFinite(currentTime)) return null;
  const daysRemaining = Math.round((deadlineTime - currentTime) / 86400000);
  if (daysRemaining < 0) return { label: 'Deadline passed', urgency: 'overdue' as const, daysRemaining };
  if (daysRemaining === 0) return { label: 'Due today', urgency: 'urgent' as const, daysRemaining };
  if (daysRemaining <= 7) return { label: `Due in ${daysRemaining} days`, urgency: 'urgent' as const, daysRemaining };
  if (daysRemaining <= 14) return { label: `Due in ${daysRemaining} days`, urgency: 'soon' as const, daysRemaining };
  return { label: `Due in ${daysRemaining} days`, urgency: 'normal' as const, daysRemaining };
};

export const matchesProfileFitFilter = (statuses: string[], filter: string) => {
  if (filter === 'entered-criteria') return statuses.includes('qualified');
  if (filter === 'review') return statuses.includes('unknown');
  return shouldShowAwardForProfiles(statuses);
};

type ApplicationRequirementFields = {
  major: string;
  eligibility: string;
  requirements: string;
  checklistItems: string;
};

export const hasEssayRequirementMention = (award: Pick<ApplicationRequirementFields, 'eligibility' | 'requirements' | 'checklistItems'>) =>
  /\b(?:essay|personal statement|written response|writing sample)\b/i.test(
    `${award.eligibility}\n${award.requirements}\n${award.checklistItems}`,
  );

export const getEssayRequirementStatus = (award: Pick<ApplicationRequirementFields, 'eligibility' | 'requirements' | 'checklistItems'>) => {
  const details = `${award.eligibility}\n${award.requirements}\n${award.checklistItems}`;
  if (/\b(?:no|not|isn't|is not|without)\b[^.\n]{0,40}\b(?:essay|personal statement|written response|writing sample)\b[^.\n]{0,30}\b(?:required|needed|mandatory)\b/i.test(details)
    || /\b(?:essay|personal statement|written response|writing sample)\b[^.\n]{0,30}\b(?:optional|not required|not needed|not mandatory)\b/i.test(details)) {
    return 'optional';
  }
  return hasEssayRequirementMention(award) ? 'required-or-requested' : 'not-listed';
};

export const hasMajorSpecificRequirement = (award: ApplicationRequirementFields) => {
  const structuredMajor = award.major.trim();
  if (structuredMajor && !/^(all|any)\b/i.test(structuredMajor)) return true;

  const details = `${award.eligibility}\n${award.requirements}\n${award.checklistItems}`;
  return /\b(?:must|must be|required|requires|intended|plan(?:s|ning)? to|pursu(?:e|ing)|enroll(?:ed|ment)?|degree in|study in)\b[^.\n]{0,100}\b(?:major|field of study|degree|program)\b/i.test(details)
    || /\b(?:major|field of study|degree|program)\b[^.\n]{0,100}\b(?:required|must|requirement|pursuing|enrolled in)\b/i.test(details);
};

export const parseChecklistItems = (value: string) =>
  value.split(/\n|;|•/).map(item => item.replace(/^\s*[-*]\s*/, '').trim()).filter(Boolean);

export type ChecklistTaskRecord = { id: string; awardId: string; childId: string; text: string; done: boolean; materialId?: string };

export const createChecklistTasks = (
  awards: Array<{ id: string; checklistItems: string }>,
  childIds: string[],
  existingTasks: ChecklistTaskRecord[],
  createId: () => string,
) => {
  const existing = new Set(existingTasks.map(task => `${task.awardId}|${task.childId}|${normalize(task.text)}`));
  const added: ChecklistTaskRecord[] = [];
  awards.forEach(award => childIds.forEach(childId => parseChecklistItems(award.checklistItems).forEach(text => {
    const key = `${award.id}|${childId}|${normalize(text)}`;
    if (existing.has(key)) return;
    existing.add(key);
    added.push({ id: createId(), awardId: award.id, childId, text, done: false });
  })));
  return added;
};
