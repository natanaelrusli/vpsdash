import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Loader2, XCircle } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'

export interface Job { id: string; title: string; status: 'running' | 'done' | 'failed'; ok: boolean | null; output: string; step: number; steps: number }

/** Follows a background job started on the server and shows its live output. */
export function JobDialog({ jobId, onClose, onFinished }: { jobId: string | null; onClose: () => void; onFinished?: (ok: boolean) => void }) {
  const [job, setJob] = useState<Job | null>(null)
  const pre = useRef<HTMLPreElement>(null)
  const fin = useRef(onFinished); fin.current = onFinished
  useEffect(() => {
    setJob(null)
    if (!jobId) return
    let stop = false, notified = false
    const tick = async () => {
      try {
        const { data } = await api<Job>(`/api/jobs/${jobId}`)
        if (stop) return
        setJob(data)
        if (data.status !== 'running') { if (!notified) { notified = true; fin.current?.(data.status === 'done') } return }
      } catch { /* retry */ }
      setTimeout(tick, 1000)
    }
    tick()
    return () => { stop = true }
  }, [jobId])
  useEffect(() => { if (pre.current) pre.current.scrollTop = pre.current.scrollHeight }, [job?.output])
  return (
    <Dialog open={!!jobId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {!job || job.status === 'running' ? <Loader2 className="size-4 animate-spin" /> : job.ok ? <CheckCircle2 className="size-4 text-emerald-500" /> : <XCircle className="size-4 text-red-500" />}
            {job?.title ?? 'Starting…'}
          </DialogTitle>
          <DialogDescription>{!job ? 'Waiting for the server…' : job.status === 'running' ? `Running${job.steps > 1 ? ` · step ${job.step}/${job.steps}` : ''}. You can close this; the job keeps running.` : job.ok ? 'Finished successfully.' : 'Failed — see the output below.'}</DialogDescription>
        </DialogHeader>
        <pre ref={pre} className="min-h-40 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/60 p-3 font-mono text-xs leading-relaxed">{job?.output.trim() || '…'}</pre>
        <div className="flex justify-end"><Button variant="outline" onClick={onClose}>Close</Button></div>
      </DialogContent>
    </Dialog>
  )
}
