import * as http from './httpApi'
import { demoApi } from './demo/api'

export { ApiError } from './ApiError'
export type * from './httpApi'

export const demoMode = import.meta.env.VITE_DEMO_MODE === 'true'
export const {
  api,
  teamApi,
  availabilityApi,
  rosterApi,
  fetchMyShifts,
  timeOffApi,
  amendmentApi,
  shiftChangeApi,
} = demoMode ? demoApi : http
