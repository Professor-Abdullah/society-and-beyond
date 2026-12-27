import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { College } from '@/lib/types';
import { SearchSelect } from './SearchSelect';

interface Candidate { placeId: string; name: string; address: string }
interface Reply { status: string; message?: string; candidates?: Candidate[]; college?: College }

/** Searchable college combobox. Missing colleges can be submitted for verification (server-side Google Places check). */
export function CollegePicker({ colleges, value, onChange }: { colleges: College[]; value: string; onChange: (id: string) => void }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [cands, setCands] = useState<Candidate[]>([]);
  const [pick, setPick] = useState('');
  const options = colleges.map((c) => ({ id: c.id, name: c.name, hint: c.city }));

  const [canReview, setCanReview] = useState(false);
  const verify = async (placeId?: string, mode?: 'review') => {
    setBusy(true); setMsg(null); setCanReview(false);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) { setMsg({ kind: 'error', text: 'Please sign in again.' }); return; }
      const r = await fetch('/api/verify-college', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name, city, placeId, mode }),
      });
      const j = (await r.json().catch(() => null)) as Reply | null;
      if (!j) throw new Error('bad response');
      if ((j.status === 'created' || j.status === 'exists') && j.college) {
        await qc.invalidateQueries({ queryKey: ['taxonomy'] });
        onChange(j.college.id); setAdding(false); setCands([]);
        setMsg({ kind: 'ok', text: j.status === 'created' ? 'College verified and added.' : 'This college already exists and has been selected.' });
      } else if (j.status === 'ambiguous' && j.candidates) {
        setCands(j.candidates); setPick(''); setMsg({ kind: 'ok', text: j.message ?? 'Please confirm your campus.' });
      } else if (j.status === 'pending') {
        setAdding(false); setCands([]); setMsg({ kind: 'ok', text: j.message ?? 'Pending Approval' });
      } else {
        setMsg({ kind: 'error', text: j.message ?? 'College verification is temporarily unavailable. Please try again later.' });
        setCanReview(j.status === 'unavailable' || j.status === 'not_found');
      }
    } catch {
      setMsg({ kind: 'error', text: 'College verification is temporarily unavailable. Please try again later.' }); setCanReview(true);
    } finally { setBusy(false); }
  };

  return (
    <div className="min-w-0 sm:col-span-2">
      <div className="grid gap-4 sm:grid-cols-2">
        <SearchSelect id="college_id" label="College" value={value} options={options} onChange={onChange} placeholder="Search your college…"
          footer={(q, close) => (
            <button type="button" className="w-full border-t border-line px-3 py-3 text-left text-base font-medium text-navy hover:bg-surface sm:text-sm"
              onMouseDown={(e) => { e.preventDefault(); setName(q); setAdding(true); setMsg(null); close(); }}>
              + Can&apos;t find your college? Add it here
            </button>)} />
      </div>
      {adding && (
        <div className="mt-3 space-y-3 rounded-lg border border-line bg-surface p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label" htmlFor="nc-name">Full college name</label>
              <input id="nc-name" className="input" maxLength={150} value={name} onChange={(e) => { setName(e.target.value); setCands([]); }} /></div>
            <div><label className="label" htmlFor="nc-city">City or district</label>
              <input id="nc-city" className="input" maxLength={80} value={city} onChange={(e) => { setCity(e.target.value); setCands([]); }} /></div>
          </div>
          {cands.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="label">Confirm your campus</legend>
              {cands.map((c) => (
                <label key={c.placeId} className="flex cursor-pointer items-start gap-2 rounded-lg border border-line bg-white p-3 text-sm">
                  <input type="radio" name="campus" className="mt-1" checked={pick === c.placeId} onChange={() => setPick(c.placeId)} />
                  <span className="min-w-0 break-words"><span className="font-medium text-navy">{c.name}</span><span className="block text-xs">{c.address}</span></span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="flex flex-wrap gap-2">
            {cands.length > 0
              ? <button type="button" className="btn-primary" disabled={busy || !pick} onClick={() => verify(pick)}>{busy ? 'Saving…' : 'Confirm campus'}</button>
              : <button type="button" className="btn-primary" disabled={busy || name.trim().length < 6 || city.trim().length < 2} onClick={() => verify()}>{busy ? 'Verifying…' : 'Verify College'}</button>}
            {canReview && <button type="button" className="btn-secondary" disabled={busy} onClick={() => verify(undefined, 'review')}>Submit for Admin Review</button>}
            <button type="button" className="btn-secondary" onClick={() => { setAdding(false); setCands([]); }}>Cancel</button>
          </div>
          <p className="text-xs">Matched using Google Maps. A Google Maps listing is not proof of Punjab University affiliation.</p>
        </div>
      )}
      {msg && <p role="status" className={`mt-2 text-sm ${msg.kind === 'error' ? 'text-red-700' : 'text-navy'}`}>{msg.text}</p>}
    </div>
  );
}
