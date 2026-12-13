import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, UploadCloud } from 'lucide-react';
import { supabase, callFunction, friendlyError } from '@/lib/supabase';
import { uploadWithProgress, ACCEPTED_RESOURCE_TYPES } from '@/lib/upload';
import { formatBytes } from '@/lib/format';
import { PageHeader } from '@/components/ui';
import { RequirePermission } from '@/components/Guards';
import { ResourceForm, cleanDraft, resourceSchema, type ResourceDraft } from './ResourceForm';

const MAX_MB = 50;

type Step = 'form' | 'uploading' | 'verifying' | 'done';

export default function UploadResource() {
  const [draft, setDraft] = useState<ResourceDraft>({});
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('form');
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ id: string; submitted: boolean } | null>(null);
  const [submitNow, setSubmitNow] = useState(true);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = resourceSchema.safeParse({ ...draft, category_id: draft.category_id || '' });
    const errs: Record<string, string> = p.success ? {} : Object.fromEntries(p.error.issues.map((i) => [String(i.path[0]), i.message]));
    if (!file) errs.file = 'Choose a file to upload';
    else if (file.size > MAX_MB * 1048576) errs.file = `File must be under ${MAX_MB} MB`;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setErr(null);

    // 1. create the draft record (status is forced to draft by the database)
    const { data: r, error } = await supabase.from('resources').insert(cleanDraft(draft)).select('id').single();
    if (error) return setErr(friendlyError(error));
    try {
      // 2. upload the original into the private bucket, inside the resource's folder
      setStep('uploading'); setProgress(0);
      const ext = file!.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
      const path = `${r.id}/${crypto.randomUUID()}.${ext}`;
      await uploadWithProgress('resource-originals', path, file!, setProgress);
      // 3. server verifies content type, size and checksum, then records the original version
      setStep('verifying');
      await callFunction('documents', { action: 'finalize', resource_id: r.id, path });
      let submitted = false;
      if (submitNow) {
        const { error: tErr } = await supabase.rpc('transition_resource', { p_resource: r.id, p_to: 'pending_review' });
        if (tErr) throw tErr;
        submitted = true;
      }
      setResult({ id: r.id, submitted }); setStep('done');
    } catch (e2) {
      setErr(`${friendlyError(e2)} The draft was saved; you can retry the upload from Digital Library.`);
      setStep('form');
    }
  };

  if (step === 'done' && result) {
    return (
      <div className="card mx-auto max-w-xl p-8 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden />
        <h1 className="mt-3 text-2xl">Upload complete</h1>
        <p className="mt-2 text-sm">{result.submitted ? 'The resource was submitted for review. An approver will check it before it is published.' : 'Saved as a draft. Submit it for review from the Digital Library when ready.'}</p>
        <div className="mt-6 flex justify-center gap-2">
          <Link className="btn-secondary" to={`/admin/watermark?resource=${result.id}`}>Open Watermark Manager</Link>
          <button className="btn-primary" onClick={() => { setDraft({}); setFile(null); setResult(null); setStep('form'); }}>Upload another</button>
        </div>
      </div>
    );
  }

  return (
    <RequirePermission perm={['resources.create', 'resources.manage']}>
      <PageHeader title="Upload Resources" description="The original file is stored privately and never shown to students. Published copies are generated in the Watermark Manager." />
      <form onSubmit={start} className="grid gap-6 lg:grid-cols-3" noValidate>
        <div className="card p-5 lg:col-span-2"><ResourceForm value={draft} onChange={setDraft} errors={errors} error={err} /></div>
        <div className="card h-fit space-y-4 p-5">
          <label className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center text-sm ${errors.file ? 'border-red-400' : 'border-line hover:border-navy-secondary'}`}>
            <UploadCloud className="h-8 w-8 text-navy" aria-hidden />
            <span className="font-medium text-navy">{file ? file.name : 'Choose a file'}</span>
            <span className="text-xs">{file ? formatBytes(file.size) : `PDF, DOCX, PPTX, XLSX, images, TXT or ZIP · up to ${MAX_MB} MB`}</span>
            <input type="file" className="sr-only" accept={ACCEPTED_RESOURCE_TYPES} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          {errors.file && <p className="text-xs text-red-700">{errors.file}</p>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={submitNow} onChange={(e) => setSubmitNow(e.target.checked)} /> Submit for review after upload</label>
          {step !== 'form' && (
            <div role="status" aria-live="polite">
              <div className="h-2 overflow-hidden rounded-full bg-surface"><div className="h-full bg-navy transition-all" style={{ width: `${step === 'verifying' ? 100 : progress}%` }} /></div>
              <p className="mt-1 text-xs">{step === 'uploading' ? `Uploading… ${progress}%` : 'Verifying file type and integrity…'}</p>
            </div>
          )}
          <button className="btn-primary w-full" disabled={step !== 'form'}>Upload</button>
        </div>
      </form>
    </RequirePermission>
  );
}
