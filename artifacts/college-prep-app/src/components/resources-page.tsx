import { CalendarDays, ExternalLink } from 'lucide-react';
import { keyDates, resourceGroups, RESOURCES_CHECKED_ON } from '../lib/college-resources';

const formatDate = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function ResourcesPage({ currentDate }: { currentDate: string }) {
  const upcoming = keyDates.filter(item => item.date >= currentDate);
  return <section className="fade-up">
    <div className="page-heading"><div><span className="eyebrow">HELP ALONG THE WAY</span><h1 className="font-editorial">College resources</h1><p>Test prep, application help and financial aid dates. Dates and links checked {formatDate(RESOURCES_CHECKED_ON)}; confirm on the official page.</p></div></div>
    <div className="panel resource-panel"><h2 className="font-editorial"><CalendarDays size={18}/> Key dates</h2>
      <ul>{upcoming.map(item => <li key={item.date + item.title}><time>{formatDate(item.date)}</time><div><a href={item.url} target="_blank" rel="noopener noreferrer">{item.title} <ExternalLink size={12}/></a><span>{item.note}</span></div></li>)}</ul>
    </div>
    <div className="directory-grid">{resourceGroups.map(group => <article className="panel directory-card" key={group.title}><h3>{group.title}</h3>
      <ul>{group.links.map(link => <li key={link.url}><a href={link.url} target="_blank" rel="noopener noreferrer">{link.name}<ExternalLink size={13} aria-hidden="true"/></a><small className="directory-region-note">{link.note}</small></li>)}</ul>
    </article>)}</div>
  </section>;
}
