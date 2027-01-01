// Platform admin: how full the data disk is (database + uploads), with a warning before it fills.
import { useEffect, useState } from 'react';
import { api } from '../api.js';

const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

export default function DiskUse() {
  const [d, setD] = useState(null);
  useEffect(() => {
    api.get('/api/admin/disk').then(setD).catch(() => {});
  }, []);
  if (!d) return null;
  const state = d.pct >= d.block_pct ? 'full' : d.pct >= d.warn_pct ? 'warn' : 'ok';
  return (
    <section className={`card disk-use disk-${state}`}>
      <div className="row between wrap gap">
        <div>
          <h2 className="no-margin">Storage</h2>
          <p className="muted small no-margin">
            {gb(d.used)} of {gb(d.total)} used ({d.pct}%), {gb(d.free)} free. Uploads {gb(d.uploads)} ({d.photos} site photo{d.photos === 1 ? '' : 's'}), database {gb(d.database)}.
          </p>
        </div>
      </div>
      <div className="disk-bar" role="meter" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={d.pct}>
        <span style={{ width: `${Math.min(100, d.pct)}%` }} />
      </div>
      {state !== 'ok' && (
        <div className={`note ${state === 'full' ? 'error' : 'warn'}`}>
          {state === 'full'
            ? `Storage is full: uploads are refused until there is more space. `
            : `Storage is over ${d.warn_pct}% full. At ${d.block_pct}% Proj4D stops accepting uploads. `}
          In Render, open the service, go to Disks and increase the size.
        </div>
      )}
    </section>
  );
}
