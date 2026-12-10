import { ServicesSection } from '@/components/services-section'
import { useDashboard } from '@/hooks/use-dashboard'

export default function Services() {
  const { data, refresh } = useDashboard()
  return <ServicesSection services={data?.services} refresh={refresh} />
}
