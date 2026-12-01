// Approvals inbox, People, and the owner's type-to-confirm box. The server decides everything; these screens only
// show what it says and send what you click. Hiding a button here protects nothing: the server checks again.
import { useCallback, useEffect, useState } from 'react';
import { accessApi, SERVER_ROLES, setPhraseAsk, type Approval, type PersonRow, type ServerRole } from '../live/api';
import { useApp } from '../state';
import { Modal, Pill } from '../ui';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const TONE: Record<Approval['status'], string> = { pending: 'warn', approved: 'good', done: 'good', rejected: 'muted', cancelled: 'muted', expired: 'muted', failed: 'danger' };
const atLeast = (r: ServerRole | undefined, min: ServerRole) => !!r && SERVER_ROLES.indexOf(r) >= SERVER_ROLES.indexOf(min);

/** How many requests are waiting. Checks every minute; null when the server can't say (sample data, signed out). */
export function useWaitingCount() {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => accessApi.approvals().then((r) => live && setN(r.ok ? (r.approvals ?? []).length : null));
    load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return n;
}

export function ApprovalsPage() {
  const { toast } = useApp();
  const [all, setAll] = useState(false);
  const [data, setData] = useState<Awaited<ReturnType<typeof accessApi.approvals>> | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<Approval | null>(null);
  const [note, setNote] = useState('');
  const load = useCallback(() => accessApi.approvals(all).then(setData), [all]);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (id: number, run: () => Promise<{ summary: string }>) => {
    setBusy(id);
    const r = await run();
    toast(r.summary);
    setBusy(null);
    load();
  };
  const list = data?.approvals ?? [];
  return (
    <>
      <div className="page-head">
        <div style={{ flex: 1 }}>
          <h1>Approvals</h1>
          <p>Anything that can spend money waits here until a manager, admin or owner other than the person who asked says yes. Then it runs straight away. Requests expire after 24 hours.</p>
        </div>
        <div className="seg" role="group" aria-label="Show">
          <button className={!all ? 'on' : ''} aria-pressed={!all} onClick={() => setAll(false)}>Waiting</button>
          <button className={all ? 'on' : ''} aria-pressed={all} onClick={() => setAll(true)}>All</button>
        </div>
      </div>
      <div className="card" style={{ padding: 0 }}>
        {!data ? (
          <p className="small muted" style={{ padding: 16 }}>Loading…</p>
        ) : !data.ok ? (
          <p className="warn-text" style={{ padding: 16 }}>{data.summary}</p>
        ) : !list.length ? (
          <p className="small muted" style={{ padding: 16 }}>{all ? 'Nothing yet.' : 'Nothing waiting.'}</p>
        ) : (
          <table className="dense">
            <thead>
              <tr>
                <th>What</th>
                <th>Asked by</th>
                <th>When</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((a) => {
                const mine = a.requestedById === data.me;
                return (
                  <tr key={a.id}>
                    <td>
                      {a.summary}
                      {a.result?.summary && <div className="small muted">{a.result.summary}</div>}
                      {a.note && <div className="small muted">Note: {a.note}</div>}
                    </td>
                    <td>{a.requestedBy}</td>
                    <td className="small">
                      {when(a.requestedAt)}
                      {a.status === 'pending' && <div className="muted">expires {when(a.expiresAt)}</div>}
                    </td>
                    <td>
                      <Pill tone={TONE[a.status]}>{a.status}</Pill>
                      {a.decidedBy && <div className="small muted">by {a.decidedBy}</div>}
                    </td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right', paddingRight: 16 }}>
                      {a.status === 'pending' && mine && (
                        <button className="btn sm" disabled={busy === a.id} onClick={() => act(a.id, () => accessApi.cancel(a.id))}>Cancel</button>
                      )}
                      {a.status === 'pending' && !mine && data.canApprove && (
                        <>
                          <button className="btn sm" disabled={busy === a.id} onClick={() => (setNote(''), setRejecting(a))}>Reject</button>{' '}
                          <button className="btn sm primary" disabled={busy === a.id} onClick={() => act(a.id, () => accessApi.decide(a.id, 'approve'))}>
                            {busy === a.id ? 'Running…' : 'Approve and run'}
                          </button>
                        </>
                      )}
                      {a.status === 'pending' && mine && <div className="small muted">someone else approves</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {rejecting && (
        <Modal
          title="Reject this request?"
          confirm="Reject"
          onClose={() => setRejecting(null)}
          onConfirm={() => {
            const a = rejecting;
            setRejecting(null);
            act(a.id, () => accessApi.decide(a.id, 'reject', note.trim() || undefined));
          }}
        >
          <p>{rejecting.summary}</p>
          <label style={{ display: 'grid', gap: 6 }}>
            Why (optional, {rejecting.requestedBy} will see it)
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </label>
        </Modal>
      )}
    </>
  );
}

export function PeoplePage() {
  const { me, toast } = useApp();
  const [people, setPeople] = useState<PersonRow[] | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<ServerRole>('operator');
  const [link, setLink] = useState<{ who: string; url: string } | null>(null);
  const isOwner = me?.role === 'owner';
  const load = useCallback(
    () =>
      accessApi.people().then((r) => {
        if (r.ok) setPeople(r.people ?? []);
        else setError(r.summary);
      }),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);

  const showLink = (who: string, r: { ok: boolean; summary: string; setupLink?: string }) => {
    toast(r.summary);
    if (r.ok && r.setupLink) setLink({ who, url: location.origin + r.setupLink });
    load();
  };
  const roles = SERVER_ROLES.filter((r) => r !== 'owner' || isOwner);

  if (!atLeast(me?.role, 'admin') && me) return <div className="card">Only an admin or owner can see people.</div>;
  return (
    <>
      <div className="page-head">
        <div style={{ flex: 1 }}>
          <h1>People</h1>
          <p>Each person logs in with their own name and password. Their role decides what they can do. A new person gets a one-time link to set their password.</p>
        </div>
      </div>
      <div className="card">
        <form
          className="filters"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await accessApi.add(name.trim(), role);
            if (r.ok) setName('');
            showLink(name.trim().toLowerCase(), r);
          }}
        >
          <input aria-label="Login name" placeholder="Login name, e.g. maria" value={name} onChange={(e) => setName(e.target.value)} required pattern="[A-Za-z0-9][A-Za-z0-9._\-]{1,39}" />
          <label className="filter">
            <span>Role</span>
            <select value={role} onChange={(e) => setRole(e.target.value as ServerRole)}>
              {roles.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <button className="btn primary" type="submit">Add person</button>
        </form>
        <p className="small muted" style={{ marginBottom: 0 }}>
          Viewer: looks only. Operator: pauses, lowers budgets, makes paused drafts; switching on needs approval. Manager: also approves others. Admin: also people and setup. Owner: never waits for approval, but types a phrase to confirm anything that spends.
        </p>
      </div>
      <div className="card" style={{ padding: 0 }}>
        {error ? (
          <p className="warn-text" style={{ padding: 16 }}>{error}</p>
        ) : !people ? (
          <p className="small muted" style={{ padding: 16 }}>Loading…</p>
        ) : (
          <table className="dense">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Password</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {people.map((p) => {
                const self = p.id === me?.id;
                const locked = self || (p.role === 'owner' && !isOwner);
                return (
                  <tr key={p.id} style={p.active ? undefined : { opacity: 0.55 }}>
                    <td>
                      {p.displayName}
                      {self && <span className="small muted"> (you)</span>}
                      {p.displayName !== p.name && <div className="small muted">{p.name}</div>}
                    </td>
                    <td>
                      {locked ? (
                        p.role
                      ) : (
                        <select aria-label={`Role for ${p.name}`} value={p.role} onChange={async (e) => (toast((await accessApi.change(p.id, { role: e.target.value as ServerRole })).summary), load())}>
                          {roles.map((r) => (
                            <option key={r}>{r}</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="small">{!p.active ? 'switched off' : p.hasPassword ? 'set' : p.setupPending ? 'link sent, not used yet' : 'link expired'}</td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right', paddingRight: 16 }}>
                      {!locked && (
                        <>
                          <button className="btn sm" onClick={async () => showLink(p.name, await accessApi.reset(p.id))}>New setup link</button>{' '}
                          <button className="btn sm" onClick={async () => (toast((await accessApi.change(p.id, { active: !p.active })).summary), load())}>
                            {p.active ? 'Switch off' : 'Switch on'}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {link && (
        <Modal title={`Setup link for ${link.who}`} onClose={() => setLink(null)}>
          <p>Send this to {link.who} privately (not in a public channel). It works once, for 72 hours. Anyone with it can set the password.</p>
          <input readOnly value={link.url} onFocus={(e) => e.target.select()} style={{ width: '100%' }} aria-label="Setup link" />
          <p>
            <button className="btn sm" onClick={() => navigator.clipboard?.writeText(link.url).then(() => toast('Link copied'))}>Copy link</button>
          </p>
        </Modal>
      )}
    </>
  );
}

/** Owners skip approval, but type the exact phrase first, like GitHub or AWS before a delete. */
export function OwnerConfirmHost() {
  const [ask, setAsk] = useState<{ phrase: string; summary: string; done: (v: string | null) => void } | null>(null);
  const [typed, setTyped] = useState('');
  useEffect(() => {
    setPhraseAsk((q) => new Promise((done) => (setTyped(''), setAsk({ ...q, done }))));
    return () => setPhraseAsk(null);
  }, []);
  if (!ask) return null;
  const match = typed.trim().toLowerCase() === ask.phrase;
  const finish = (v: string | null) => {
    ask.done(v);
    setAsk(null);
  };
  return (
    <Modal title="This can spend money" danger confirm="Confirm and run" confirmDisabled={!match} onClose={() => finish(null)} onConfirm={() => match && finish(typed)}>
      <p>{ask.summary.replace(/.? This can spend money:.*$/, '')}.</p>
      <p>
        To confirm, type <b style={{ userSelect: 'none' }}>{ask.phrase}</b> below.
      </p>
      <input
        autoFocus
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && match && finish(typed)}
        onPaste={(e) => e.preventDefault()}
        aria-label={`Type ${ask.phrase} to confirm`}
        style={{ width: '100%' }}
        autoComplete="off"
        spellCheck={false}
      />
    </Modal>
  );
}
