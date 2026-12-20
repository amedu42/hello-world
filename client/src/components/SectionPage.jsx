// Building blocks shared by the project section pages (costs, attendance, materials,
// progress reports) and the company pages (team, settings): one page head, a ⋯ menu,
// underlined tabs, a segmented filter, a search box and a day pager.
import { useEffect, useRef } from 'react';
import { NavLink } from 'react-router-dom';
import { fmtDate, todayISO } from '../api.js';
import { Icon } from './AppShell.jsx';

/** Title, one status line, then the actions (at most one plain button, a ⋯ menu, one primary). */
export function PageHead({ title, sub, children }) {
  return (
    <div className="sp-head">
      <div className="sp-title">
        <h1>{title}</h1>
        {sub && <div className="sp-sub">{sub}</div>}
      </div>
      {children && <div className="sp-actions">{children}</div>}
    </div>
  );
}

/** ⋯ menu for secondary actions. Children are <button>s or <a>s; the menu closes after a click. */
export function MoreMenu({ children, label = 'More actions', className = '' }) {
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => ref.current?.open && !ref.current.contains(e.target) && (ref.current.open = false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  return (
    <details className={`menu sp-menu ${className}`} ref={ref}>
      <summary className="btn ghost sp-dots" aria-label={label}><Icon name="dots" size={18} /></summary>
      <div className="menu-list" onClick={() => ref.current && (ref.current.open = false)}>{children}</div>
    </details>
  );
}

/** Underlined tabs. tabs: [[key, label, count?]] */
export function UTabs({ tabs, value, onChange, label = 'Sections' }) {
  return (
    <div className="sp-tabs" role="tablist" aria-label={label}>
      {tabs.map(([k, l, n]) => (
        <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>
          {l}{n != null && <i>{n}</i>}
        </button>
      ))}
    </div>
  );
}

/** Segmented filter with counts. options: [[key, label, count?]] */
export function Seg({ options, value, onChange, label = 'Show', className = '' }) {
  return (
    <div className={`segctl sp-seg ${className}`} role="group" aria-label={label}>
      {options.map(([k, l, n]) => (
        <button key={k} className={value === k ? 'on' : ''} aria-pressed={value === k} onClick={() => onChange(k)}>
          {l}{n != null && <b>{n}</b>}
        </button>
      ))}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder, label, className = '' }) {
  return (
    <label className={`sp-search ${className}`}>
      <Icon name="search" size={16} />
      <input type="search" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label || placeholder} />
    </label>
  );
}

const shift = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** ‹ Today, Sun 20 Dec › — the middle opens the browser's date picker. */
export function DayPager({ date, onChange, className = '' }) {
  const today = todayISO();
  const isToday = date === today;
  const label = `${isToday ? 'Today, ' : ''}${fmtDate(date, { weekday: 'short', day: 'numeric', month: 'short', ...(date.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) })}`;
  return (
    <div className={`sp-pager ${className}`}>
      <button className="sp-pg" onClick={() => onChange(shift(date, -1))} aria-label="Previous day"><Icon name="left" size={16} /></button>
      <label className="sp-pg-day">
        <span>{label}</span>
        <input type="date" value={date} max={today} onChange={(e) => e.target.value && onChange(e.target.value)} aria-label="Choose a day" />
      </label>
      <button className="sp-pg" onClick={() => onChange(shift(date, 1))} disabled={date >= today} aria-label="Next day"><Icon name="right" size={16} /></button>
      {!isToday && <button className="linkish sp-pg-today" onClick={() => onChange(today)}>Today</button>}
    </div>
  );
}

/** Company & branding / Plan & billing / Your account: one set of tabs across the settings pages. */
export function SettingsTabs({ isAdmin }) {
  if (!isAdmin) return null;
  const items = [['/settings', 'Company & branding'], ['/billing', 'Plan & billing'], ['/account', 'Your account']];
  return (
    <nav className="sp-tabs" aria-label="Settings">
      {items.map(([to, l]) => (
        <NavLink key={to} to={to} className={({ isActive }) => (isActive ? 'on' : '')}>{l}</NavLink>
      ))}
    </nav>
  );
}
