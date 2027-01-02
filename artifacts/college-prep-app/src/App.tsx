import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ClerkProvider, useAuth, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { shadcn } from '@clerk/themes';
import { AlertTriangle, ArrowDownUp, ArrowRight, BookOpen, Bookmark, CalendarDays, Check, CheckCircle2, ChevronDown, CircleHelp, ClipboardList, ExternalLink, FileText, Filter, GraduationCap, Heart, Home, Import, Link2, Plus, Search, Settings, ShieldCheck, Trash2, Users, X } from 'lucide-react';
import { ResourcesPage } from './components/resources-page';
import { RecheckNotice } from './components/recheck-notice';
import { BrandLogo } from './components/brand-logo';
import { AccountControls, PublicLanding, SignInScreen, SignUpScreen, SubscriptionGate, type AccessReason } from './components/account-access';
import { accountApi, fetchStarterCatalog } from './lib/account-api';
import { directoryAreaStatus, normalizeChildLocation } from './lib/local-foundation-matching';
import { localFoundationDirectories } from './lib/local-foundation-directories';
import { importCsvRows, mapCsvHeaders, parseCsv, type CsvImportResult, type ScholarshipAward } from './lib/scholarship-import';
import { CURATED_CATALOG_VERSION, importCuratedCatalog } from './lib/curated-catalog';
import { EmailReminderSettings } from './components/email-reminders';
import { canAddToApplicationList, createChecklistTasks, findInterestMatches, getDeadlineReminder, getEssayRequirementStatus, hasMajorSpecificRequirement, matchesAllowedValue, matchesExactAllowedValue, matchesProfileFitFilter, missingProfileTraits, normalizeCountryEligibility, normalizeCountyEligibility, normalizeDistrictEligibility, normalizeGradeEligibility, normalizeStateEligibility, parseChecklistItems, shouldShowAwardForProfiles } from './lib/eligibility-matching';

type Child = { id: string; name: string; grade: string; gpa: string; state: string; country: string; major: string; interests: string; activities: string; traits: string; county?: string; schoolDistrict?: string };
type Award = ScholarshipAward & { applicationNeededFor?: string[] };
type Task = { id: string; awardId: string; childId: string; text: string; done: boolean; materialId?: string };
type Material = { id: string; childId: string; type: string; title: string; text: string };
type Store = { children: Child[]; awards: Award[]; tasks: Task[]; materials: Material[]; curatedCatalogVersion?: string };
const STORE_KEY = 'college-prep-local-v1';
const blankStore: Store = { children: [], awards: [], tasks: [], materials: [] };
const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
// en-CA formats as YYYY-MM-DD in the family's local timezone.
const today = () => new Date().toLocaleDateString('en-CA');
const emptyAward = (): Award => ({ id: '', name: '', sponsor: '', amount: '', deadline: '', countries: '', states: '', counties: '', schoolDistricts: '', grades: '', gpa: '', major: '', interests: '', traits: '', eligibility: '', requirements: '', checklistItems: '', officialUrl: '', sourceUrl: '', sourceCheckedOn: '', verification: 'unverified', scamFlags: [], effort: '', created: today() });
const interestMatchesAward = (award: Award, child: Child) =>
  findInterestMatches(child.interests, [award.interests, award.major, award.name, award.eligibility, award.requirements]);
const nav = [
  { href: '/', label: 'Overview', icon: Home }, { href: '/scholarships', label: 'Scholarships', icon: Bookmark },
  { href: '/to-do', label: 'Apply list', icon: ClipboardList },
  { href: '/children', label: 'Children', icon: Users }, { href: '/materials', label: 'Materials', icon: FileText },
  { href: '/resources', label: 'Resources', icon: BookOpen },
  { href: '/digest', label: 'Weekly digest', icon: CalendarDays }, { href: '/settings', label: 'Settings', icon: Settings },
];
const scholarshipDirectories: { title: string; description: string; sources: typeof localFoundationDirectories }[] = [
  {
    title: 'National discovery sources',
    description: 'Search for more leads, then verify each award with its sponsor.',
    sources: [
      { name: 'CareerOneStop Scholarship Finder', url: 'https://www.careeronestop.org/Toolkit/Training/find-scholarships.aspx' },
      { name: 'BigFuture Scholarship Search', url: 'https://bigfuture.collegeboard.org/scholarship-search' },
    ],
  },
  {
    title: 'Pennsylvania state aid',
    description: 'Official PHEAA program information. Review each program’s requirements and application steps.',
    sources: [
      { name: 'PHEAA', url: 'https://www.pheaa.org/' },
      { name: 'Grow PA Scholarship Grant', url: 'https://www.pheaa.org/funding-opportunities/grow-pa-scholarship-grant-program' },
      { name: 'PA State Grant', url: 'https://www.pheaa.org/grants/state-grant-program/apply-renew' },
      { name: 'PA-TIP', url: 'https://www.pheaa.org/funding-opportunities/pa-tip/pa-tip-faq' },
      { name: 'PATH', url: 'https://www.pheaa.org/funding-opportunities/other-educational-aid/path' },
      { name: 'Ready to Succeed Scholarship', url: 'https://www.pheaa.org/funding-opportunities/other-educational-aid/rtss' },
    ],
  },
  {
    title: 'Regional community foundations',
    description: 'These directories can surface donor-funded awards tied to a county, school, or service area.',
    sources: localFoundationDirectories,
  },
];
const money = (v: string) => {
  if (!v) return 'Amount not listed';
  const amount = Number(v.replace(/[,$\s]/g, ''));
  if (!Number.isFinite(amount)) return v;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(amount);
};
const normalize = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const safeHttpUrl = (value: string) => {
  if (!value.trim()) return '';
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '';
  } catch {
    return '';
  }
};
const getScamFlags = (a: Partial<Award>) => {
  const txt = `${a.name || ''} ${a.sponsor || ''} ${a.eligibility || ''} ${a.requirements || ''}`.toLowerCase();
  const promisesGuaranteedAward = /\bguaranteed (?:award|scholarship|money)\b/.test(txt)
    && !/\b(?:not|no|never|isn't|is not)\s+(?:a\s+)?guaranteed (?:award|scholarship|money)\b/.test(txt);
  return [
    /application fee|processing fee|pay to apply|fee to apply/.test(txt) ? 'Mentions an application or processing fee' : '',
    /bank details|bank account|routing number|account number|banking information|direct deposit/.test(txt) ? 'Requests bank details' : '',
    promisesGuaranteedAward ? 'Promises a guaranteed award' : '',
  ].filter(Boolean);
};
const dedupeKey = (a: Partial<Award>) => [normalize(a.name || ''), normalize(a.sponsor || ''), normalize(a.officialUrl || '')].join('|');

const normalizeAward = (value: unknown): Award => {
  const award = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Partial<Record<keyof Award, unknown>>
    : {};
  const defaults = emptyAward();
  const text = (key: keyof Award) => typeof award[key] === 'string' ? award[key] as string : '';
  return {
    id: text('id').trim() || uid(),
    name: text('name'),
    sponsor: text('sponsor'),
    amount: text('amount'),
    deadline: text('deadline'),
    countries: text('countries'),
    states: text('states'),
    counties: text('counties'),
    schoolDistricts: text('schoolDistricts'),
    grades: text('grades'),
    gpa: text('gpa'),
    major: text('major'),
    interests: text('interests'),
    traits: text('traits'),
    eligibility: text('eligibility'),
    requirements: text('requirements'),
    checklistItems: text('checklistItems'),
    officialUrl: text('officialUrl'),
    sourceUrl: text('sourceUrl'),
    sourceCheckedOn: text('sourceCheckedOn'),
    verification: award.verification === 'confirmed' ? 'confirmed' : 'unverified',
    scamFlags: Array.isArray(award.scamFlags)
      ? award.scamFlags.filter((flag): flag is string => typeof flag === 'string')
      : [],
    applicationNeededFor: Array.isArray(award.applicationNeededFor)
      ? [...new Set(award.applicationNeededFor.filter((id): id is string => typeof id === 'string' && Boolean(id.trim())))]
      : [],
    effort: text('effort'),
    created: text('created') || defaults.created,
  };
};

const normalizeChild = (value: unknown): Child | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const child = value as Partial<Child>;
  const text = (entry: unknown) => typeof entry === 'string' ? entry : '';
  return normalizeChildLocation({
    id: text(child.id).trim() || uid(),
    name: text(child.name).trim() || 'Unnamed student',
    grade: text(child.grade),
    gpa: text(child.gpa),
    state: text(child.state),
    country: text(child.country),
    major: text(child.major),
    interests: text(child.interests),
    activities: text(child.activities),
    traits: text(child.traits),
    county: text(child.county),
    schoolDistrict: text(child.schoolDistrict),
  });
};

const normalizeTask = (value: unknown): Task | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const task = value as Partial<Record<keyof Task, unknown>>;
  const text = (key: keyof Task) => typeof task[key] === 'string' ? task[key] as string : '';
  return {
    id: text('id').trim() || uid(),
    awardId: text('awardId').trim(),
    childId: text('childId').trim(),
    text: text('text'),
    done: typeof task.done === 'boolean' ? task.done : false,
    ...(typeof task.materialId === 'string' && task.materialId ? { materialId: task.materialId } : {}),
  };
};

const normalizeStore = (value: unknown): Store => {
  const saved = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Partial<Store>
    : {};
  return {
    ...blankStore,
    ...saved,
    children: Array.isArray(saved.children)
      ? saved.children.map(normalizeChild).filter((child): child is Child => child !== null)
      : [],
    awards: Array.isArray(saved.awards) ? saved.awards.map(award => normalizeAward(award)) : [],
    tasks: Array.isArray(saved.tasks)
      ? saved.tasks.map(normalizeTask).filter((task): task is Task => task !== null)
      : [],
    materials: Array.isArray(saved.materials)
      ? saved.materials.filter((item): item is Material =>
          Boolean(item) && typeof item === 'object'
          && typeof (item as Material).id === 'string'
          && typeof (item as Material).childId === 'string'
          && typeof (item as Material).title === 'string'
          && typeof (item as Material).text === 'string')
      : [],
  };
};

const readLegacyStore = (): Store | null => {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const saved = normalizeStore(JSON.parse(raw));
    return saved.children.length || saved.awards.length || saved.tasks.length || saved.materials.length
      ? saved
      : null;
  } catch {
    return null;
  }
};

const withCurrentCatalog = (base: Store, csv: string): Store => {
  if (base.curatedCatalogVersion === CURATED_CATALOG_VERSION) return base;

  const imported = importCuratedCatalog(csv, base.awards, { today: today(), createId: uid });
  return {
    ...base,
    awards: imported.awards,
    curatedCatalogVersion: CURATED_CATALOG_VERSION,
  };
};

const createStarterStore = (csv: string): Store =>
  withCurrentCatalog({ ...blankStore }, csv);

function WorkspaceApp({
  accessReason,
  canManageBilling,
  accessEndsAt,
}: {
  accessReason: AccessReason;
  canManageBilling: boolean;
  accessEndsAt: string | null;
}) {
  const { signOut } = useClerk();
  const [store, setStore] = useState<Store>(blankStore);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [workspaceError, setWorkspaceError] = useState('');
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [legacyStore, setLegacyStore] = useState<Store | null>(null);
  const [legacyCopyAvailable, setLegacyCopyAvailable] = useState(false);
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'error'>('saved');
  const [loc, setLoc] = useLocation();
  const [toast, setToast] = useState('');
  const [childModal, setChildModal] = useState<Child | null | false>(false);
  const [awardModal, setAwardModal] = useState<Award | null | false>(false);
  const [materialModal, setMaterialModal] = useState<Material | null | false>(false);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [csvImportResult, setCsvImportResult] = useState<CsvImportResult | null>(null);
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [pasteUrls, setPasteUrls] = useState('');
  const [query, setQuery] = useState('');
  const [filterChild, setFilterChild] = useState('all');
  const [filterProfileFit, setFilterProfileFit] = useState('potential');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterInterest, setFilterInterest] = useState('all');
  const [filterEssay, setFilterEssay] = useState('all');
  const [filterMajor, setFilterMajor] = useState('all');
  const [filterDeadline, setFilterDeadline] = useState('all');
  const [sort, setSort] = useState('deadline');
  const [activeAward, setActiveAward] = useState('');
  const [taskChild, setTaskChild] = useState<Record<string, string>>({});
  const [taskText, setTaskText] = useState<Record<string, string>>({});
  const [childPage, setChildPage] = useState('all');
  const fileRef = useRef<HTMLInputElement>(null);
  const storeRef = useRef(store);
  const savingRef = useRef(false);
  const queuedSaveRef = useRef(false);
  storeRef.current = store;

  useEffect(() => {
    let cancelled = false;
    const loadWorkspace = async () => {
      setWorkspaceLoading(true);
      setWorkspaceError('');
      try {
        const [{ workspace }, catalog] = await Promise.all([
          accountApi<{ workspace: unknown | null }>('/workspace'),
          fetchStarterCatalog(),
        ]);
        const oldBrowserCopy = readLegacyStore();
        if (cancelled) return;
        setLegacyCopyAvailable(Boolean(oldBrowserCopy));

        if (workspace) {
          setStore(withCurrentCatalog(normalizeStore(workspace), catalog));
          setWorkspaceReady(true);
        } else if (oldBrowserCopy) {
          setLegacyStore(withCurrentCatalog(oldBrowserCopy, catalog));
          setStore(createStarterStore(catalog));
          setWorkspaceReady(false);
        } else {
          setStore(createStarterStore(catalog));
          setWorkspaceReady(true);
        }
      } catch {
        if (!cancelled) setWorkspaceError('Your account workspace could not be loaded. Check your connection and try again.');
      } finally {
        if (!cancelled) setWorkspaceLoading(false);
      }
    };
    void loadWorkspace();
    return () => { cancelled = true; };
  }, []);

  const saveWorkspaceRef = useRef<() => Promise<void>>(async () => undefined);
  saveWorkspaceRef.current = async () => {
    if (savingRef.current) {
      queuedSaveRef.current = true;
      return;
    }
    savingRef.current = true;
    try {
      do {
        queuedSaveRef.current = false;
        const snapshot = storeRef.current;
        await accountApi('/workspace', {
          method: 'PUT',
          body: JSON.stringify({ workspace: snapshot }),
        });
        setSaveState('saved');
        if (JSON.stringify(storeRef.current) !== JSON.stringify(snapshot)) queuedSaveRef.current = true;
      } while (queuedSaveRef.current);
    } catch {
      setSaveState('error');
    } finally {
      savingRef.current = false;
    }
  };

  useEffect(() => {
    if (!workspaceReady || workspaceLoading || workspaceError) return;
    setSaveState('saving');
    const timer = window.setTimeout(() => { void saveWorkspaceRef.current(); }, 600);
    return () => window.clearTimeout(timer);
  }, [store, workspaceReady, workspaceLoading, workspaceError]);

  useEffect(() => { if (!toast) return undefined; const t = window.setTimeout(() => setToast(''), 3200); return () => clearTimeout(t); }, [toast]);
  const patch = <K extends keyof Store>(key: K, value: Store[K]) => setStore(s => ({ ...s, [key]: value }));
  const children = store.children;
  const directoryProfile = children.find(c => c.id === filterChild);
  const taskCount = store.tasks.filter(t => !t.done).length;
  const applicationListCount = store.awards.reduce((count, award) => count + (award.applicationNeededFor?.length || 0), 0);

  const matches = (award: Award, child: Child) => {
    const reasons: string[] = [], checks: string[] = [], unknown: string[] = [], structuredUnknown: string[] = [];
    const addStructuredUnknown = (note: string) => { unknown.push(note); structuredUnknown.push(note); };
    const structured = [
      { label: 'Country', allowed: award.countries, actual: child.country, normalize: normalizeCountryEligibility, exact: true },
      { label: 'State', allowed: award.states, actual: child.state, normalize: normalizeStateEligibility, exact: true },
      { label: 'County', allowed: award.counties, actual: child.county || '', normalize: normalizeCountyEligibility, exact: true },
      { label: 'School district', allowed: award.schoolDistricts, actual: child.schoolDistrict || '', normalize: normalizeDistrictEligibility, exact: true },
      { label: 'Grade', allowed: award.grades, actual: child.grade, normalize: normalizeGradeEligibility },
      { label: 'Major', allowed: award.major, actual: child.major, normalize: (value: string) => normalize(value) },
    ];
    if (!structured.some(item => item.allowed.trim()) && !award.gpa.trim() && !award.traits.trim()) addStructuredUnknown('No structured eligibility criteria entered for this award');
    structured.forEach(({ label, allowed, actual, normalize: normalizeValue, exact }) => {
      if (!allowed.trim()) return;
      if (label === 'Major' && /^(all|any)\b/i.test(allowed.trim())) return;
      if (!actual.trim()) addStructuredUnknown(`Add ${label.toLowerCase()} to ${child.name}'s profile`);
      else {
        const match = exact
          ? matchesExactAllowedValue(actual, allowed, normalizeValue)
          : matchesAllowedValue(actual, allowed, normalizeValue);
        if (!match && label === 'Major') addStructuredUnknown(`Confirm whether ${actual} meets the listed field requirement: ${allowed}`);
        else if (!match) reasons.push(`${label}: ${actual} does not match ${allowed}`);
        else checks.push(`${label}: ${actual} matches the listed criteria`);
      }
    });
    if (award.gpa.trim()) {
      const required = Number(award.gpa), actual = Number(child.gpa);
      if (!child.gpa) addStructuredUnknown(`Add GPA to ${child.name}'s profile`);
      else if (Number.isNaN(required) || Number.isNaN(actual)) addStructuredUnknown('GPA requirement or profile value could not be compared');
      else if (actual < required) reasons.push(`GPA ${child.gpa} is below ${award.gpa}`);
      else checks.push(`GPA ${child.gpa} meets the listed minimum`);
    }
    if (award.traits.trim()) {
      if (!child.traits.trim()) addStructuredUnknown(`Confirm the eligibility traits on ${child.name}'s profile`);
      else {
        const missing = missingProfileTraits(award.traits, child.traits);
        if (missing.length) addStructuredUnknown(`Confirm these traits for ${child.name}: ${missing.join(', ')}`);
        else checks.push('Listed eligibility traits appear in the profile');
      }
    }
    if (award.eligibility.trim() || award.requirements.trim()) unknown.push('Free-text eligibility and requirements need your review');
    const status = reasons.length ? 'not qualified' : unknown.length ? 'unknown' : 'qualified';
    const structuredStatus = reasons.length ? 'not qualified' : structuredUnknown.length ? 'unknown' : checks.length ? 'qualified' : 'unknown';
    return { status, structuredStatus, reasons: [...checks, ...reasons, ...unknown] };
  };
  const visibleAwards = useMemo(() => store.awards.filter(a => {
    const q = query.toLowerCase();
    const textMatch = !q || `${a.name} ${a.sponsor} ${a.eligibility} ${a.requirements}`.toLowerCase().includes(q);
    const childMatch = filterChild === 'all'
      ? shouldShowAwardForProfiles(children.map(child => matches(a, child).status))
      : (children.find(c => c.id === filterChild) && matches(a, children.find(c => c.id === filterChild)!).status !== 'not qualified');
    const statusMatch = filterStatus === 'all'
      || (filterStatus === 'unverified' ? a.verification === 'unverified'
        : filterStatus === 'flags' ? a.scamFlags.length > 0
          : filterStatus === 'application-needed' && Boolean(a.applicationNeededFor?.length));
    const interestChildren = filterChild === 'all' ? children : children.filter(child => child.id === filterChild);
    const interestMatch = filterInterest === 'all' || interestChildren.some(child => interestMatchesAward(a, child).length > 0);
    const profileStatuses = interestChildren.map(child => matches(a, child).status);
    const profileFitStatuses = filterProfileFit === 'entered-criteria'
      ? interestChildren.map(child => matches(a, child).structuredStatus)
      : profileStatuses;
    const profileFitMatch = filterProfileFit === 'potential'
      ? childMatch
      : matchesProfileFitFilter(profileFitStatuses, filterProfileFit);
    const essayStatus = getEssayRequirementStatus(a);
    const essayMatch = filterEssay === 'all'
      || essayStatus === filterEssay;
    const majorSpecific = hasMajorSpecificRequirement(a);
    const majorMatch = filterMajor === 'all'
      || (filterMajor === 'specific' ? majorSpecific : !majorSpecific);
    const deadlineMatch = filterDeadline === 'all' || Boolean(a.deadline && a.deadline >= today());
    return textMatch && profileFitMatch && statusMatch && interestMatch && essayMatch && majorMatch && deadlineMatch;
  }).sort((a, b) => {
    if (sort === 'amount') return Number(b.amount.replace(/[,$\s]/g, '') || 0) - Number(a.amount.replace(/[,$\s]/g, '') || 0);
    if (sort === 'effort') return (Number(a.effort) || 99) - (Number(b.effort) || 99);
    return (a.deadline || '9999').localeCompare(b.deadline || '9999');
  }), [store.awards, query, filterChild, filterProfileFit, filterStatus, filterInterest, filterEssay, filterMajor, filterDeadline, sort, children]);

  const saveChild = (c: Child) => {
    const updated = c.id ? children.map(x => x.id === c.id ? { ...x, ...c } : x) : [...children, { ...c, id: uid() }];
    patch('children', updated); setChildModal(false); setToast(c.id ? 'Profile updated' : 'Profile added');
  };
  const removeChild = (id: string) => {
    const name = children.find(c => c.id === id)?.name || 'this child';
    if (!window.confirm(`Delete ${name}'s profile? Their checklist items and materials will also be removed.`)) return;
    patch('children', children.filter(c => c.id !== id));
    patch('awards', store.awards.map(award => ({ ...award, applicationNeededFor: (award.applicationNeededFor || []).filter(childId => childId !== id) })));
    patch('tasks', store.tasks.filter(t => t.childId !== id)); patch('materials', store.materials.filter(m => m.childId !== id));
    setToast('Profile and related account records removed');
  };
  const saveAward = (a: Award) => {
    if (a.deadline && a.deadline < today()) { setToast('This award deadline has passed, so it was not saved'); return; }
    if ((a.officialUrl && !safeHttpUrl(a.officialUrl)) || (a.sourceUrl && !safeHttpUrl(a.sourceUrl))) { setToast('Use a valid HTTP or HTTPS link'); return; }
    a.officialUrl = safeHttpUrl(a.officialUrl);
    a.sourceUrl = safeHttpUrl(a.sourceUrl);
    const duplicate = store.awards.find(x => x.id !== a.id && dedupeKey(x) === dedupeKey(a));
    if (duplicate) { setToast('This award appears to be a duplicate, so it was not added'); return; }
    a.scamFlags = getScamFlags(a);
    if (a.id) patch('awards', store.awards.map(x => x.id === a.id ? a : x));
    else {
      const saved = { ...a, id: uid(), created: today(), verification: 'unverified' as const };
      patch('awards', [...store.awards, saved]);
      const suggestions = parseChecklistItems(saved.checklistItems);
      if (suggestions.length && children.length) {
        const generated: Task[] = children.flatMap(child => suggestions.map(text => ({ id: uid(), awardId: saved.id, childId: child.id, text, done: false })));
        patch('tasks', [...store.tasks, ...generated]);
      }
    }
    setAwardModal(false); setToast(a.id ? 'Award updated' : 'Award saved as unverified');
  };
  const toggleApplicationNeeded = (awardId: string, childId: string) => {
    const award = store.awards.find(item => item.id === awardId);
    const child = children.find(item => item.id === childId);
    if (!award || !child) return;
    const isMarked = award.applicationNeededFor?.includes(childId) || false;
    const matchStatus = matches(award, child).status;
    if (!isMarked && !canAddToApplicationList(matchStatus)) {
      setToast('This profile has a listed disqualifying criterion; the award was not added');
      return;
    }
    patch('awards', store.awards.map(item => item.id !== awardId ? item : {
      ...item,
      applicationNeededFor: isMarked
        ? (item.applicationNeededFor || []).filter(id => id !== childId)
        : [...(item.applicationNeededFor || []), childId],
    }));
    setToast(isMarked
      ? `Removed ${child.name} from your application list`
      : matchStatus === 'qualified'
        ? `Added ${child.name}'s application to your list`
        : `Added for ${child.name}; eligibility still needs review`);
  };
  const removeExpired = () => {
    const keep = store.awards.filter(a => !a.deadline || a.deadline >= today());
    const removed = store.awards.length - keep.length;
    patch('awards', keep); patch('tasks', store.tasks.filter(t => keep.some(a => a.id === t.awardId)));
    setToast(removed ? `${removed} expired ${removed === 1 ? 'award' : 'awards'} removed` : 'No expired awards to remove');
  };
  const addLinks = () => {
    const links = pasteUrls.split(/[\n,;\s]+/).map(s => s.trim()).filter(Boolean);
    if (!links.length) return;
    let count = 0, rejected = 0;
    const next = [...store.awards];
    links.forEach(raw => {
      let url = raw; if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
      const safeUrl = safeHttpUrl(url);
      if (!safeUrl) { rejected++; return; }
      try { const parsed = new URL(safeUrl); const name = parsed.hostname.replace(/^www\./, '').split('.')[0].replace(/[-_]/g, ' ').replace(/\b\w/g, x => x.toUpperCase()); const a = { ...emptyAward(), id: uid(), name, sponsor: parsed.hostname.replace(/^www\./, ''), officialUrl: safeUrl, sourceUrl: safeUrl, created: today() }; if (!next.some(x => dedupeKey(x) === dedupeKey(a))) { next.push(a); count++; } } catch { rejected++; }
    });
    patch('awards', next); setPasteUrls(''); setToast(`${count} link${count === 1 ? '' : 's'} saved unverified${rejected ? `; ${rejected} invalid link${rejected === 1 ? '' : 's'} skipped` : ''}`);
  };
  const readCsvFile = async (file?: File) => {
    if (!file) return;
    const text = await file.text(); const rows = parseCsv(text);
    setCsvImportResult(null);
    setCsvRows(rows);
    setColumnMap(mapCsvHeaders(rows[0] || []));
  };
  const importCsv = () => {
    if (!csvRows.length) return;
    const { awards, result } = importCsvRows(csvRows, columnMap, store.awards, { today: today(), createId: uid });
    patch('awards', awards); setCsvImportResult(result); setCsvRows([]); if (fileRef.current) fileRef.current.value = '';
  };
  const saveMaterial = (m: Material) => {
    patch('materials', m.id ? store.materials.map(x => x.id === m.id ? m : x) : [...store.materials, { ...m, id: uid() }]);
    setMaterialModal(false); setToast(m.id ? 'Material updated' : 'Material saved');
  };
  const toggleTask = (id: string) => patch('tasks', store.tasks.map(t => t.id === id ? { ...t, done: !t.done } : t));
  const addTaskFor = (awardId: string, childId: string, text: string) => {
    const value = text.trim();
    if (!value || !children.some(child => child.id === childId) || !store.awards.some(award => award.id === awardId)) return;
    patch('tasks', [...store.tasks, { id: uid(), awardId, childId, text: value, done: false }]);
    setToast('Checklist step added');
  };
  const addTask = (awardId: string) => {
    const childId = taskChild[awardId] || children[0]?.id, text = taskText[awardId]?.trim();
    if (!childId || !text) return;
    addTaskFor(awardId, childId, text);
    setTaskText(v => ({ ...v, [awardId]: '' }));
  };
  const generateChecklist = (awardId: string, childId: string) => {
    const award = store.awards.find(item => item.id === awardId);
    if (!award || !childId) return;
    const generated = createChecklistTasks([award], [childId], store.tasks, uid) as Task[];
    if (!generated.length) { setToast('A checklist already exists for this student'); return; }
    patch('tasks', [...store.tasks, ...generated]);
    setToast(`Added ${generated.length} suggested checklist steps`);
  };
  const attachMaterial = (taskId: string, materialId: string) => patch('tasks', store.tasks.map(t => t.id === taskId ? { ...t, materialId: materialId || undefined } : t));
  const exportData = () => {
    const blob = new Blob([JSON.stringify(store, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'college-prep-account-backup.json'; a.click(); URL.revokeObjectURL(url);
  };
  const clearData = async () => {
    if (!window.confirm('Permanently clear every profile, award, checklist and material in your account? This cannot be undone. An old browser copy, if present, is separate.')) return;
    try {
      await accountApi('/workspace', { method: 'DELETE' });
      setStore({ ...blankStore, curatedCatalogVersion: CURATED_CATALOG_VERSION });
      setToast('Account workspace cleared');
    } catch {
      setToast('Could not clear account data. Try again.');
    }
  };
  const clearLegacyCopy = () => {
    if (!window.confirm('Remove the old College Prep data saved in this browser? This does not change the account copy.')) return;
    localStorage.removeItem(STORE_KEY);
    setLegacyCopyAvailable(false);
    setToast('Old browser copy removed');
  };
  const importLegacyCopy = () => {
    if (!legacyStore) return;
    setStore(legacyStore);
    setLegacyStore(null);
    setWorkspaceReady(true);
    setToast('Browser data copied to this account');
  };
  const startFresh = () => {
    setLegacyStore(null);
    setWorkspaceReady(true);
    setToast('Started a new account workspace');
  };
  const confirmPageVisit = (a: Award) => {
    const officialUrl = safeHttpUrl(a.officialUrl);
    if (!officialUrl) { setToast('Add a valid HTTP or HTTPS sponsor URL before confirming'); return; }
    window.open(officialUrl, '_blank', 'noopener,noreferrer');
    if (window.confirm('Did you open the sponsor page and manually confirm this award is listed there?')) {
      patch('awards', store.awards.map(x => x.id === a.id ? { ...x, verification: 'confirmed' } : x));
      setToast('Marked as manually confirmed by you');
    }
  };
  const activeNav = nav.find(n => n.href === loc)?.label || 'Overview';
  if (workspaceLoading) {
    return <div className="workspace-state"><div className="auth-loading"><GraduationCap size={24}/><p>Loading your private workspace…</p></div></div>;
  }
  if (workspaceError) {
    return <div className="workspace-state"><section className="workspace-state-card"><span className="eyebrow">ACCOUNT WORKSPACE</span><h1 className="font-editorial">We couldn't load your data.</h1><p>{workspaceError}</p><button className="button primary" onClick={() => window.location.reload()}>Try again</button><button className="button subtle" onClick={() => window.location.reload()}>Sign in again</button></section></div>;
  }
  if (!workspaceReady && legacyStore) {
    return <LegacyImportScreen
      childCount={legacyStore.children.length}
      awardCount={legacyStore.awards.length}
      materialCount={legacyStore.materials.length}
      onImport={importLegacyCopy}
      onStartFresh={startFresh}
      onSignOut={() => signOut({ redirectUrl: import.meta.env.BASE_URL.replace(/\/$/, '') || '/' })}
    />;
  }
  const shell = (content: ReactNode) => <div className="app-shell">
    <aside className="sidebar">
      <Link href="/" className="brand" aria-label="Scholarships - Prep My Apps home"><BrandLogo className="sidebar-brand-logo" onDark/></Link>
      <div className="side-caption">YOUR SPACE</div>
      <nav aria-label="Main navigation">{nav.map(n => { const Icon = n.icon; const badgeCount = n.href === '/digest' ? taskCount : n.href === '/to-do' ? applicationListCount : 0; return <Link key={n.href} href={n.href} className={`nav-link ${loc === n.href ? 'is-active' : ''}`} data-testid={`link-nav-${n.label.toLowerCase().replace(/\s/g, '-')}`}><Icon size={17}/><span>{n.label}</span>{badgeCount > 0 && <i>{badgeCount}</i>}</Link>; })}</nav>
      <div className="sidebar-bottom"><div className="local-note"><ShieldCheck size={16}/><p><b>Private by design</b><br/>Only this signed-in family account can access the workspace.</p></div><span className="side-foot">A little more organized, together.</span></div>
    </aside>
      <main className="main-area"><header className="topbar"><div className="mobile-brand"><BrandLogo className="mobile-brand-logo"/></div><div className="crumb">FAMILY WORKSPACE <span>/</span> {activeNav.toUpperCase()}</div><div className="topbar-actions"><span className={`save-indicator ${saveState}`} aria-live="polite">{saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed' : 'Saved'}</span><Link className="top-action" href="/settings"><ShieldCheck size={15}/> Account & privacy</Link><AccountControls reason={accessReason} canManageBilling={canManageBilling} accessEndsAt={accessEndsAt}/></div></header><div className="page-wrap">{content}</div></main>
    {toast && <div className="toast" role="status"><CheckCircle2 size={17}/>{toast}</div>}
    {childModal !== false && <ChildEditor initial={childModal} onClose={() => setChildModal(false)} onSave={saveChild}/>}
    {awardModal !== false && <AwardEditor initial={awardModal} onClose={() => setAwardModal(false)} onSave={saveAward}/>}
    {materialModal !== false && <MaterialEditor initial={materialModal} children={children} onClose={() => setMaterialModal(false)} onSave={saveMaterial}/>}
  </div>;

  return <Switch>
    <Route path="/">{shell(<Overview store={store} matches={matches} setAwardModal={setAwardModal} setChildModal={setChildModal} setLoc={setLoc}/>)}</Route>
    <Route path="/scholarships">{shell(<section className="fade-up">
       <PageHeading eyebrow="THE OPPORTUNITY SHELF" title="Scholarships" desc="Bring the possibilities you find into one thoughtful place. Import a list, save links, or add an award by hand." action={<button className="button primary" onClick={() => setAwardModal(null)}><Plus size={16}/> Add award</button>}/>
        <div className="catalog-note"><ShieldCheck size={16}/><p><b>Starter scholarship list loaded.</b> {store.awards.filter(a => a.sourceCheckedOn).length} listings have sponsor pages reviewed as of Dec. 18, 2026. Awards and deadlines can change; open the sponsor page before applying. Your profiles and saved materials stay in this account.</p></div>
       <div className="import-grid">
         <div className="panel import-panel"><div className="panel-head"><span className="icon-square"><Import size={17}/></span><div><h3>Import a list</h3><p>CSV records are saved to this account.</p></div></div>
          <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={e => readCsvFile(e.target.files?.[0])} className="file-input" aria-label="Choose CSV file" data-testid="input-csv"/>
          {!csvRows.length ? <button className="button secondary full" onClick={() => fileRef.current?.click()}><Import size={15}/> Choose CSV file</button> : <div className="csv-map">
            <p className="tiny-help">{csvRows.length - 1} rows found. Match your column headings below.</p>
            <div className="mapping-grid">{['name','sponsor','amount','deadline','officialUrl','sourceUrl','countries','states','counties','schoolDistricts','grades','gpa','major','interests','traits','eligibility','requirements','effort'].map(f => <label key={f}>{f === 'officialUrl' ? 'Application / official page URL' : f === 'sourceUrl' ? 'Eligibility & requirements page URL' : f === 'countries' ? 'Eligible countries of residence' : f === 'interests' ? 'Interest areas' : f[0].toUpperCase() + f.slice(1)}<select value={columnMap[f] ?? ''} onChange={e => setColumnMap({ ...columnMap, [f]: e.target.value })}><option value="">Not mapped</option>{(csvRows[0] || []).map((h, i) => <option value={i} key={i}>{h || `Column ${i + 1}`}</option>)}</select></label>)}</div>
            <button className="button primary full" onClick={importCsv}>Import {csvRows.length - 1} rows</button>
          </div>}
          <p className="tiny-help">Recognizes common heading synonyms. Imported records always begin unverified.</p>
          {csvImportResult && <div className="csv-import-result" role="status" aria-live="polite">
            <h4>Import complete</h4>
            <p>{csvImportResult.imported} imported · {csvImportResult.skipped.length} skipped</p>
            {csvImportResult.skipped.length > 0
              ? <ul>{csvImportResult.skipped.map((row, index) => <li key={`${row.rowNumber}-${index}`}><b>CSV row {row.rowNumber}: {row.name}</b><span>{row.reason}</span></li>)}</ul>
              : <p className="tiny-help">Every row was imported as an unverified award.</p>}
          </div>}
        </div>
        <div className="panel import-panel"><div className="panel-head"><span className="icon-square coral"><Link2 size={17}/></span><div><h3>Save links to review</h3><p>We'll create a blank record from each URL.</p></div></div><textarea value={pasteUrls} onChange={e => setPasteUrls(e.target.value)} rows={4} placeholder="Paste official or source URLs, one per line" aria-label="Paste scholarship URLs" data-testid="input-paste-urls"/><button className="button secondary full" onClick={addLinks}><Plus size={15}/> Add pasted links</button><p className="tiny-help">No page is opened or read by this app. Add the award details yourself.</p></div>
      </div>
      <div className="toolbar"><div className="searchbox"><Search size={17}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by name, sponsor or keywords" aria-label="Search awards" data-testid="input-search-awards"/></div>
        <label className="select-wrap"><Users size={15}/><select value={filterChild} onChange={e => setFilterChild(e.target.value)} aria-label="Filter by child"><option value="all">All children</option>{children.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</select><ChevronDown size={14}/></label>
        <label className="select-wrap"><CheckCircle2 size={15}/><select value={filterProfileFit} onChange={e => setFilterProfileFit(e.target.value)} aria-label="Filter by profile match" disabled={!children.length} data-testid="filter-profile-match"><option value="potential">Potential profile matches</option><option value="entered-criteria">Matches entered criteria</option><option value="review">Needs profile review</option></select><ChevronDown size={14}/></label>
        <label className="select-wrap"><Filter size={15}/><select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} aria-label="Filter awards"><option value="all">All records</option><option value="application-needed">Application needed</option><option value="unverified">Unverified</option><option value="flags">Safety flags</option></select><ChevronDown size={14}/></label>
         <label className="select-wrap"><Heart size={15}/><select value={filterInterest} onChange={e => setFilterInterest(e.target.value)} aria-label="Filter by profile interests" disabled={!children.length}><option value="all">All interest fits</option><option value="matching">Profile interest matches</option></select><ChevronDown size={14}/></label>
        <label className="select-wrap"><FileText size={15}/><select value={filterEssay} onChange={e => setFilterEssay(e.target.value)} aria-label="Filter by essay requirements" data-testid="filter-essay-requirement"><option value="all">Any essay status</option><option value="required-or-requested">Essay required or requested</option><option value="optional">Essay optional / not required</option><option value="not-listed">No essay listed</option></select><ChevronDown size={14}/></label>
        <label className="select-wrap"><GraduationCap size={15}/><select value={filterMajor} onChange={e => setFilterMajor(e.target.value)} aria-label="Filter by major requirements" data-testid="filter-major-requirement"><option value="all">Any major requirement</option><option value="specific">Specific major or study</option><option value="not-specific">No major requirement listed</option></select><ChevronDown size={14}/></label>
        <label className="select-wrap"><CalendarDays size={15}/><select value={filterDeadline} onChange={e => setFilterDeadline(e.target.value)} aria-label="Filter by deadline" data-testid="filter-upcoming-deadline"><option value="all">All deadlines</option><option value="upcoming">Upcoming only</option></select><ChevronDown size={14}/></label>
        <label className="select-wrap"><ArrowDownUp size={15}/><select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort awards"><option value="deadline">Deadline soon</option><option value="amount">Largest amount</option><option value="effort">Lowest effort</option></select><ChevronDown size={14}/></label>
        <button className="button subtle" onClick={removeExpired}><Trash2 size={15}/> Remove expired</button>
      </div>
      <p className="tiny-help eligibility-filter-note">Awards marked “not qualified” for the selected student are hidden. “Matches entered criteria” means the entered structured criteria fit; review free-text requirements on the sponsor page before relying on a match. Essay and major filters use saved listing details; “No essay listed” or “No major requirement listed” means the listing may be incomplete, not that the sponsor has no such requirement.</p>
       {visibleAwards.length ? <div className="award-list">{visibleAwards.map(a => <AwardCard key={a.id} award={a} children={children} matches={matches} toggleApplicationNeeded={toggleApplicationNeeded} tasks={store.tasks.filter(t => t.awardId === a.id)} materials={store.materials} active={activeAward === a.id} onToggle={() => setActiveAward(activeAward === a.id ? '' : a.id)} onEdit={() => setAwardModal(a)} onDelete={() => { if (window.confirm(`Remove ${a.name}?`)) { patch('awards', store.awards.filter(x => x.id !== a.id)); patch('tasks', store.tasks.filter(t => t.awardId !== a.id)); } }} onVerify={() => confirmPageVisit(a)} generateChecklist={generateChecklist} taskChild={taskChild[a.id] || children[0]?.id || ''} setTaskChild={id => setTaskChild({ ...taskChild, [a.id]: id })} taskText={taskText[a.id] || ''} setTaskText={v => setTaskText({ ...taskText, [a.id]: v })} addTask={() => addTask(a.id)} toggleTask={toggleTask} removeTask={id => patch('tasks', store.tasks.filter(t => t.id !== id))} attachMaterial={attachMaterial}/>)}</div> : <Empty title={store.awards.length ? 'No awards match those filters' : 'Your shelf is ready'} text={store.awards.length ? filterInterest === 'matching' ? 'No saved awards match these interests. Add interest areas to awards or adjust the profile interests.' : 'Try another search or loosen a filter.' : 'Import a CSV, paste a link you found, or add an award by hand. There are no active starter listings yet.'} action={!store.awards.length ? <button className="button primary" onClick={() => setAwardModal(null)}><Plus size={15}/> Add your first award</button> : undefined}/>}
      <section className="directory-section" aria-labelledby="directory-heading">
        <div className="section-title directory-heading"><div><span className="eyebrow">KEEP SEARCHING</span><h2 id="directory-heading" className="font-editorial">Scholarship directories</h2></div></div>
        <p className="directory-intro">Use these links as discovery sources to find possible leads. Confirm current eligibility and deadlines, then apply through the scholarship provider’s official page. Some providers use an outside application portal.</p>
         <div className="directory-location-check">
           <label>Check regional listings for <select value={filterChild} onChange={e => setFilterChild(e.target.value)} aria-label="Choose a student for regional foundation matching"><option value="all">Choose a student</option>{children.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
           <p>{directoryProfile?.county || directoryProfile?.schoolDistrict
             ? `Comparing ${directoryProfile.name}'s profile location with the service areas named by each directory.`
             : 'Add a county or school district to a student profile to highlight named service areas.'}</p>
         </div>
         <div className="directory-grid">{scholarshipDirectories.map(group => <article className="panel directory-card" key={group.title}>
          <h3>{group.title}</h3><p>{group.description}</p>
           <ul>{[...group.sources].sort((a, b) => Number(directoryAreaStatus(b, directoryProfile) === 'matched') - Number(directoryAreaStatus(a, directoryProfile) === 'matched')).map(source => {
             const areaStatus = group.title === 'Regional community foundations' ? directoryAreaStatus(source, directoryProfile) : '';
             return <li key={source.name}>
               <a href={source.url} target="_blank" rel="noopener noreferrer" data-testid={`link-directory-${source.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>{source.name}<ExternalLink size={13} aria-hidden="true"/></a>
               {areaStatus && <span className={`directory-area-status ${areaStatus}`}>{areaStatus === 'matched' ? 'Area listed' : areaStatus === 'unknown' ? 'No exact area listed' : areaStatus === 'no-location' ? 'Add profile location' : 'Choose a student'}</span>}
               {source.regionNote && <small className="directory-region-note">{source.regionNote}</small>}
               {source.serviceAreaEvidence?.length ? <small className="directory-region-note">Named district awards: {source.serviceAreaEvidence.map((evidence, index) => <span key={evidence.name}>{index > 0 ? ', ' : ''}<a className="directory-evidence-link" href={evidence.url} target="_blank" rel="noopener noreferrer">{evidence.name}</a></span>)}</small> : null}
             </li>;
           })}</ul>
        </article>)}</div>
         <p className="directory-eligibility-note"><ShieldCheck size={15}/> A listed area is only a discovery hint. Always confirm current service-area rules and award eligibility directly with the foundation.</p>
      </section>
      <p className="stop-note"><ShieldCheck size={16}/> Stop before submitting: this workspace helps organize, not apply. Review every requirement and complete any application yourself on the sponsor's site.</p>
    </section>)}</Route>
     <Route path="/to-do">{shell(<ApplicationListPage store={store} children={children} matches={matches} onToggleApplication={toggleApplicationNeeded} onToggleTask={toggleTask} onRemoveTask={id => patch('tasks', store.tasks.filter(task => task.id !== id))} onAddTask={addTaskFor} onGenerateChecklist={generateChecklist} onFindScholarships={() => setLoc('/scholarships')}/>)}</Route>
     <Route path="/children">{shell(<section className="fade-up"><PageHeading eyebrow="THE PEOPLE BEHIND THE PLAN" title="Children" desc="Keep each student's details together to make eligibility checks more useful." action={<button className="button primary" onClick={() => setChildModal(null)}><Plus size={16}/> Add child</button>}/>
      {!children.length ? <Empty title="Start with a student profile" text="Add a nickname and the details you want to use for matching. Only enter information you're comfortable saving in this account." action={<button className="button primary" onClick={() => setChildModal(null)}><Plus size={15}/> Add a child</button>}/> :
        <div className="children-grid">{children.map((c, i) => <article className="child-card panel" key={c.id}><div className="child-top"><div className={`avatar avatar-${i % 3}`}>{c.name.slice(0, 1).toUpperCase()}</div><div><span className="eyebrow">STUDENT PROFILE</span><h2>{c.name}</h2></div><button className="icon-button" aria-label={`Edit ${c.name}`} onClick={() => setChildModal(c)}><Settings size={16}/></button></div><div className="profile-facts"><Fact label="Grade" value={c.grade}/><Fact label="GPA" value={c.gpa}/><Fact label="State" value={c.state}/><Fact label="Country" value={c.country}/><Fact label="Intended major" value={c.major}/><Fact label="County" value={c.county || ''}/><Fact label="School district" value={c.schoolDistrict || ''}/></div><div className="profile-copy"><span>Interests</span><p>{c.interests || 'Not added yet'}</p></div><div className="profile-copy"><span>Activities</span><p>{c.activities || 'Not added yet'}</p></div><div className="profile-copy"><span>Eligibility traits</span><p>{c.traits || 'Not added yet'}</p></div><div className="child-footer"><button className="button secondary" onClick={() => { setChildPage(c.id); setLoc('/scholarships'); setFilterChild(c.id); }}><Search size={14}/> Find matches</button><button className="text-danger" onClick={() => removeChild(c.id)}><Trash2 size={14}/> Delete profile</button></div></article>)}</div>}</section>)}</Route>
    <Route path="/materials">{shell(<section className="fade-up"><PageHeading eyebrow="REUSE WITH CARE" title="Materials" desc="Save text you already have so you can reference it while planning. Nothing is submitted for you." action={<button className="button primary" onClick={() => setMaterialModal(null)}><Plus size={16}/> Save material</button>}/>
       {!store.materials.length ? <Empty title="A home for useful drafts" text="Save a transcript note, activities list, or a past essay in your own words. These stay in your private account and are never sent to scholarship sites." action={<button className="button primary" onClick={() => setMaterialModal(null)}><Plus size={15}/> Save a material</button>}/> : <div className="materials-layout"><aside className="materials-filter"><span className="eyebrow">BY STUDENT</span><button className={childPage === 'all' ? 'filter-item chosen' : 'filter-item'} onClick={() => setChildPage('all')}>Everyone <b>{store.materials.length}</b></button>{children.map(c => <button key={c.id} className={childPage === c.id ? 'filter-item chosen' : 'filter-item'} onClick={() => setChildPage(c.id)}>{c.name}<b>{store.materials.filter(m => m.childId === c.id).length}</b></button>)}</aside><div className="material-list">{store.materials.filter(m => childPage === 'all' || m.childId === childPage).map(m => <article className="material-card panel" key={m.id}><div className="material-symbol"><FileText size={19}/></div><div className="material-main"><span className="eyebrow">{m.type} · {children.find(c => c.id === m.childId)?.name || 'Profile removed'}</span><h3>{m.title}</h3><p>{m.text.slice(0, 220)}{m.text.length > 220 ? '…' : ''}</p></div><div className="material-actions"><button className="icon-button" aria-label="Edit material" onClick={() => setMaterialModal(m)}><Settings size={16}/></button><button className="icon-button danger-icon" aria-label="Delete material" onClick={() => { if (window.confirm(`Delete ${m.title}?`)) { patch('materials', store.materials.filter(x => x.id !== m.id)); patch('tasks', store.tasks.map(t => t.materialId === m.id ? { ...t, materialId: undefined } : t)); } }}><Trash2 size={16}/></button></div></article>)}</div></div>}
      <div className="quiet-callout"><AlertTriangle size={16}/><p>Use saved materials only as references. Review and write any application responses yourself; this tool will not write essays or fill forms.</p></div>
    </section>)}</Route>
    <Route path="/resources">{shell(<ResourcesPage currentDate={today()}/>)}</Route>
    <Route path="/digest">{shell(<Digest store={store} matches={matches}/>)}</Route>
    <Route path="/settings">{shell(<section className="fade-up"><PageHeading eyebrow="YOUR ACCOUNT DATA" title="Settings" desc="Review, export, and remove the information in this family workspace."/>
      <div className="settings-layout"><article className="panel privacy-card"><div className="privacy-icon"><ShieldCheck size={22}/></div><span className="eyebrow">ACCOUNT STORAGE</span><h2>Your workspace belongs to this account.</h2><p>Profiles, scholarship records, checklists, and saved materials are stored in the account-specific workspace and require sign-in plus active access. Records remain until you delete them. Do not save Social Security numbers, tax returns, passwords, or other highly sensitive documents here.</p><div className="privacy-metrics"><div><b>{children.length}</b><span>child profiles</span></div><div><b>{store.awards.length}</b><span>awards</span></div><div><b>{store.materials.length}</b><span>saved materials</span></div></div></article>
        <div className="settings-actions"><div className="panel setting-row"><div><h3>Export a backup</h3><p>Download your current records as a JSON file to keep somewhere private.</p></div><button className="button secondary" onClick={exportData}><ArrowRight size={15}/> Export data</button></div><div className="panel setting-row"><div><h3>Remove expired awards</h3><p>Delete awards whose deadline is before today, plus their checklist items.</p></div><button className="button secondary" onClick={removeExpired}><Trash2 size={15}/> Clean up</button></div><div className="panel setting-row destructive-row"><div><h3>Clear account data</h3><p>Permanently remove all profiles, awards, materials, and checklists from this account.</p></div><button className="button danger" onClick={clearData}><Trash2 size={15}/> Clear data</button></div>{legacyCopyAvailable && <div className="panel setting-row"><div><h3>Remove old browser copy</h3><p>Delete the separate copy saved by the earlier browser-only version of College Prep.</p></div><button className="button secondary" onClick={clearLegacyCopy}><Trash2 size={15}/> Clear browser copy</button></div>}<EmailReminderSettings/></div>
       </div><div className="privacy-foot"><CircleHelp size={17}/><p>The weekly digest and deadline warnings are shown in the app; email is sent only if you turn on email reminders. Applications, essays, and sponsor-site forms are never submitted by this workspace.</p></div>
    </section>)}</Route>
    <Route component={NotFoundPage}/>
  </Switch>;
}

function PageHeading({ eyebrow, title, desc, action }: { eyebrow: string; title: string; desc: string; action?: ReactNode }) {
  return <div className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1 className="font-editorial">{title}</h1><p>{desc}</p></div>{action}</div>;
}
function Fact({ label, value }: { label: string; value: string }) { return <div><span>{label}</span><b>{value || '—'}</b></div>; }
function Empty({ title, text, action }: { title: string; text: string; action?: ReactNode }) { return <div className="empty-state"><div className="empty-art"><ClipboardList size={23}/><span/></div><h2 className="font-editorial">{title}</h2><p>{text}</p>{action}</div>; }

function Overview({ store, matches, setAwardModal, setChildModal, setLoc }: { store: Store; matches: (a: Award,c: Child)=>{status:string;reasons:string[]}; setAwardModal: (v: Award | null)=>void; setChildModal: (v: Child | null)=>void; setLoc: (v: string)=>void }) {
  const upcoming = store.awards.filter(a => a.applicationNeededFor?.length && a.deadline).sort((a,b) => a.deadline.localeCompare(b.deadline)).slice(0, 4);
  const topMatches = store.awards.flatMap(a => store.children.map(c => ({ a,c,m:matches(a,c) })).filter(x => x.m.status !== 'not qualified')).slice(0, 5);
  return <section className="fade-up"><div className="hero-panel"><div className="hero-copy"><span className="eyebrow light">A CALMER WAY THROUGH FINANCIAL AID</span><h1 className="font-editorial">The important dates,<br/><em>all in one place.</em></h1><p>Make room for the conversations that matter. Keep scholarship leads, student details and next steps close at hand.</p><div className="hero-actions"><button className="button cream" onClick={() => setLoc('/scholarships')}>Review scholarships <ArrowRight size={15}/></button><button className="button hero-quiet" onClick={() => setChildModal(null)}><Plus size={15}/> Add a student</button></div></div><div className="hero-stamp"><div className="stamp-ring"><span>FAMILY<br/>FINANCIAL<br/>AID NOTES</span><Heart size={16}/></div><span className="stamp-line">organized at your pace</span></div><div className="hero-grain"/></div>
    {!store.children.length && <div className="welcome-callout"><span className="callout-number">01</span><div><b>Begin with a student's profile</b><p>Add a location, interests, grade and intended major to make eligibility checks useful. No sensitive identifiers needed.</p></div><button className="button secondary" onClick={() => setChildModal(null)}>Create profile <ArrowRight size={14}/></button></div>}
    <div className="overview-kpis"><div><span>On your shelf</span><b>{store.awards.length}</b><small>award leads</small></div><div><span>Students</span><b>{store.children.length}</b><small>profiles in your account</small></div><div><span>Next steps</span><b>{store.tasks.filter(t => !t.done).length}</b><small>open checklist items</small></div><div><span>Needs a look</span><b>{store.awards.filter(a => a.verification === 'unverified').length}</b><small>unverified records</small></div></div>
     <div className="overview-columns"><div className="section-block"><div className="section-title"><div><span className="eyebrow">YOUR APPLICATION LIST</span><h2 className="font-editorial">Deadline reminders</h2></div><button className="text-link" onClick={() => setLoc('/to-do')}>Open to-do list <ArrowRight size={14}/></button></div>{upcoming.length ? <div className="deadline-list">{upcoming.map(a => { const reminder = getDeadlineReminder(a.deadline, today()); return <div className="deadline-row" key={a.id}><div className="date-chip"><b>{new Date(`${a.deadline}T00:00:00`).getDate()}</b><span>{new Date(`${a.deadline}T00:00:00`).toLocaleString('en-US',{month:'short'}).toUpperCase()}</span></div><div className="deadline-text"><b>{a.name}</b><span>{a.sponsor || 'Sponsor not listed'} · {money(a.amount)}</span></div><span className={`deadline-count ${reminder?.urgency === 'urgent' || reminder?.urgency === 'overdue' ? 'urgent' : ''}`}>{reminder?.label || 'Check deadline'}</span></div>; })}</div> : <div className="mini-empty"><CalendarDays size={20}/><p>No scholarships on your application list yet. Check the box on a scholarship to save it here.</p><button className="text-link" onClick={() => setLoc('/scholarships')}>Find scholarships <ArrowRight size={13}/></button></div>}</div>
      <div className="section-block match-block"><div className="section-title"><div><span className="eyebrow">PROFILE CHECK</span><h2 className="font-editorial">Worth a closer look</h2></div><button className="text-link" onClick={() => setLoc('/scholarships')}>See all <ArrowRight size={14}/></button></div>{topMatches.length ? topMatches.slice(0, 4).map(({a,c,m}) => <div className="match-row" key={`${a.id}-${c.id}`}><span className="match-dot"><GraduationCap size={15}/></span><div><b>{a.name}</b><span>{c.name} · {m.status}</span></div><span className={`match-status ${m.status.replace(' ','-')}`}>{m.status}</span></div>) : <div className="mini-empty"><Users size={20}/><p>Add award and profile details to see possible matches.</p><button className="text-link" onClick={() => setLoc('/children')}>View profiles <ArrowRight size={13}/></button></div>}</div></div>
     <div className="overview-bottom"><div className="local-banner"><ShieldCheck size={19}/><div><b>Your workspace is private to this account.</b><span>Sign in is required to access saved family data.</span></div><button className="text-link" onClick={() => setLoc('/settings')}>Privacy details <ArrowRight size={14}/></button></div><div className="note-quote"><span className="quote-mark">“</span><p>One small next step is still progress.</p><span>YOUR FAMILY WORKSPACE</span></div></div>
  </section>;
}

function AwardCard({ award:a, children, matches, toggleApplicationNeeded, tasks, materials, active, onToggle, onEdit, onDelete, onVerify, generateChecklist, taskChild, setTaskChild, taskText, setTaskText, addTask, toggleTask, removeTask, attachMaterial }: { award: Award; children: Child[]; matches: (a:Award,c:Child)=>{status:string;reasons:string[]}; toggleApplicationNeeded:(awardId:string,childId:string)=>void; tasks: Task[]; materials: Material[]; active: boolean; onToggle:()=>void; onEdit:()=>void; onDelete:()=>void; onVerify:()=>void; generateChecklist:(awardId:string,childId:string)=>void; taskChild:string; setTaskChild:(id:string)=>void; taskText:string; setTaskText:(s:string)=>void; addTask:()=>void; toggleTask:(id:string)=>void; removeTask:(id:string)=>void; attachMaterial:(taskId:string,materialId:string)=>void }) {
  const due = a.deadline ? new Date(`${a.deadline}T00:00:00`).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : 'No deadline';
   const childMatches = children.map(c => ({ c, ...matches(a,c), interestMatches: interestMatchesAward(a,c) }));
  const markedChildren = children.filter(c => a.applicationNeededFor?.includes(c.id));
  const applicationUrl = safeHttpUrl(a.officialUrl);
  const requirementsUrl = safeHttpUrl(a.sourceUrl) || applicationUrl;
  const requirementsOnSamePage = Boolean(applicationUrl && requirementsUrl === applicationUrl);
   return <article className={`award-card panel ${active ? 'expanded' : ''}`} data-testid={`card-award-${a.id}`}><div className="award-main" onClick={onToggle} role="button" tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onToggle(); }}>
      <div className="award-date"><CalendarDays size={15}/><span>{due}</span></div><div className="award-info"><div className="award-title-line"><h3>{a.name || 'Untitled award'}</h3>{markedChildren.length > 0 && <span className="application-needed-pill"><ClipboardList size={12}/> Application needed{markedChildren.length === 1 ? ` · ${markedChildren[0].name}` : ` · ${markedChildren.length} students`}</span>}{a.scamFlags.length > 0 && <span className="scam-pill"><AlertTriangle size={12}/> Safety flag</span>}</div><p>{a.sponsor || 'Sponsor not listed'} <span>·</span> {money(a.amount)}</p><div className="award-tags">{a.effort && <span>{a.effort}h effort</span>}{a.major && <span>{a.major}</span>}{a.sourceCheckedOn && <span className="source-checked-pill">Source checked {new Date(`${a.sourceCheckedOn}T00:00:00`).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}</span>}<RecheckNotice award={a} compact/><span className={`verify-pill ${a.verification}`}>{a.verification === 'confirmed' ? <CheckCircle2 size={12}/> : <CircleHelp size={12}/>} {a.verification === 'confirmed' ? 'Manually confirmed' : a.sourceCheckedOn ? 'Recheck sponsor' : 'Unverified'}</span></div></div><ChevronDown className={`award-chevron ${active ? 'rotated' : ''}`} size={18}/></div>
    {active && <div className="award-detail"><div className="detail-tools"><button className="button secondary small" onClick={onEdit}>Edit details</button><button className="button secondary small" onClick={onDelete}><Trash2 size={13}/> Remove</button><button className="button primary small" onClick={onVerify}><ShieldCheck size={13}/> Open sponsor & confirm</button></div>
             <div className="detail-grid"><div><span className="eyebrow">MATCHING NOTES</span>{childMatches.length ? childMatches.map(({c,status,reasons,interestMatches}) => { const isMarked = a.applicationNeededFor?.includes(c.id) || false; return <div className="match-detail" key={c.id}><div><b>{c.name}</b><span className={`match-status ${status.replace(' ','-')}`}>{status}</span></div><p>{reasons.length ? reasons.join(' · ') : 'No structured conflicts found. Check the full requirements yourself.'}</p>{interestMatches.length > 0 && <p className="interest-match-note">Interest fit (discovery only): {interestMatches.join(', ')}</p>}{(canAddToApplicationList(status) || isMarked) && <label className="application-list-toggle"><input type="checkbox" checked={isMarked} onChange={() => toggleApplicationNeeded(a.id, c.id)} data-testid={`checkbox-application-list-${a.id}-${c.id}`}/><span>{isMarked ? 'On application to-do list' : 'Add to application to-do list'}</span></label>}</div>; }) : <p className="detail-muted">Add a child profile to compare eligibility details.</p>}</div><div><span className="eyebrow">ELIGIBILITY & REQUIREMENTS</span><RecheckNotice award={a}/>{a.sourceCheckedOn && <p className="source-review-note">Official source reviewed {new Date(`${a.sourceCheckedOn}T00:00:00`).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'})}. Details may change; confirm on the sponsor page before applying.</p>}<p className="detail-copy">{a.eligibility || 'No free-text eligibility notes added.'}</p><p className="detail-copy">{a.requirements || 'No application requirements added.'}</p><div className="award-resource-links">{applicationUrl ? <a href={applicationUrl} target="_blank" rel="noopener noreferrer" className="official-link"><Link2 size={13}/> Open application / program page <ArrowRight size={12}/></a> : <span className="detail-muted">Application link not added yet.</span>}{requirementsUrl && <a href={requirementsUrl} target="_blank" rel="noopener noreferrer" className="official-link"><Link2 size={13}/> {requirementsOnSamePage ? 'Eligibility & requirements (same page)' : 'Eligibility & requirements'} <ArrowRight size={12}/></a>}</div></div></div>
      {a.scamFlags.length > 0 && <div className="scam-warning"><AlertTriangle size={16}/><div><b>Safety language to review</b><p>{a.scamFlags.join(' · ')}. This is a caution flag, not a determination that the award is fraudulent. Verify independently before sharing information or paying anything.</p></div></div>}
       <div className="checklist"><div className="checklist-head"><div><span className="eyebrow">YOUR NEXT STEPS</span><h4>Checklist <span>{tasks.filter(t=>t.done).length}/{tasks.length}</span></h4></div>{children.length > 0 && a.checklistItems && !tasks.some(t => t.childId === taskChild) && <button className="button secondary small" onClick={() => generateChecklist(a.id, taskChild)}>Create checklist for {children.find(c => c.id === taskChild)?.name || 'student'}</button>}</div><div className="generated-hint"><ClipboardList size={14}/> Suggested from the application steps; review and edit these before using them.</div>
        {tasks.map(t => <div className={`task-row ${t.done ? 'task-done' : ''}`} key={t.id}><button className={`checkbox ${t.done ? 'checked' : ''}`} aria-label={t.done ? 'Mark incomplete' : 'Mark complete'} onClick={() => toggleTask(t.id)}>{t.done && <Check size={12}/>}</button><span>{t.text}</span><select value={t.materialId || ''} aria-label="Attach reusable material" onChange={e => attachMaterial(t.id,e.target.value)}><option value="">No material</option>{materials.filter(m => m.childId === t.childId).map(m => <option key={m.id} value={m.id}>{m.title}</option>)}</select>{t.materialId && <span className="material-ref"><FileText size={12}/>{materials.find(m=>m.id===t.materialId)?.title}</span>}<button className="icon-button compact" aria-label="Remove checklist item" onClick={() => removeTask(t.id)}><X size={14}/></button></div>)}
        <div className="task-add">{children.length > 0 && <select aria-label="Checklist student" value={taskChild} onChange={e => setTaskChild(e.target.value)}>{children.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>}<input value={taskText} onChange={e=>setTaskText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')addTask();}} placeholder="Add a checklist step" aria-label="New checklist step"/><button className="button secondary small" onClick={addTask} disabled={!children.length || !taskText.trim()}><Plus size={13}/> Add</button></div>
      </div><div className="stop-note compact-note"><ShieldCheck size={15}/> Stop before submitting. This app does not fill forms, write essays, or interact with scholarship sites for you.</div>
    </div>}
  </article>;
}

function ApplicationListPage({ store, children, matches, onToggleApplication, onToggleTask, onRemoveTask, onAddTask, onGenerateChecklist, onFindScholarships }: {
  store: Store;
  children: Child[];
  matches: (award: Award, child: Child) => { status: string; reasons: string[] };
  onToggleApplication: (awardId: string, childId: string) => void;
  onToggleTask: (taskId: string) => void;
  onRemoveTask: (taskId: string) => void;
  onAddTask: (awardId: string, childId: string, text: string) => void;
  onGenerateChecklist: (awardId: string, childId: string) => void;
  onFindScholarships: () => void;
}) {
  const [childFilter, setChildFilter] = useState('all');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const applications = store.awards.flatMap(award =>
    (award.applicationNeededFor || []).flatMap(childId => {
      const child = children.find(profile => profile.id === childId);
      return child ? [{ award, child, key: `${award.id}:${child.id}` }] : [];
    }),
  ).filter(item => childFilter === 'all' || item.child.id === childFilter)
    .sort((a, b) => (a.award.deadline || '9999-12-31').localeCompare(b.award.deadline || '9999-12-31'));
  const reminders = applications.filter(item => {
    const reminder = getDeadlineReminder(item.award.deadline, today());
    return reminder && reminder.urgency !== 'normal';
  });

  return <section className="fade-up">
    <PageHeading eyebrow="YOUR SAVED NEXT STEPS" title="Application to-do list" desc="Choose scholarships to work on, track each student's checklist, and see deadlines that are getting close." action={<button className="button primary" onClick={onFindScholarships}><Search size={15}/> Find scholarships</button>}/>
    <div className="application-list-toolbar">
      <label className="select-wrap"><Users size={15}/><select value={childFilter} onChange={event => setChildFilter(event.target.value)} aria-label="Filter application list by student" data-testid="filter-application-list-student"><option value="all">All students</option>{children.map(child => <option key={child.id} value={child.id}>{child.name}</option>)}</select><ChevronDown size={14}/></label>
      <span>{applications.length} {applications.length === 1 ? 'scholarship' : 'scholarships'} saved</span>
    </div>
    {reminders.length > 0 && <div className="application-reminder-banner" role="status" data-testid="application-deadline-reminders"><AlertTriangle size={17}/><div><b>{reminders.length} deadline {reminders.length === 1 ? 'needs' : 'need'} attention</b><span>In-app reminders for selected scholarships due within 14 days or past their listed deadline. Confirm dates with each sponsor.</span></div></div>}
    {!applications.length ? <Empty title="Your application list is empty" text="Open a scholarship, choose a student, and check “Add to application to-do list.” Your selections and checklist progress are saved to this account." action={<button className="button secondary" onClick={onFindScholarships}><Search size={15}/> Browse scholarships</button>}/> :
      <div className="application-list-items">{applications.map(({ award, child, key }) => {
        const applicationUrl = safeHttpUrl(award.officialUrl);
        const requirementsUrl = safeHttpUrl(award.sourceUrl);
        const reminder = getDeadlineReminder(award.deadline, today());
        const matchStatus = matches(award, child).status;
        const tasks = store.tasks.filter(task => task.awardId === award.id && task.childId === child.id);
        const completed = tasks.filter(task => task.done).length;
        const draft = drafts[key] || '';
        return <article className="application-list-card panel" key={key} data-testid={`application-list-item-${award.id}-${child.id}`}>
          <div className="application-list-card-head">
            <label className="application-list-toggle"><input type="checkbox" checked onChange={() => onToggleApplication(award.id, child.id)} data-testid={`checkbox-remove-application-${award.id}-${child.id}`}/><span>On your list</span></label>
            {reminder && <span className={`application-reminder ${reminder.urgency}`}><CalendarDays size={13}/>{reminder.label}</span>}
          </div>
          <div className="application-list-card-body">
            <div className="application-list-award">
              <span className="eyebrow">{child.name} · {award.sponsor || 'Sponsor not listed'}</span>
              <div className="application-award-heading"><h2>{award.name}</h2><span className={`match-status ${matchStatus.replace(' ','-')}`}>{matchStatus}</span></div>
              <p>{money(award.amount)}{award.deadline ? ` · Deadline ${new Date(`${award.deadline}T00:00:00`).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}` : ' · No deadline saved'}</p>
              <div className="award-resource-links">
                {applicationUrl && <a href={applicationUrl} target="_blank" rel="noopener noreferrer" className="official-link"><Link2 size={13}/> Application page <ExternalLink size={12}/></a>}
                {requirementsUrl && <a href={requirementsUrl} target="_blank" rel="noopener noreferrer" className="official-link"><FileText size={13}/> Requirements <ExternalLink size={12}/></a>}
                {!applicationUrl && !requirementsUrl && <span className="detail-muted">Add official application and requirements links to this scholarship.</span>}
              </div>
            </div>
            <div className="application-checklist">
              <div className="application-checklist-head"><div><span className="eyebrow">WORK THROUGH IT</span><h3>Checklist <small>{completed}/{tasks.length} complete</small></h3></div>{!tasks.length && award.checklistItems && <button className="button secondary small" onClick={() => onGenerateChecklist(award.id, child.id)} data-testid={`button-create-checklist-${award.id}-${child.id}`}><ClipboardList size={13}/> Create suggested steps</button>}</div>
              {tasks.length ? <div className="application-task-list">{tasks.map(task => <div className={`application-task ${task.done ? 'task-done' : ''}`} key={task.id}><input type="checkbox" checked={task.done} onChange={() => onToggleTask(task.id)} aria-label={task.done ? `Mark ${task.text} incomplete` : `Mark ${task.text} complete`} data-testid={`checkbox-application-task-${task.id}`}/><span>{task.text}</span><button className="icon-button compact" onClick={() => onRemoveTask(task.id)} aria-label={`Remove ${task.text}`} data-testid={`button-remove-application-task-${task.id}`}><X size={14}/></button></div>)}</div> : <p className="detail-muted">No checklist steps yet. Add a step below or create suggested steps from the scholarship details.</p>}
              <div className="application-task-add"><input value={draft} onChange={event => setDrafts(current => ({ ...current, [key]: event.target.value }))} onKeyDown={event => { if (event.key === 'Enter' && draft.trim()) { onAddTask(award.id, child.id, draft); setDrafts(current => ({ ...current, [key]: '' })); } }} placeholder="Add a next step" aria-label={`New checklist step for ${award.name}`} data-testid={`input-application-task-${award.id}-${child.id}`}/><button className="button secondary small" disabled={!draft.trim()} onClick={() => { onAddTask(award.id, child.id, draft); setDrafts(current => ({ ...current, [key]: '' })); }} data-testid={`button-add-application-task-${award.id}-${child.id}`}><Plus size={13}/> Add</button></div>
            </div>
          </div>
        </article>;
      })}</div>}
    <p className="tiny-help">These in-app warnings appear in this list, Overview, and the weekly digest. Email reminders are separate and optional; turn them on in <Link href="/settings">Settings</Link>. You remain responsible for checking the sponsor's official deadline.</p>
  </section>;
}

function Digest({ store, matches }: { store: Store; matches:(a:Award,c:Child)=>{status:string;reasons:string[]} }) {
  const recent = store.awards.filter(a => { const d = new Date(`${a.created || today()}T00:00:00`); const age = (Date.now() - d.getTime()) / 86400000; return age <= 7; }).flatMap(a => store.children.map(c => ({a,c,m:matches(a,c)})).filter(x=>x.m.status !== 'not qualified'));
  const upcoming = store.awards.filter(a=>a.applicationNeededFor?.length && a.deadline).sort((a,b)=>a.deadline.localeCompare(b.deadline)).slice(0,8);
  return <section className="fade-up"><PageHeading eyebrow="A WEEKLY PAUSE" title="Your digest" desc="A quiet look at what changed and what is getting closer. This summary lives here in the app only and is not emailed."/>
    <div className="digest-date"><CalendarDays size={16}/><span>THIS WEEK</span><b>{new Date().toLocaleDateString('en-US',{month:'long',day:'numeric'})}</b><small>In-app summary · not email or a notification</small></div>
    <div className="digest-grid"><div className="panel digest-panel"><div className="digest-panel-head"><div className="digest-icon"><Heart size={17}/></div><div><span className="eyebrow">NEW IN YOUR WORKSPACE</span><h2 className="font-editorial">Possible matches</h2></div><b className="digest-count">{recent.length}</b></div>{recent.length ? recent.map(({a,c,m})=><div className="digest-line" key={`${a.id}-${c.id}`}><div><b>{a.name}</b><span>{c.name} · {m.status}</span></div><span className={`match-status ${m.status.replace(' ','-')}`}>{m.status}</span></div>) : <div className="digest-empty"><CircleHelp size={19}/><p>No new local matches in the last seven days. Add a profile or award lead to start comparing.</p></div>}</div>
      <div className="panel digest-panel"><div className="digest-panel-head"><div className="digest-icon amber"><CalendarDays size={17}/></div><div><span className="eyebrow">YOUR APPLICATION LIST</span><h2 className="font-editorial">Deadline reminders</h2></div><b className="digest-count">{upcoming.length}</b></div>{upcoming.length ? upcoming.map(a=>{const reminder=getDeadlineReminder(a.deadline,today());return <div className="digest-line deadline-digest" key={a.id}><div><b>{a.name}</b><span>{(a.applicationNeededFor || []).map(id=>store.children.find(child=>child.id===id)?.name).filter(Boolean).join(', ') || a.sponsor || 'Sponsor not listed'} · {money(a.amount)}</span></div><span className={`application-reminder ${reminder?.urgency || 'normal'}`}>{reminder?.label || new Date(`${a.deadline}T00:00:00`).toLocaleDateString('en-US',{month:'short',day:'numeric'})}</span></div>;}) : <div className="digest-empty"><CalendarDays size={19}/><p>No scholarships on your application list yet. Add one to see its deadline reminder here.</p></div>}</div></div>
    <div className="digest-disclaimer"><ShieldCheck size={16}/><span>These warnings appear when you open the app. Optional email reminders are set separately in <Link href="/settings">Settings</Link>. Confirm the deadline on the sponsor's official page.</span></div>
  </section>;
}

function ChildEditor({ initial, onClose, onSave }: { initial: Child | null; onClose:()=>void; onSave:(c:Child)=>void }) {
  const [form,setForm]=useState<Child>({...{id:'',name:'',grade:'',gpa:'',state:'',country:'',major:'',interests:'',activities:'',traits:''}, ...initial, county:initial?.county || '', schoolDistrict:initial?.schoolDistrict || ''});
  const update=(key:keyof Child,value:string)=>setForm({...form,[key]:value});
  return <Modal title={initial?'Edit student profile':'Add a student'} onClose={onClose} className="student-modal"><form onSubmit={e=>{e.preventDefault();if(form.name.trim())onSave(form);}} className="form-grid student-editor">
    <label className="span-two">Name or nickname<input autoFocus required value={form.name} onChange={e=>update('name',e.target.value)} placeholder="What should we call them?"/></label>
    <label>Current grade<input value={form.grade} onChange={e=>update('grade',e.target.value)} placeholder="e.g. 11th grade"/></label><label>GPA<input value={form.gpa} onChange={e=>update('gpa',e.target.value)} placeholder="Optional, e.g. 3.6"/></label>
    <label>State or province<input value={form.state} onChange={e=>update('state',e.target.value)} placeholder="e.g. Pennsylvania or PA"/></label><label>Country of residence<input value={form.country} onChange={e=>update('country',e.target.value)} placeholder="e.g. United States or Canada"/></label>
    <label>County (optional)<input value={form.county || ''} onChange={e=>update('county',e.target.value)} placeholder="e.g. Lancaster"/></label><label>School district (optional)<input value={form.schoolDistrict || ''} onChange={e=>update('schoolDistrict',e.target.value)} placeholder="e.g. Example Area School District"/></label>
    <label>Intended major<input value={form.major} onChange={e=>update('major',e.target.value)} placeholder="e.g. Environmental science"/></label><label>Interests<input value={form.interests} onChange={e=>update('interests',e.target.value)} placeholder="e.g. robotics, music, community service"/></label>
    <label className="span-two">Activities<textarea value={form.activities} onChange={e=>update('activities',e.target.value)} placeholder="Clubs, work, volunteering, and leadership"/></label><label className="span-two">Eligibility traits<textarea value={form.traits} onChange={e=>update('traits',e.target.value)} placeholder="Optional criteria such as citizenship or community involvement"/></label>
    <p className="form-note span-two"><ShieldCheck size={14}/> No Social Security number fields. Only add details you choose to save in this account.</p>
    <div className="modal-actions span-two"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button primary" type="submit">{initial?'Save profile':'Create profile'}</button></div>
  </form></Modal>;
}
function AwardEditor({ initial, onClose, onSave }: { initial: Award | null; onClose:()=>void; onSave:(a:Award)=>void }) {
  const [form,setForm]=useState<Award>(initial || emptyAward());
  const update=(key:keyof Award,value:string)=>setForm({...form,[key]:value});
  return <Modal title={initial?'Edit award record':'Add an award'} onClose={onClose}><form className="form-grid" onSubmit={e=>{e.preventDefault();if(form.name.trim())onSave({...form,scamFlags:getScamFlags(form)});}}>
    <label className="span-two">Award name<input autoFocus required value={form.name} onChange={e=>update('name',e.target.value)} placeholder="Name as shown by the sponsor"/></label>
    <label>Sponsor<input value={form.sponsor} onChange={e=>update('sponsor',e.target.value)} placeholder="Organization or fund"/></label><label>Amount<input value={form.amount} onChange={e=>update('amount',e.target.value)} placeholder="e.g. 1,500"/></label>
    <label>Deadline<input type="date" value={form.deadline} onChange={e=>update('deadline',e.target.value)}/></label><label>Effort estimate (hours)<input type="number" min="0" step="0.5" value={form.effort} onChange={e=>update('effort',e.target.value)} placeholder="Optional"/></label>
    <label>Eligible countries of residence<input value={form.countries} onChange={e=>update('countries',e.target.value)} placeholder="e.g. United States, Canada"/></label><label>Eligible states or provinces<input value={form.states} onChange={e=>update('states',e.target.value)} placeholder="Comma-separated"/></label>
    <label>Eligible grades<input value={form.grades} onChange={e=>update('grades',e.target.value)} placeholder="Comma-separated"/></label><label>Eligible counties<input value={form.counties} onChange={e=>update('counties',e.target.value)} placeholder="Exact county names, if restricted"/></label>
    <label>Eligible school districts<input value={form.schoolDistricts} onChange={e=>update('schoolDistricts',e.target.value)} placeholder="Exact district names, if restricted"/></label><label>Minimum GPA<input type="number" min="0" max="5" step="0.01" value={form.gpa} onChange={e=>update('gpa',e.target.value)} placeholder="Optional"/></label>
    <label>Eligible majors<input value={form.major} onChange={e=>update('major',e.target.value)} placeholder="Comma-separated"/></label><label>Interest areas for discovery<input value={form.interests} onChange={e=>update('interests',e.target.value)} placeholder="e.g. robotics, arts, health"/></label>
    <label className="span-two">Eligibility traits<input value={form.traits} onChange={e=>update('traits',e.target.value)} placeholder="Comma-separated traits or criteria"/></label>
    <label className="span-two">Free-text eligibility<textarea value={form.eligibility} onChange={e=>update('eligibility',e.target.value)} placeholder="Paste or summarize eligibility details for your own reference"/></label>
    <label className="span-two">Requirements<textarea value={form.requirements} onChange={e=>update('requirements',e.target.value)} placeholder="Summarize documents, essays, interviews, and submission instructions."/></label>
    <label className="span-two">Application checklist template<textarea value={form.checklistItems} onChange={e=>update('checklistItems',e.target.value)} placeholder="One action per line, such as request transcript or prepare essay"/></label>
    <label className="span-two">Application or official program page URL<input type="url" value={form.officialUrl} onChange={e=>update('officialUrl',e.target.value)} placeholder="https://"/></label><label className="span-two">Eligibility and requirements page URL<input type="url" value={form.sourceUrl} onChange={e=>update('sourceUrl',e.target.value)} placeholder="https://"/></label>
    {getScamFlags(form).length>0&&<div className="scam-warning span-two"><AlertTriangle size={15}/><span>Safety flag: {getScamFlags(form).join(' · ')}. This is a caution, not a fraud determination.</span></div>}
    <p className="form-note span-two"><CircleHelp size={14}/> Open the sponsor page and confirm current details yourself. Checklist templates are only reminders; review the official instructions before using them.</p>
    <div className="modal-actions span-two"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button primary" type="submit">Save as unverified</button></div>
  </form></Modal>;
}
function MaterialEditor({ initial, children, onClose, onSave }: { initial: Material | null; children: Child[]; onClose:()=>void; onSave:(m:Material)=>void }) {
  const [form,setForm]=useState<Material>(initial || {id:'',childId:children[0]?.id||'',type:'Transcript',title:'',text:''});
  return <Modal title={initial?'Edit saved material':'Save a material'} onClose={onClose}><form className="form-grid" onSubmit={e=>{e.preventDefault();if(form.title.trim()&&form.childId)onSave(form);}}>
    {!children.length ? <div className="empty-inline span-two"><Users size={18}/><p>Add a student profile before saving a material.</p></div> : <>
      <label className="span-two">Student<select required value={form.childId} onChange={e=>setForm({...form,childId:e.target.value})}>{children.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
      <label>Type<select value={form.type} onChange={e=>setForm({...form,type:e.target.value})}>{['Transcript','Activity list','Past essay','Other'].map(t=><option key={t}>{t}</option>)}</select></label><label>Title<input required value={form.title} onChange={e=>setForm({...form,title:e.target.value})} placeholder="A clear name for this material"/></label>
      <label className="span-two">Text<textarea required rows={8} value={form.text} onChange={e=>setForm({...form,text:e.target.value})} placeholder="Paste or write your own notes here. Nothing is sent anywhere."/></label>
      <p className="form-note span-two"><ShieldCheck size={14}/> Stored in this account's private workspace; never sent to a scholarship site by this app.</p>
      <div className="modal-actions span-two"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button primary" type="submit">Save material</button></div>
    </>}
  </form></Modal>;
}
function Modal({title,children,onClose,className}:{title:string;children:ReactNode;onClose:()=>void;className?:string}) {
  useEffect(()=>{const fn=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose();};window.addEventListener('keydown',fn);return()=>window.removeEventListener('keydown',fn);},[onClose]);
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className={`modal ${className || ''}`} role="dialog" aria-modal="true" aria-labelledby="modal-title"><div className="modal-head"><div><span className="eyebrow">COLLEGE PREP</span><h2 id="modal-title" className="font-editorial">{title}</h2></div><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={18}/></button></div>{children}</div></div>;
}
function NotFoundPage() { return <div className="not-found"><div className="empty-art"><GraduationCap size={23}/></div><span className="eyebrow">PAGE NOT FOUND</span><h1 className="font-editorial">That page wandered off.</h1><p>Let's get back to the family workspace.</p><Link href="/" className="button primary">Back to overview <ArrowRight size={14}/></Link></div>; }

function LegacyImportScreen({
  childCount,
  awardCount,
  materialCount,
  onImport,
  onStartFresh,
  onSignOut,
}: {
  childCount: number;
  awardCount: number;
  materialCount: number;
  onImport: () => void;
  onStartFresh: () => void;
  onSignOut: () => void;
}) {
  return <main className="migration-page">
    <header className="public-nav">
      <a className="public-brand" href={import.meta.env.BASE_URL || '/'}>
        <BrandLogo className="public-brand-logo"/>
      </a>
      <button className="public-sign-in" onClick={onSignOut}>Sign out</button>
    </header>
    <section className="migration-card">
      <span className="migration-icon"><Import size={21}/></span>
      <span className="eyebrow">ONE-TIME DATA CHOICE</span>
      <h1 className="font-editorial">Move your browser workspace?</h1>
      <p>The earlier version saved records only in this browser. This account has its own private workspace. Choose whether to copy the old records into this account; the old browser copy will remain until you remove it in Settings.</p>
      <div className="migration-counts">
        <span><b>{childCount}</b> student profiles</span>
        <span><b>{awardCount}</b> award records</span>
        <span><b>{materialCount}</b> saved materials</span>
      </div>
      <div className="migration-actions">
        <button className="button primary" onClick={onImport}>Copy browser data to account <ArrowRight size={15}/></button>
        <button className="button secondary" onClick={onStartFresh}>Start a new workspace</button>
      </div>
      <p className="migration-warning"><ShieldCheck size={15}/> Import only if this browser's old data belongs to the account you just signed into. No Social Security numbers are requested.</p>
    </section>
  </main>;
}

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

if (!clerkPubKey) {
  throw new Error("Missing VITE_CLERK_PUBLISHABLE_KEY.");
}

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/scholarships-prep-my-apps-logo.png`,
  },
  variables: {
    colorPrimary: "#315c49",
    colorForeground: "#293b33",
    colorMutedForeground: "#5f6d65",
    colorDanger: "#a74435",
    colorBackground: "#fffdf7",
    colorInput: "#ffffff",
    colorInputForeground: "#293b33",
    colorNeutral: "#293b33",
    fontFamily: "DM Sans, sans-serif",
    borderRadius: "0.65rem",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox: "bg-[#fffdf7] rounded-2xl w-[440px] max-w-full overflow-hidden",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    headerTitle: "text-[#233c31] font-semibold",
    headerSubtitle: "text-[#58675f]",
    socialButtonsBlockButtonText: "text-[#233c31] font-medium",
    formFieldLabel: "text-[#294335]",
    footerActionLink: "text-[#315c49] hover:text-[#1d392d]",
    footerActionText: "text-[#58675f]",
    dividerText: "text-[#58675f]",
    identityPreviewEditButton: "text-[#315c49]",
    formFieldSuccessText: "text-[#286044]",
    alertText: "text-[#7c3429]",
    logoBox: "mb-2",
    logoImage: "max-h-10",
    socialButtonsBlockButton: "border border-[#d8d6ca] bg-white text-[#243a30] hover:bg-[#f6f3ea]",
    formButtonPrimary: "bg-[#315c49] text-white hover:bg-[#264b3a]",
    formFieldInput: "border-[#c9c9bd] bg-white text-[#243a30] placeholder:text-[#66746b]",
    footerAction: "border-t border-[#e4e0d5]",
    dividerLine: "bg-[#d8d6ca]",
    alert: "border-[#e1b6a8] bg-[#fbede8]",
    otpCodeFieldInput: "bg-white text-[#243a30] border-[#c9c9bd]",
    formFieldRow: "mb-3",
    main: "bg-[#fffdf7]",
  },
};

function AuthenticatedShell() {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return <div className="auth-loading"><GraduationCap size={24}/><p>Loading account…</p></div>;
  if (!isSignedIn) return <PublicLanding/>;
  return <SubscriptionGate>{(reason, canManageBilling, accessEndsAt) => <WorkspaceApp accessReason={reason} canManageBilling={canManageBilling} accessEndsAt={accessEndsAt}/>}</SubscriptionGate>;
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();

  return <ClerkProvider
    publishableKey={clerkPubKey}
    proxyUrl={clerkProxyUrl}
    appearance={clerkAppearance}
    signInUrl={`${basePath}/sign-in`}
    signUpUrl={`${basePath}/sign-up`}
    localization={{
      signIn: { start: { title: "Welcome back", subtitle: "Sign in to your family workspace" } },
      signUp: { start: { title: "Create your account", subtitle: "Start organizing scholarships together" } },
    }}
    routerPush={to => setLocation(stripBase(to))}
    routerReplace={to => setLocation(stripBase(to), { replace: true })}
  >
    <Switch>
      <Route path="/sign-in/*?" component={SignInScreen}/>
      <Route path="/sign-up/*?" component={SignUpScreen}/>
      <Route component={AuthenticatedShell}/>
    </Switch>
  </ClerkProvider>;
}

function App() {
  return <WouterRouter base={basePath}><ClerkProviderWithRoutes/></WouterRouter>;
}

export default App;
