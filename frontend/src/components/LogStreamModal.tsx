import { useEffect, useRef, useState } from 'react';
import { Terminal, X, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';
import { subscribeJobLogs } from '../api';

interface LogStreamModalProps {
  jobId: string | null;
  title: string;
  onClose: () => void;
  onComplete?: (ok: boolean) => void;
}

export function LogStreamModal({ jobId, title, onClose, onComplete }: LogStreamModalProps) {
  const [lines, setLines] = useState<Array<{ kind: 'log' | 'error' | 'done'; text: string }>>([]);
  const [status, setStatus] = useState<'running' | 'ok' | 'error'>('running');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!jobId) return;
    setLines([{ kind: 'log', text: `[job:${jobId}] Connecting to live log stream...` }]);
    setStatus('running');

    const unsub = subscribeJobLogs(
      jobId,
      (msg) => {
        if (msg.type === 'log' && msg.line !== undefined) {
          setLines((prev) => [...prev, { kind: 'log', text: msg.line! }]);
        } else if (msg.type === 'error') {
          setLines((prev) => [
            ...prev,
            { kind: 'error', text: msg.line || 'Job failed with an error.' },
          ]);
          setStatus('error');
          onComplete?.(false);
        } else if (msg.type === 'done') {
          const ok = msg.ok !== false;
          setLines((prev) => [
            ...prev,
            {
              kind: ok ? 'done' : 'error',
              text: msg.line || (ok ? '✓ Job completed successfully.' : '✗ Job finished with errors.'),
            },
          ]);
          setStatus(ok ? 'ok' : 'error');
          onComplete?.(ok);
        }
      },
      () => {
        setStatus((prev) => (prev === 'running' ? 'ok' : prev));
      }
    );

    return unsub;
  }, [jobId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [lines]);

  if (!jobId) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="glass-card flex w-full max-w-3xl flex-col overflow-hidden rounded-2xl shadow-2xl shadow-black/60">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Terminal className="h-4 w-4 text-cyan-400" />
            <span className="font-medium text-slate-100">{title}</span>
            <span className="rounded bg-white/5 px-2 py-0.5 font-mono text-[11px] text-slate-400">
              {jobId.slice(0, 12)}
            </span>
          </div>
          <div className="flex items-center gap-3">
            {status === 'running' && (
              <span className="flex items-center gap-1.5 text-xs text-cyan-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Streaming
              </span>
            )}
            {status === 'ok' && (
              <span className="flex items-center gap-1.5 text-xs text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Completed
              </span>
            )}
            {status === 'error' && (
              <span className="flex items-center gap-1.5 text-xs text-rose-400">
                <AlertTriangle className="h-3.5 w-3.5" />
                Error
              </span>
            )}
            <button
              onClick={onClose}
              className="rounded-lg p-1 text-slate-400 transition hover:bg-white/10 hover:text-white"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="h-80 overflow-y-auto bg-[#05070D] p-4 font-mono text-xs leading-relaxed">
          {lines.map((entry, idx) => (
            <div
              key={idx}
              className={
                entry.kind === 'error'
                  ? 'whitespace-pre-wrap text-rose-400'
                  : entry.kind === 'done'
                    ? 'whitespace-pre-wrap font-semibold text-emerald-400'
                    : 'whitespace-pre-wrap text-slate-300'
              }
            >
              {entry.text}
            </div>
          ))}
          <div ref={endRef} />
        </div>

        <div className="flex justify-end border-t border-white/10 px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-white/10 bg-white/5 px-4 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/10"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
