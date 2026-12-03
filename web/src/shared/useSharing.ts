import { useMemo } from 'react'
import { useConfig, useDataStore } from '@/data/DataProvider'
import type { Sharing } from './types'

// Stable while the people and the store do not change: the purchase rows are memoized on it.
export function useSharing(): Sharing | undefined {
  const store = useDataStore()
  const people = useConfig().data?.people
  return useMemo(() => (people ? { people, api: store.sharingApi } : undefined), [people, store])
}
