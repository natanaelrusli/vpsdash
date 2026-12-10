import { Skeleton } from '@/components/ui/skeleton'
import { ProcessList } from '@/components/process-list'
import { useDashboard } from '@/hooks/use-dashboard'

export default function Processes() {
  const { data } = useDashboard()
  return data ? <ProcessList top={data.system.top} /> : <Skeleton className="h-72 rounded-xl" />
}
