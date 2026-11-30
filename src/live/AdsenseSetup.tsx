// The AdSense setup card on Sponsors & revenue → AdSense. Read-only: for every site it shows what is done and the one next
// step before the site can show ads. Until the server has AdSense switched on, it explains what that needs.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../state';
import { Icon } from '../icons';
import { Card, Pill } from '../ui';
import { adsenseApi, type AdsenseRow, type StepResult } from './api';

const PLATFORM: Record<AdsenseRow['platform'], string> = { custom: 'Our code', wordpress: 'WordPress', webflow: 'Webflow', other: 'Other' };
const STATE: Record<string, [string, string]> = {
  READY: ['Ready', 'ok'],
  GETTING_READY: ['Google reviewing', 'warn'],
  REQUIRES_REVIEW: ['Needs review request', 'warn'],
  NEEDS_ATTENTION: ['Needs fixing', 'danger'],
};
const FILTERS = [
  ['todo', 'To do'],
  ['all', 'All'],
  ['showing', 'Showing ads'],
] as const;

const yes = (v: boolean | null | undefined, label = 'Yes') => (v == null ? <span className="muted">—</span> : v ? <Pill tone="ok">{label}</Pill> : <Pill tone="danger">No</Pill>);

export function AdsenseSetup() {
  const { toast } = useApp();
  const [health, setHealth] = useState<StepResult | null>(null);
  const [data, setData] = useState<StepResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('todo');

  const load = useCallback(async (refresh = false) => {
    setBusy(true);
    const h = await adsenseApi.health();
    setHealth(h);
    if (h.enabled && h.ok) setData(await adsenseApi.sites(refresh));
    setBusy(false);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const rows = (data?.rows as AdsenseRow[] | undefined) ?? [];
  const shown = useMemo(() => rows.filter((r) => (filter === 'all' ? true : filter === 'showing' ? r.ready : !r.ready)), [rows, filter]);
  const snip = data?.snippet as { head: string; meta: string; adsTxt: string } | undefined;
  const totals = data?.totals as { sites: number; showing: number; noAccess: number; noCode: number; waiting: number; toDo: number } | undefined;
  const copy = (text: string, what: string) => navigator.clipboard?.writeText(text).then(() => toast(`Copied the ${what}`), () => toast('Copy failed: select the text instead'));

  return (
    <Card
      flush
      className="live-card adsense-setup"
      title={
        <>
          Site setup for AdSense <Pill tone={health?.enabled && health.ok ? 'ok' : 'muted'}>{health?.enabled ? (health.ok ? 'Live check' : 'Problem') : 'Not connected'}</Pill>
        </>
      }
      extra={
        health?.enabled && health.ok ? (
          <button className="btn sm" disabled={busy} onClick={() => load(true)}>
            {busy ? 'Checking…' : 'Check again'}
          </button>
        ) : null
      }
    >
      <p className="form-lead adsense-lead">
        A site shows ads only when all of this is true: <b>1</b> we can edit it, <b>2</b> our AdSense code is in its pages, <b>3</b> the domain is added in AdSense and Google has approved it, <b>4</b> Auto ads is on. This reads the sites and AdSense and changes nothing.
      </p>
      {!health ? (
        <p className="live-off">Checking…</p>
      ) : !health.enabled ? (
        <p className="live-off">
          {Icon.lock()}
          <span>
            Not connected yet. The server needs <code>ADSENSE_ENABLED=true</code>, our publisher ID in <code>ADSENSE_PUBLISHER_ID</code>, a Google login with read access to AdSense (<code>npm run login</code>), and our list of sites in <code>server/sites.json</code> (see <code>sites.example.json</code>).
          </span>
        </p>
      ) : !health.ok ? (
        <p className="live-off">
          {Icon.lock()}
          <span>
            {health.summary}
            {health.hint ? ` ${String(health.hint)}` : ''}
          </span>
        </p>
      ) : !data ? (
        <p className="live-off">Opening every site and reading AdSense…</p>
      ) : !data.ok ? (
        <p className="live-off">{data.summary}</p>
      ) : (
        <>
          {totals && (
            <div className="live-caps">
              <span>
                <b>{totals.showing}</b> of {totals.sites} sites can show ads
              </span>
              <span className="muted">· {totals.waiting} waiting for Google</span>
              <span className="muted">· {totals.noCode} missing the code</span>
              <span className="muted">· {totals.noAccess} without edit access</span>
              <span className="spacer" />
              <span className="seg">
                {FILTERS.map(([k, label]) => (
                  <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>
                    {label}
                  </button>
                ))}
              </span>
            </div>
          )}
          <div className="table-wrap">
            <table className="dense">
              <thead>
                <tr>
                  <th>Site</th>
                  <th>Built with</th>
                  <th>We can edit</th>
                  <th>Code on page</th>
                  <th>ads.txt</th>
                  <th>AdSense</th>
                  <th>Auto ads</th>
                  <th>Next step</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const st = r.adsense ? STATE[r.adsense.state] ?? [r.adsense.state, 'muted'] : null;
                  return (
                    <tr key={r.domain}>
                      <td>
                        <span className="site-name one-line">{r.domain}</span>
                        {r.unlisted && <span className="sub">In AdSense, not in our list</span>}
                        {r.note && <span className="sub">{r.note}</span>}
                      </td>
                      <td>{PLATFORM[r.platform]}</td>
                      <td>{yes(r.access)}</td>
                      <td>{r.code?.error ? <span className="warn-text" title={r.code.error}>Can't open</span> : r.code?.otherPublisher ? <Pill tone="danger">Wrong ID</Pill> : r.code ? yes(r.code.script || r.code.meta) : yes(null)}</td>
                      <td>{yes(r.adsTxt)}</td>
                      <td>
                        {st ? <Pill tone={st[1]}>{st[0]}</Pill> : <Pill tone="danger">Not added</Pill>}
                        {r.adsense?.coveredBy && <span className="sub">via {r.adsense.coveredBy}</span>}
                      </td>
                      <td>{r.adsense ? yes(r.adsense.autoAdsEnabled, 'On') : yes(null)}</td>
                      <td className="next-step">
                        {r.step}
                        {r.blockers?.map((b) => (
                          <span key={b} className="sub warn-text">
                            {b}
                          </span>
                        ))}
                      </td>
                    </tr>
                  );
                })}
                {!shown.length && (
                  <tr>
                    <td colSpan={8} className="muted">
                      {rows.length ? 'Nothing in this view.' : 'No sites yet: add them to server/sites.json.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {snip && (
            <div className="snippets">
              <h3>The code to put on each site</h3>
              {(
                [
                  ['head', 'Head code (inside <head> on every page). This also proves we own the site.', snip.head],
                  ['meta', 'Or only for proving ownership: meta tag (inside <head>)', snip.meta],
                  ['ads.txt line', 'ads.txt line (a file at the root: yoursite.com/ads.txt)', snip.adsTxt],
                ] as const
              ).map(([what, label, code]) => (
                <div key={what} className="snippet">
                  <span className="small muted">{label}</span>
                  <code>{code}</code>
                  <button className="btn sm" onClick={() => copy(code, what)}>
                    Copy
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
