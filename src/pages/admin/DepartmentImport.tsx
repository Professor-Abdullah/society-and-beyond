import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { planDepartmentImport, SB_DEPARTMENTS, type ProposedDept } from '@/lib/sbDepartments';
import { ErrorBox, Modal, useToast } from '@/components/ui';

/** One-time, admin-triggered import. Fetches existing departments, previews, and inserts only the missing ones. */
export function DepartmentImport() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [plan, setPlan] = useState<{ missing: ProposedDept[]; present: string[] } | null>(null);
  const [result, setResult] = useState<{ inserted: number; skipped: number; failed: number } | null>(null);

  const load = async () => {
    setOpen(true); setBusy(true); setErr(null); setResult(null); setPlan(null);
    const { data, error } = await supabase.from('departments').select('name, slug').limit(5000);
    setBusy(false);
    if (error) return setErr(error.message);
    setPlan(planDepartmentImport(data ?? []));
  };
  const run = async () => {
    if (!plan) return;
    setBusy(true); setErr(null);
    // Re-fetch right before inserting so a retry or concurrent import never creates duplicates.
    const fresh = await supabase.from('departments').select('name, slug').limit(5000);
    if (fresh.error) { setBusy(false); return setErr(fresh.error.message); }
    const { missing, present } = planDepartmentImport(fresh.data ?? []);
    let inserted = 0, failed = 0;
    const errors: string[] = [];
    const failedItems: ProposedDept[] = [];
    for (const d of missing) {
      const { error } = await supabase.from('departments').insert({ name: d.name, slug: d.slug, description: d.description, is_active: true });
      if (error) { failed++; failedItems.push(d); errors.push(`${d.name}: ${error.message}`); } else inserted++;
    }
    setBusy(false);
    setResult({ inserted, skipped: present.length, failed });
    if (errors.length) setErr(errors.slice(0, 5).join('\n'));
    await qc.invalidateQueries({ queryKey: ['taxonomy'] });
    await qc.invalidateQueries({ queryKey: ['crud', 'departments'] });
    await qc.invalidateQueries({ queryKey: ['all-rows', 'departments'] });
    setPlan({ missing: failedItems, present });
    toast(failed ? 'error' : 'success', `Departments: ${inserted} added, ${present.length} skipped, ${failed} failed`);
  };
  return (
    <>
      <button className="btn-primary mb-4 w-full sm:w-auto" onClick={load}>Import S&amp;B Departments</button>
      {open && (
        <Modal open={open} title="Import S&B Departments" onClose={() => setOpen(false)}>
          <div className="space-y-3 text-sm">
            {busy && !plan && <p>Checking existing departments…</p>}
            {plan && !result && (
              <>
                <p>{SB_DEPARTMENTS.length} departments in the S&amp;B list. {plan.present.length} already exist and will be left untouched.</p>
                {plan.missing.length ? (
                  <>
                    <p className="font-medium text-navy">{plan.missing.length} will be added:</p>
                    <ul className="max-h-60 list-disc overflow-auto pl-5">{plan.missing.map((d) => <li key={d.slug}>{d.name}</li>)}</ul>
                  </>
                ) : <p className="font-medium text-navy">Nothing to import. All departments exist.</p>}
              </>
            )}
            {result && <p className="font-medium text-navy">Inserted {result.inserted} · Skipped {result.skipped} · Failed {result.failed}</p>}
            <ErrorBox error={err} />
            <div className="flex flex-wrap justify-end gap-2">
              <button className="btn-secondary" onClick={() => setOpen(false)}>Close</button>
              {plan && plan.missing.length > 0 && (!result || result.failed > 0) && (
                <button className="btn-primary" disabled={busy} onClick={run}>{busy ? 'Importing…' : result ? 'Retry failed' : `Add ${plan.missing.length} departments`}</button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
