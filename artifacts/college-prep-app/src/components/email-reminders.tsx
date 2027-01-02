import { useEffect, useState } from 'react';
import { accountApi, type ReminderPreferences } from '../lib/account-api';

const cadenceLabels: Record<ReminderPreferences['cadence'], string> = {
  one_week: 'Once: 7 days before',
  two_stage: 'Twice: 14 and 3 days before',
  frequent: 'Often: 30, 14, 7, 3 and 1 day before',
};

export function EmailReminderSettings() {
  const [preferences, setPreferences] = useState<ReminderPreferences | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    accountApi<ReminderPreferences>('/reminders/preferences')
      .then(saved => { if (!cancelled) setPreferences(saved); })
      .catch(() => { if (!cancelled) setMessage('Email reminder settings could not be loaded. Reload to try again.'); });
    return () => { cancelled = true; };
  }, []);

  const save = async (change: Partial<ReminderPreferences>) => {
    if (!preferences) return;
    setBusy(true);
    setMessage('Saving…');
    try {
      const saved = await accountApi<ReminderPreferences>('/reminders/preferences', {
        method: 'PUT',
        // Deadlines are counted in the family's own calendar day.
        body: JSON.stringify({ ...preferences, ...change, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      setPreferences(saved);
      setMessage(saved.enabled ? 'Saved. Email reminders are on.' : 'Saved. Email reminders are off.');
    } catch {
      setMessage('Your change was not saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return <div className="panel setting-row email-reminders">
    <div>
      <h3>Email reminders</h3>
      <p>Optional messages to your account's sign-in email about deadlines on your apply list. Eligible deadlines are grouped into one email per send. In-app warnings stay on either way. Email delivery can be late, so don't rely on it alone.</p>
      <label><input type="checkbox" checked={preferences?.enabled ?? false} disabled={!preferences || busy} onChange={e => void save({ enabled: e.target.checked })} data-testid="toggle-email-reminders"/> Send me email reminders</label>
      <label>How often
        <select value={preferences?.cadence ?? 'two_stage'} disabled={!preferences || busy} onChange={e => void save({ cadence: e.target.value as ReminderPreferences['cadence'] })} data-testid="select-reminder-cadence">
          {Object.entries(cadenceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <p role="status">{message}</p>
    </div>
  </div>;
}
